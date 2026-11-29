// Checks run before the backend test suite (`pretest-backend`), so the gotchas
// in AGENTS.md "Running Tests" fail early with a clear message instead of
// deep inside Mocha.
import {existsSync, readFileSync, rmSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));

/** Problems that make the backend suite fail for reasons unrelated to the code. */
export function testEnvProblems({root: dir = root, nodeVersion = process.versions.node} = {}) {
  const problems = [];
  const wanted = readFileSync(path.join(dir, '.nvmrc'), 'utf8').trim().replace(/^v/, '');
  const wantedMajor = wanted.split('.')[0];
  const actualMajor = nodeVersion.replace(/^v/, '').split('.')[0];
  if (wantedMajor !== actualMajor) {
    problems.push(`Node ${nodeVersion} is running, but .nvmrc pins ${wanted}: native modules such as better-sqlite3 ` +
      `will not load. Run \`source ~/.nvm/nvm.sh && nvm use\` first.`);
  }
  if (!existsSync(path.join(dir, 'dist', 'en', 'index.html'))) {
    problems.push('dist/en/index.html is missing: the PublicRouter tests serve the built frontend. Run `npm run build-en` first.');
  }
  return problems;
}

/**
 * Tests persist their config to test/tmp/config.json. A run that ended on the MySQL
 * engine leaves `Database.type: mysql` there and the next SQLite run fails with
 * `no such collation sequence: utf8mb4_bin`, so every run starts without it.
 */
export function removeStaleTestConfig(dir = root) {
  const file = path.join(dir, 'test', 'tmp', 'config.json');
  if (!existsSync(file)) {
    return false;
  }
  rmSync(file);
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = testEnvProblems();
  if (problems.length) {
    console.error('Cannot run the backend tests:\n' + problems.map(p => '  - ' + p).join('\n'));
    process.exit(1);
  }
  if (removeStaleTestConfig()) {
    console.log('Removed test/tmp/config.json left by an earlier run.');
  }
}
