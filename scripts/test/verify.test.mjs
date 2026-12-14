import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {removeStaleTestConfig, testEnvProblems} from '../test-env.mjs';
import {steps, verify} from '../verify.mjs';

async function fixture(t, {nvmrc = '24.21.0', built = true} = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-testenv-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(path.join(dir, '.nvmrc'), nvmrc + '\n');
  if (built) {
    await mkdir(path.join(dir, 'dist', 'en'), {recursive: true});
    await writeFile(path.join(dir, 'dist', 'en', 'index.html'), '<html></html>');
  }
  return dir;
}

test('test env passes with the .nvmrc major and a built frontend', async t => {
  const dir = await fixture(t);
  assert.deepEqual(testEnvProblems({root: dir, nodeVersion: '24.15.0'}), []);
  assert.deepEqual(testEnvProblems({root: dir, nodeVersion: 'v24.21.0'}), []);
});

test('test env reports another Node major and a missing dist/en', async t => {
  const dir = await fixture(t, {built: false});
  const problems = testEnvProblems({root: dir, nodeVersion: '22.11.0'});
  assert.equal(problems.length, 2);
  assert.match(problems[0], /Node 22\.11\.0 .*24\.21\.0.*nvm use/);
  assert.match(problems[1], /dist\/en\/index\.html .*npm run build-en/);
});

test('a stale test config is removed and a missing one is fine', async t => {
  const dir = await fixture(t);
  assert.equal(removeStaleTestConfig(dir), false);
  await mkdir(path.join(dir, 'test', 'tmp'), {recursive: true});
  await writeFile(path.join(dir, 'test', 'tmp', 'config.json'), '{"Database":{"type":"mysql"}}');
  assert.equal(removeStaleTestConfig(dir), true);
  assert.equal(existsSync(path.join(dir, 'test', 'tmp', 'config.json')), false);
});

test('verify runs every step in order and the backend suite without MySQL', async () => {
  const calls = [];
  await verify(async (command, args, options) => {
    calls.push({command, args, mysql: options.env?.TEST_MYSQL});
  }, () => undefined);
  assert.deepEqual(calls.map(c => [c.command, ...c.args].join(' ')), steps.map(s => [s.command, ...s.args].join(' ')));
  assert.ok(calls.some(c => c.args.includes('tsconfig.release.json')), 'expected release backend typecheck in verify steps');
  assert.equal(calls.at(-1).args.at(-1), 'test-backend');
  assert.equal(calls.at(-1).mysql, 'false');
});

test('verify stops at the first failing step', async () => {
  const ran = [];
  await assert.rejects(verify(async (_command, args) => {
    ran.push(args.join(' '));
    if (ran.length === 2) {
      throw new Error('exit 2');
    }
  }, () => undefined), /verify stopped at "frontend spec types": exit 2/);
  assert.equal(ran.length, 2);
});
