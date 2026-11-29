import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {sourceFiles} from '../knip.mjs';

test('knip copies tracked and new files, not ignored files, media or docs', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-knip-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const write = async (file, content = '') => {
    await mkdir(path.dirname(path.join(dir, file)), {recursive: true});
    await writeFile(path.join(dir, file), content);
  };
  execFileSync('git', ['init', '-q'], {cwd: dir});
  await write('.gitignore', '*.js\n');
  await write('src/a.ts');
  await write('src/a.js'); // compiled copy, ignored
  await write('demo/images/b.ts');
  await write('docs/c.ts');
  execFileSync('git', ['add', '.'], {cwd: dir});
  await write('src/new.ts'); // not staged yet
  assert.deepEqual(sourceFiles(dir).sort(), ['.gitignore', 'src/a.ts', 'src/new.ts']);
});
