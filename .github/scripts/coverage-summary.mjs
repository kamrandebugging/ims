// Prints the coverage of every app and package as a table for the workflow summary.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const rows = ['apps', 'packages'].flatMap((group) =>
  readdirSync(group).flatMap((name) => {
    const file = `${group}/${name}/coverage/coverage-summary.json`;
    if (!existsSync(file)) return [];
    const { total } = JSON.parse(readFileSync(file, 'utf8'));
    const cells = ['statements', 'branches', 'functions', 'lines'].map(
      (key) => `${total[key].pct}%`,
    );
    return [`| ${group}/${name} | ${cells.join(' | ')} |`];
  }),
);

console.log('### Coverage (each must be at least 80%)\n');
console.log('| Part | Statements | Branches | Functions | Lines |');
console.log('|---|---|---|---|---|');
console.log(rows.join('\n') || '| no coverage report was written | | | | |');
