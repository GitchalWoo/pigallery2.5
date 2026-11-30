import assert from 'node:assert/strict';
import test from 'node:test';
import {installScriptProblems, packagesWithInstallScripts, parseKey} from '../check-install-scripts.mjs';

const lock = packages => ({packages: {'': {name: 'app'}, ...packages}});

test('allowScripts keys are a name or a name with an exact version', () => {
  assert.deepEqual(parseKey('bcrypt'), {name: 'bcrypt', version: null});
  assert.deepEqual(parseKey('lmdb@3.5.9'), {name: 'lmdb', version: '3.5.9'});
  assert.deepEqual(parseKey('@parcel/watcher'), {name: '@parcel/watcher', version: null});
  assert.deepEqual(parseKey('@parcel/watcher@2.6.0'), {name: '@parcel/watcher', version: '2.6.0'});
  assert.equal(parseKey('sharp@^0.35'), null);
});

test('install scripts are read from every lockfile location, nested ones included', () => {
  assert.deepEqual(packagesWithInstallScripts(lock({
    'node_modules/a': {version: '1.0.0', hasInstallScript: true},
    'node_modules/b': {version: '1.0.0'},
    'node_modules/b/node_modules/@s/c': {version: '2.0.0', hasInstallScript: true},
    'node_modules/alias': {name: 'real', version: '3.0.0', hasInstallScript: true},
  })), [
    {name: 'a', version: '1.0.0'},
    {name: '@s/c', version: '2.0.0'},
    {name: 'real', version: '3.0.0'},
  ]);
});

test('passes when every install script has an approval or a denial', () => {
  assert.deepEqual(installScriptProblems(
    {allowScripts: {'a@1.0.0': true, b: true, fsevents: false}},
    lock({
      'node_modules/a': {version: '1.0.0', hasInstallScript: true},
      'node_modules/b': {version: '9.9.9', hasInstallScript: true},
      'node_modules/fsevents': {version: '2.3.3', hasInstallScript: true, optional: true},
    })), []);
});

test('fails on an install script that allowScripts does not cover', () => {
  const problems = installScriptProblems({allowScripts: {}},
    lock({'node_modules/native': {version: '1.2.3', hasInstallScript: true}}));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^native@1\.2\.3 has an install script but no allowScripts entry/);
});

test('fails when a pinned package was updated: the new version is uncovered and the old key stale', () => {
  const problems = installScriptProblems({allowScripts: {'better-sqlite3@12.11.1': true}},
    lock({'node_modules/better-sqlite3': {version: '12.12.0', hasInstallScript: true}}));
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^better-sqlite3@12\.12\.0 has an install script/);
  assert.match(problems[1], /allowScripts\["better-sqlite3@12\.11\.1"\] matches no package/);
});

test('fails on an entry for a package that is gone or lost its install script', () => {
  const problems = installScriptProblems({allowScripts: {gone: true, plain: true}},
    lock({'node_modules/plain': {version: '1.0.0'}}));
  assert.deepEqual(problems.map(problem => problem.split(' ')[0]), ['allowScripts["gone"]', 'allowScripts["plain"]']);
});

test('fails on a key it cannot read', () => {
  assert.deepEqual(installScriptProblems({allowScripts: {'sharp@^0.35': true}}, lock({})),
    ['allowScripts["sharp@^0.35"]: use "name" or "name@x.y.z"']);
});
