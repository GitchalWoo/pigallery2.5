// `npm run verify`: the checks to run before every push, stopping at the first failure.
// It needs no MySQL/MariaDB: the backend suite runs on SQLite only. CI runs both engines.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {run} from './tooling.mjs';

export const steps = [
  {name: 'lint', command: 'npm', args: ['run', 'lint']},
  {name: 'frontend spec types', command: 'npx', args: ['tsc', '-p', 'src/frontend/tsconfig.spec.json', '--noEmit']},
  {name: 'release backend types', command: 'npx', args: ['tsc', '-p', 'tsconfig.release.json', '--noEmit']},
  {name: 'unused code and dependencies (knip)', command: 'npm', args: ['run', 'knip']},
  {name: 'install scripts (allowScripts)', command: 'npm', args: ['run', 'check-install-scripts']},
  {name: 'translation regressions', command: 'npm', args: ['run', 'check-translations']},
  {name: 'tooling tests', command: 'npm', args: ['run', 'test-tooling']},
  {name: 'frontend tests (Vitest)', command: 'npm', args: ['run', 'test-frontend']},
  // pretest-backend checks Node, dist/en and the stale test config, then compiles the backend
  {name: 'backend tests (Mocha, SQLite)', command: 'npm', args: ['run', 'test-backend'], env: {TEST_MYSQL: 'false'}},
];

export async function verify(runStep = run, log = console.log) {
  for (const [i, step] of steps.entries()) {
    log(`\n=== verify ${i + 1}/${steps.length}: ${step.name} ===`);
    try {
      await runStep(step.command, step.args, step.env ? {env: {...process.env, ...step.env}} : {});
    } catch (error) {
      throw new Error(`verify stopped at "${step.name}": ${error.message}`, {cause: error});
    }
  }
  log(`\nverify passed (${steps.length} steps)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verify().catch(error => {
    console.error('\n' + error.message);
    process.exit(1);
  });
}
