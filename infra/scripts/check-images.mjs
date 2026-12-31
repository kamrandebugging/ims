// Builds the three images, starts them with the services and checks each one.
// Run it with "pnpm images:check". It removes only the three app containers afterwards.
// With --build-only it stops after the build, for the image scan.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

// The secrets the apps need to start. Nothing keeps them after the check.
process.env.CHECK_SECRET = randomBytes(32).toString('hex');

const root = path.resolve(import.meta.dirname, '../..');
const apps = ['api', 'worker', 'web'];
const files = ['compose.yaml', 'compose.local.yaml', 'compose.images.yaml'];
const compose = ['compose', '--env-file', '.env', ...files.flatMap((f) => ['-f', `infra/${f}`])];

const docker = (args, output = 'inherit') =>
  execFileSync('docker', args, { cwd: root, stdio: ['ignore', output, 'inherit'] });
const inside = (app, command) =>
  docker([...compose, 'exec', '-T', app, 'sh', '-c', command], 'pipe')
    .toString()
    .trim();

docker([...compose, 'build', ...apps]);
if (process.argv.includes('--build-only')) process.exit(0);

let failed = false;
try {
  docker([...compose, 'up', '-d', '--wait', '--wait-timeout', '180', ...apps]);

  for (const app of apps) {
    const user = inside(app, 'id -un');
    if (user === 'root') throw new Error(`${app} runs as root`);
    console.log(`${app}: healthy, running as ${user}`);
  }

  // PDFs need a browser and an Urdu (Nastaliq) font.
  console.log(inside('worker', 'chromium --version'));
  const fonts = inside('worker', 'fc-list :lang=ur family');
  if (!fonts.includes('Noto Nastaliq Urdu')) throw new Error('worker has no Urdu font');
  console.log('worker: Urdu font found');
} catch (error) {
  failed = true;
  console.error(error.message);
  docker([...compose, 'logs', '--tail', '50', ...apps]);
} finally {
  docker([...compose, 'rm', '--stop', '--force', ...apps]);
}
process.exit(failed ? 1 : 0);
