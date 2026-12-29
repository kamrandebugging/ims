// Runs one security check, the same way on a developer's computer and in CI:
//   pnpm scan:secrets | scan:dependencies | scan:code | scan:images
// Exceptions come from security-exceptions.json only. See docs/ci.md.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { disallowedLicences, exceptionsFor } from './security-rules.mjs';

// Pinned by digest, so a scanner cannot change under the same tag.
const scanners = {
  gitleaks:
    'ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f',
  semgrep:
    'semgrep/semgrep:1.190.0@sha256:7addb2e70ff1a67e571b3b5ace219c6148b3cb0ba533008a6e1cf5d6ef164402',
  grype:
    'anchore/grype:v0.124.0@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77',
};

const root = path.resolve(import.meta.dirname, '../..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });
// The repository belongs to another user inside a container, so git must be told to read it.
const trustRepo = [
  ...['-e', 'GIT_CONFIG_COUNT=1'],
  ...['-e', 'GIT_CONFIG_KEY_0=safe.directory'],
  ...['-e', 'GIT_CONFIG_VALUE_0=*'],
];

/** The pnpm that started this script. */
function pnpm(args, options) {
  const file = process.env.npm_execpath;
  if (!file) throw new Error('Run this through pnpm, for example: pnpm scan:dependencies');
  return /\.[cm]?js$/.test(file)
    ? run(process.execPath, [file, ...args], options)
    : run(file, args, options);
}

const scans = {
  /** Every commit that leads to the current one. */
  secrets(ignored, temp) {
    writeFileSync(path.join(temp, '.gitleaksignore'), ignored.join('\n'));
    run('docker', [
      ...['run', '--rm', ...trustRepo, '-v', `${root}:/repo:ro`, '-v', `${temp}:/exceptions:ro`],
      ...[scanners.gitleaks, 'git', '/repo', '--log-opts=HEAD', '--redact', '--no-banner'],
      ...['--ignore-gitleaks-allow', '--gitleaks-ignore-path', '/exceptions'],
    ]);
  },

  /** Known vulnerabilities and licences of the packages. */
  dependencies(ignored) {
    if (/^\s*(audit|auditConfig):/m.test(read('pnpm-workspace.yaml'))) {
      throw new Error('Put audit exceptions in security-exceptions.json, not pnpm-workspace.yaml.');
    }
    pnpm(['audit', '--audit-level', 'high', ...ignored.flatMap((id) => ['--ignore', id])]);

    const list = pnpm(['-r', 'licenses', 'list', '--json', '--prod'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 50 * 1024 * 1024,
    });
    const refused = disallowedLicences(JSON.parse(list));
    if (refused.length > 0) throw new Error(`Licences not allowed:\n${refused.join('\n')}`);
    console.log('All package licences are allowed.');
  },

  /** Unsafe patterns in our own code, Dockerfiles and workflows. */
  code(ignored) {
    const rules = [
      'security-audit',
      'owasp-top-ten',
      'javascript',
      'typescript',
      'nodejs',
      'expressjs',
      'dockerfile',
      'github-actions',
    ];
    run('docker', [
      ...['run', '--rm', ...trustRepo, '-v', `${root}:/src:ro`, '-w', '/src', scanners.semgrep],
      ...['semgrep', 'scan', ...rules.map((name) => `--config=p/${name}`)],
      ...['--severity=WARNING', '--severity=ERROR', '--error', '--disable-nosem', '--metrics=off'],
      ...ignored.map((id) => `--exclude-rule=${id}`),
    ]);
  },

  /** High and critical vulnerabilities with a fix, in the images that images:check built. */
  images(ignored, temp) {
    const config = ignored.map((id) => `  - vulnerability: ${JSON.stringify(id)}`);
    writeFileSync(path.join(temp, 'grype.yaml'), ['ignore:', ...config, ''].join('\n'));
    const failed = ['api', 'worker', 'web'].filter((app) => {
      const image = `ims-${app}:${process.env.IMAGE_TAG || 'local'}`;
      console.log(`\n=== ${image}`);
      run('docker', ['save', image, '-o', path.join(temp, `${app}.tar`)]);
      try {
        run('docker', [
          ...['run', '--rm', '-v', `${temp}:/scan:ro`, '-v', 'ims-grype-db:/db'],
          ...['-e', 'GRYPE_DB_CACHE_DIR=/db', scanners.grype, `docker-archive:/scan/${app}.tar`],
          ...['--config', '/scan/grype.yaml', '--only-fixed', '--fail-on', 'high'],
        ]);
        return false;
      } catch {
        return true;
      } finally {
        rmSync(path.join(temp, `${app}.tar`), { force: true });
      }
    });
    if (failed.length > 0) throw new Error(`Vulnerable images: ${failed.join(', ')}`);
  },
};

const name = process.argv[2];
if (!scans[name]) throw new Error(`Choose one scan: ${Object.keys(scans).join(', ')}`);

const temp = mkdtempSync(path.join(tmpdir(), 'ims-scan-'));
try {
  scans[name](exceptionsFor(name, JSON.parse(read('security-exceptions.json'))), temp);
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
