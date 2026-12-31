// The API contract check. Build the API first. Run through pnpm:
//   pnpm openapi        writes apps/api/openapi.json from the code
//   pnpm openapi:check  fails when that file is out of date, or when it breaks clients of
//                       the version in OPENAPI_BASE (default origin/Dev)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { withoutClosedAnswers } from './openapi-rules.mjs';

// Pinned by digest, so the tool cannot change under the same tag.
const OASDIFF =
  'tufin/oasdiff:v1.46.0@sha256:67581554d27e2ea46d16723da327be473d4d5480541f57dabb91fee8a7ae06cf';
const FILE = 'apps/api/openapi.json';

const root = path.resolve(import.meta.dirname, '../..');
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

function generate(target) {
  execFileSync(process.execPath, ['dist/openapi/main.js', target], {
    cwd: path.join(root, 'apps/api'),
    stdio: 'inherit',
  });
}

/** The committed document in the base branch, or null before it had one. */
function baseDocument(base) {
  // A base that cannot be read must fail the check, not pass it.
  git('rev-parse', '--verify', `${base}^{commit}`);
  if (git('ls-tree', '--name-only', base, '--', FILE).trim() === '') return null;
  return git('show', `${base}:${FILE}`);
}

if (process.argv.includes('--write')) {
  generate(path.join(root, FILE));
  console.log(`Written: ${FILE}`);
  process.exit(0);
}

const temp = mkdtempSync(path.join(tmpdir(), 'ims-openapi-'));
try {
  const current = path.join(temp, 'current.json');
  generate(current);
  if (read(current) !== read(path.join(root, FILE))) {
    throw new Error(`${FILE} is out of date. Run "pnpm openapi" and commit the file.`);
  }
  console.log('The document matches the code.');

  const base = process.env.OPENAPI_BASE || 'origin/Dev';
  const before = baseDocument(base);
  if (before === null) {
    console.log(`${base} has no document yet, so there is no client to break.`);
  } else {
    const opened = JSON.stringify(withoutClosedAnswers(JSON.parse(before)));
    writeFileSync(path.join(temp, 'base.json'), opened);
    execFileSync(
      'docker',
      [
        ...['run', '--rm', '-v', `${temp}:/data:ro`, OASDIFF],
        ...['breaking', '/data/base.json', '/data/current.json', '--fail-on', 'ERR'],
      ],
      { stdio: 'inherit' },
    );
    console.log(`No breaking change compared with ${base}.`);
  }
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
