// Shared. Runs on `npm install` (prepare). Points git at .githooks and makes the hooks executable.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: repoRoot, stdio: 'ignore' });
  for (const f of ['commit-msg', 'pre-commit']) fs.chmodSync(path.join(repoRoot, '.githooks', f), 0o755);
  console.log('git hooks enabled (.githooks)');
} catch {
  console.log('git hooks not set (not a git checkout yet); run `npm install` again after cloning');
}
