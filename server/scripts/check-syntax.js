// Shared. `npm run check`: syntax-checks every .js file under src/, scripts/ and test/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) files.push(p);
  }
};
['src', 'scripts', 'test'].forEach((d) => walk(path.join(root, d)));

let failed = 0;
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (err) {
    failed++;
    console.error(`\n✗ ${path.relative(root, f)}\n${err.stderr?.toString() ?? err.message}`);
  }
}
console.log(`${files.length - failed}/${files.length} files pass the syntax check`);
process.exit(failed ? 1 : 0);
