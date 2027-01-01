// The database migration check. Start the services first, then run "pnpm db:check".
// It works in two throwaway databases and leaves the development database alone. It
// fails when:
//   1. the migrations do not run on an empty database, or a second run changes anything
//   2. a migration that is already in MIGRATION_BASE (default origin/main) was changed
//      or removed
//   3. a database at the version in MIGRATION_BASE cannot be upgraded
//   4. the migrated database does not match prisma/schema.prisma
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const db = path.join(root, 'packages/db');
const MIGRATIONS = 'packages/db/prisma/migrations';
const base = process.env.MIGRATION_BASE || 'origin/main';

process.loadEnvFile(path.join(db, '.env'));
const address = new URL(process.env.MIGRATION_DATABASE_URL);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

// Prisma is run by its own file, so no shell is needed on Windows or Linux.
const prismaCli = path.join(db, 'node_modules/prisma/build/index.js');
function prisma(args, { database, config, input }) {
  const url = new URL(address);
  url.pathname = `/${database}`;
  return execFileSync(
    process.execPath,
    [prismaCli, ...args, ...(config ? ['--config', config] : [])],
    {
      cwd: db,
      encoding: 'utf8',
      input,
      env: { ...process.env, MIGRATION_DATABASE_URL: url.href },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
}

const sql = (statement) =>
  prisma(['db', 'execute', '--stdin'], { database: address.pathname.slice(1), input: statement });

/**
 * PostgreSQL may be cleaning the new tables at this moment (autovacuum), and this user may
 * not stop that. It takes a moment, so the next try works.
 */
function drop(database, tries = 10) {
  try {
    sql(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  } catch (error) {
    if (tries === 1) throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_000);
    drop(database, tries - 1);
  }
}

const throwaway = [];
function emptyDatabase(name) {
  const database = `ims_check_${name}_${process.pid}`;
  sql(`CREATE DATABASE ${database}`);
  throwaway.push(database);
  return database;
}

// A base that cannot be read must fail the check, not pass it.
git('rev-parse', '--verify', `${base}^{commit}`);
const released = git('ls-tree', '-r', '--name-only', base, '--', MIGRATIONS)
  .split('\n')
  .filter(Boolean);

const changed = released.filter((file) => {
  try {
    return git('show', `${base}:${file}`) !== git('show', `:${file}`);
  } catch {
    return true;
  }
});

// Inside the package, so the temporary Prisma config can be loaded like the real one.
const temp = mkdtempSync(path.join(db, '.migration-check-'));
try {
  if (changed.length > 0) {
    throw new Error(
      `A migration that is in ${base} was changed or removed. Add a new one instead:\n` +
        changed.join('\n'),
    );
  }

  const empty = emptyDatabase('empty');
  prisma(['migrate', 'deploy'], { database: empty });
  if (!prisma(['migrate', 'deploy'], { database: empty }).includes('No pending migrations')) {
    throw new Error('A second run of the migrations still found work to do.');
  }
  console.log('Migrations run on an empty database, and a second run changes nothing.');

  prisma(
    [
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
      '--exit-code',
    ],
    {
      database: empty,
    },
  );
  console.log('The migrated database matches schema.prisma.');

  // The released migrations first, then the new ones on top of them.
  const folder = path.join(temp, 'migrations');
  mkdirSync(folder);
  for (const file of released) {
    const target = path.join(folder, path.relative(MIGRATIONS, file));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, git('show', `${base}:${file}`));
  }
  const config = (migrations) => {
    const file = path.join(temp, 'prisma.config.ts');
    writeFileSync(
      file,
      `export default {
  schema: ${JSON.stringify(path.join(db, 'prisma/schema.prisma'))},
  migrations: { path: ${JSON.stringify(migrations)} },
  datasource: { url: process.env['MIGRATION_DATABASE_URL'] },
};\n`,
    );
    return file;
  };
  const upgraded = emptyDatabase('upgrade');
  prisma(['migrate', 'deploy'], { database: upgraded, config: config(folder) });
  cpSync(path.join(root, MIGRATIONS), folder, { recursive: true });
  prisma(['migrate', 'deploy'], { database: upgraded, config: config(folder) });
  console.log(`A database at ${base} (${released.length} files) upgrades to this version.`);
} catch (error) {
  process.exitCode = 1;
  console.error(error.stdout || error.message);
} finally {
  rmSync(temp, { recursive: true, force: true });
  for (const database of throwaway) drop(database);
}
