// Creates each missing .env file from its .env.example. It never changes an existing file.
import { constants, copyFileSync, globSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const examples = globSync(['.env.example', 'apps/*/.env.example', 'packages/*/.env.example'], {
  cwd: root,
});

for (const example of examples) {
  const target = example.replace(/\.example$/, '');
  try {
    copyFileSync(path.join(root, example), path.join(root, target), constants.COPYFILE_EXCL);
    console.log(`Created ${target}`);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
