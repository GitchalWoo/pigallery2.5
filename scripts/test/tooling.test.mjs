import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {localizeBundles, npmInvocation, root} from '../tooling.mjs';
import {releasePackage} from '../release.mjs';

test('localized bundles match each index and repeat safely without touching assets', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-bundles-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  async function writeBuild(locale, greeting) {
    const localeDir = path.join(dir, locale);
    await mkdir(localeDir);
    await writeFile(path.join(localeDir, 'index.html'), '<link rel="modulepreload" href="./chunk-A_B-c.js"><script src="main-ABC.js" type="module"></script><script src="polyfills-ABC.js" type="module"></script><script src="browser-compatibility.js"></script>');
    await writeFile(path.join(localeDir, 'main-ABC.js'), 'export const a = 1; const literal = "./chunk-A_B-c.js"; import(`./chunk-A_B-c.js`);');
    await writeFile(path.join(localeDir, 'chunk-A_B-c.js'), `import {a} from './main-ABC.js'; export const value = [a, ${JSON.stringify(greeting)}];`);
    await writeFile(path.join(localeDir, 'polyfills-ABC.js'), 'export {};');
    await writeFile(path.join(localeDir, 'browser-compatibility.js'), 'window.compatible = true;');
  }
  await writeBuild('en', 'Hello');
  await writeBuild('pl', 'Witaj');
  await mkdir(path.join(dir, 'assets'));
  await writeFile(path.join(dir, 'assets', 'keep.txt'), 'keep');
  await localizeBundles(dir);
  const english = await readdir(path.join(dir, 'en'));
  const polish = await readdir(path.join(dir, 'pl'));
  await localizeBundles(dir);
  for (const [locale, files, greeting] of [['en', english, 'Hello'], ['pl', polish, 'Witaj']]) {
    const main = files.find(name => name.startsWith(`${locale}.main-`));
    const chunk = files.find(name => name.startsWith(`${locale}.chunk-`));
    const polyfills = files.find(name => name.startsWith(`${locale}.polyfills-`));
    for (const file of [main, chunk, polyfills]) assert.match(file, /-[a-f0-9]{32}\.js$/);
    const localeDir = path.join(dir, locale);
    assert.deepEqual((await readdir(localeDir)).sort(), [main, chunk, polyfills, 'index.html', 'browser-compatibility.js'].sort());
    assert.equal(await readFile(path.join(localeDir, 'index.html'), 'utf8'), `<link rel="modulepreload" href="./${chunk}"><script src="${main}" type="module"></script><script src="${polyfills}" type="module"></script><script src="browser-compatibility.js"></script>`);
    assert.equal(await readFile(path.join(localeDir, main), 'utf8'), `export const a = 1; const literal = "./chunk-A_B-c.js"; import(\`./${chunk}\`);`);
    assert.equal(await readFile(path.join(localeDir, chunk), 'utf8'), `import {a} from './${main}'; export const value = [a, "${greeting}"];`);
    assert.equal(await readFile(path.join(localeDir, 'browser-compatibility.js'), 'utf8'), 'window.compatible = true;');
  }
  assert.equal(await readFile(path.join(dir, 'assets', 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(english.filter(name => polish.includes(name)), ['browser-compatibility.js', 'index.html']);

  await rm(path.join(dir, 'pl'), {recursive: true});
  await writeBuild('pl', 'Cześć');
  await localizeBundles(dir);
  const updated = await readdir(path.join(dir, 'pl'));
  assert.deepEqual(updated.filter(name => polish.includes(name)), ['browser-compatibility.js', 'index.html']);
  assert.deepEqual(await readdir(path.join(dir, 'en')), english);
});

test('localizeBundles restores EJS delimiters escaped inside HTML attributes', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-ejs-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await mkdir(path.join(dir, 'en'));
  await writeFile(
    path.join(dir, 'en', 'index.html'),
    '<html data-gallery-design="&lt;%= a &amp;&amp; b ? \'prism\' : \'legacy\' %&gt;"><head><base href="&lt;%= urlBase %&gt;/"></head></html>'
  );
  await localizeBundles(dir);
  assert.equal(
    await readFile(path.join(dir, 'en', 'index.html'), 'utf8'),
    '<html data-gallery-design="<%= a && b ? \'prism\' : \'legacy\' %>"><head><base href="<%= urlBase %>/"' + '></head></html>'
  );
});

const source = {
  name: 'pigallery2',
  dependencies: {sharp: '0.35.5'},
  optionalDependencies: {'ffmpeg-static': '5.2.0', 'ffprobe-static': '3.1.0', mysql2: '3.24.5'},
  devDependencies: {typescript: '6.0.3'},
  scripts: {build: 'development only', start: 'start'},
};

test('Docker release skips bundled FFmpeg and requires mysql2 without mutating the source', () => {
  const original = structuredClone(source);
  const pkg = releasePackage(source, {skipOptional: 'ffmpeg-static,ffprobe-static', forceOptional: true, buildCommitHash: 'commit'});
  assert.deepEqual(pkg.dependencies, {sharp: '0.35.5', mysql2: '3.24.5'});
  assert.equal(pkg.optionalDependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.deepEqual(pkg.scripts, {start: 'node ./src/backend/index.js'});
  assert.equal(pkg.buildCommitHash, 'commit');
  assert.ok(!Number.isNaN(Date.parse(pkg.buildTime)));
  assert.deepEqual(source, original);
});

test('ordinary releases preserve optional dependencies', () => {
  const pkg = releasePackage(source);
  assert.deepEqual(pkg.optionalDependencies, source.optionalDependencies);
  assert.deepEqual(pkg.dependencies, source.dependencies);
});

test('release skip flags accept space-separated package patterns', () => {
  const pkg = releasePackage(source, {skipOptional: 'ffmpeg ffprobe'});
  assert.deepEqual(pkg.optionalDependencies, {mysql2: '3.24.5'});
});

test('browser-compatibility.js handles actual localized bundle names from localizeBundles', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-compat-'));
  t.after(() => rm(dir, {recursive: true, force: true}));

  for (const locale of ['en', 'pt-br']) {
    const localeDir = path.join(dir, locale);
    await mkdir(localeDir);
    await writeFile(path.join(localeDir, 'index.html'), '<script src="main-ABC.js" type="module"></script><script src="polyfills-ABC.js" type="module"></script><link rel="modulepreload" href="./chunk-A_B-c.js">');
    await writeFile(path.join(localeDir, 'main-ABC.js'), 'export const x = 1;');
    await writeFile(path.join(localeDir, 'polyfills-ABC.js'), 'export {};');
    await writeFile(path.join(localeDir, 'chunk-A_B-c.js'), 'export const y = 2;');
  }
  await localizeBundles(dir);

  const compatScript = await readFile(path.join(root, 'src/frontend/browser-compatibility.js'), 'utf8');
  const runCompatEvent = ({baseURI, filename, error}) => {
    const loading = {textContent: 'Loading...'};
    const listeners = [];
    const context = {
      document: {
        baseURI,
        getElementById: (id) => (id === 'app-loading-text' ? loading : null),
      },
      window: {
        addEventListener: (type, fn) => {
          if (type === 'error') listeners.push(fn);
        },
      },
    };
    vm.runInNewContext(compatScript, context);
    for (const listener of listeners) {
      listener({filename, error, message: String(error)});
    }
    return loading.textContent;
  };

  const baseURI = 'https://gallery.example/photos/';
  for (const locale of ['en', 'pt-br']) {
    const files = (await readdir(path.join(dir, locale))).filter(name => name.endsWith('.js'));
    assert.equal(files.length, 3);
    for (const file of files) {
      const notice = runCompatEvent({
        baseURI,
        filename: `${baseURI}${file}?cache=1`,
        error: new SyntaxError('Unexpected token'),
      });
      assert.match(notice, /This browser is too old/, `expected notice for ${file}`);

      const nonSyntax = runCompatEvent({
        baseURI,
        filename: `${baseURI}${file}`,
        error: new TypeError('Failed to fetch'),
      });
      assert.equal(nonSyntax, 'Loading...');

      const otherOrigin = runCompatEvent({
        baseURI,
        filename: `https://cdn.other.example/photos/${file}`,
        error: new SyntaxError('Unexpected token'),
      });
      assert.equal(otherOrigin, 'Loading...');
    }
  }
});

test('localizeBundles fails when index.html references a missing browser-compatibility.js', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pg-missing-compat-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const localeDir = path.join(dir, 'en');
  await mkdir(localeDir);
  await writeFile(path.join(localeDir, 'index.html'), '<script src="browser-compatibility.js"></script><script src="main-ABC.js" type="module"></script>');
  await writeFile(path.join(localeDir, 'main-ABC.js'), 'export const x = 1;');

  await assert.rejects(() => localizeBundles(dir), /Missing browser-compatibility\.js/);
});

test('.dockerignore keeps src/frontend/browser-compatibility.js in the Docker build context', async () => {
  const lines = (await readFile(path.join(root, '.dockerignore'), 'utf8'))
    .split(/\r?\n/)
    .map(line => line.trim());
  const excludeIdx = lines.indexOf('src/**/*.js');
  const includeIdx = lines.indexOf('!src/frontend/browser-compatibility.js');
  assert.ok(excludeIdx >= 0, 'expected src/**/*.js exclusion in .dockerignore');
  assert.ok(includeIdx > excludeIdx, 'expected !src/frontend/browser-compatibility.js after src/**/*.js in .dockerignore');
});

test('npmInvocation follows cross-platform Node child_process rules and no script invokes npm.cmd directly', async () => {
  const viaExecPath = npmInvocation(['install', '--package-lock-only'], {npm_execpath: '/usr/lib/node_modules/npm/bin/npm-cli.js'}, 'win32', 'C:\\Program Files\\nodejs\\node.exe');
  assert.equal(viaExecPath.command, 'C:\\Program Files\\nodejs\\node.exe');
  assert.deepEqual(viaExecPath.args, ['/usr/lib/node_modules/npm/bin/npm-cli.js', 'install', '--package-lock-only']);
  assert.equal(viaExecPath.options.shell, false);

  const winFallback = npmInvocation(['install'], {}, 'win32');
  assert.equal(winFallback.command, 'npm');
  assert.equal(winFallback.options.shell, true);

  const posixFallback = npmInvocation(['install'], {}, 'linux');
  assert.equal(posixFallback.command, 'npm');
  assert.equal(posixFallback.options.shell, false);

  const entries = (await readdir(path.join(root, 'scripts'))).filter(name => name.endsWith('.mjs'));
  assert.ok(entries.length > 0);
  for (const file of entries) {
    const src = await readFile(path.join(root, 'scripts', file), 'utf8');
    assert.doesNotMatch(src, /['"`]npm\.cmd['"`]/, `${file} must not invoke npm.cmd directly; use runNpm() from scripts/tooling.mjs`);
  }
});

test('production Dockerfiles align release flags, prune build tools, and verify runtime assets', async () => {
  const dockerfiles = [
    'docker/alpine/Dockerfile.build',
    'docker/debian-trixie/Dockerfile.build',
    'docker/debian-trixie/selfcontained/Dockerfile',
  ];
  for (const rel of dockerfiles) {
    const content = await readFile(path.join(root, rel), 'utf8');
    assert.match(content, /npm ci --omit=dev/, `${rel}: expected npm ci --omit=dev`);
    assert.match(content, /npm prune --omit=dev/, `${rel}: expected npm prune --omit=dev`);
    assert.match(content, /\/app\/node_modules\/node-gyp/, `${rel}: expected runtime check asserting node-gyp is pruned`);
    assert.doesNotMatch(content, /\/app\/node_modules\/node-addon-api/, `${rel}: must not reject node-addon-api (legitimate transitive runtime dep of bcrypt)`);
    assert.match(content, /\/app\/dist\/en\/browser-compatibility\.js/, `${rel}: expected runtime check for browser-compatibility.js`);
    if (/create-release/.test(content) && /\bffmpeg\b/.test(content)) {
      assert.match(content, /--skip-opt-packages=ffmpeg-static,ffprobe-static/, `${rel}: Dockerfile with system ffmpeg must skip bundled ffmpeg-static/ffprobe-static`);
      assert.match(content, /--force-opt-packages/, `${rel}: Dockerfile running create-release must pass --force-opt-packages`);
    }
  }
});

test('upstream ledger, port packs, and AGENTS.md agree on ported vs queued packs', async () => {
  const ledger = await readFile(path.join(root, 'docs/fork-features/Upstream-Ledger.md'), 'utf8');
  const packsDoc = await readFile(path.join(root, 'docs/fork-features/Upstream-Port-Packs.md'), 'utf8');
  const agents = await readFile(path.join(root, 'AGENTS.md'), 'utf8');

  const section = (doc, heading) => {
    const start = doc.indexOf(heading);
    assert.ok(start >= 0, `missing heading ${heading}`);
    const rest = doc.slice(start + heading.length);
    const next = rest.search(/\n## /);
    return next >= 0 ? rest.slice(0, next) : rest;
  };

  const expandPackIds = (text) => {
    const ids = new Set();
    for (const m of text.matchAll(/\bP(\d+)[–-]P(\d+)\b/g)) {
      for (let n = Number(m[1]); n <= Number(m[2]); n++) ids.add(`P${n}`);
    }
    for (const m of text.matchAll(/\b(P\d+[ab]?)\b/g)) ids.add(m[1]);
    return ids;
  };

  const extractTablePacks = (sec) => {
    const ids = new Set();
    for (const line of sec.split('\n')) {
      if (!line.startsWith('|')) continue;
      const cells = line.split('|').map(c => c.trim());
      // Summary / scope column: Ported uses cell[2], Planned uses cell[3]
      const candidate = /^\d+$/.test(cells[1]) ? cells[3] : cells[2];
      const match = /^(P\d+[ab]?)\b/.exec(candidate || '');
      if (match) ids.add(match[1]);
    }
    return ids;
  };

  const ported = extractTablePacks(section(ledger, '## Ported'));
  const planned = extractTablePacks(section(ledger, '## Planned'));
  assert.ok(ported.size > 0, 'expected ported packs in Upstream-Ledger.md');

  for (const id of planned) {
    assert.ok(!ported.has(id), `${id} appears in both Ported and Planned in Upstream-Ledger.md`);
    assert.match(packsDoc, new RegExp(`^### ${id}\\b`, 'm'), `Planned pack ${id} missing section in Upstream-Port-Packs.md`);
  }

  const finishing = section(packsDoc, '## 5. Finishing');
  const queuedMatches = [...finishing.matchAll(/(P\d+(?:[–-]P\d+|,\s*P\d+)*)\s+(?:are|is)\s+queued\b/g)];
  for (const m of queuedMatches) {
    for (const queuedId of expandPackIds(m[1])) {
      assert.ok(!ported.has(queuedId), `${queuedId} is Ported in Upstream-Ledger.md but still listed as queued in Upstream-Port-Packs.md §5`);
    }
  }

  const agentsQueued = [...agents.matchAll(/(P\d+(?:[–-]P\d+|,\s*P\d+)*)\s+(?:are|is)\s+queued\b/g)];
  for (const m of agentsQueued) {
    for (const queuedId of expandPackIds(m[1])) {
      assert.ok(!ported.has(queuedId), `${queuedId} is Ported in Upstream-Ledger.md but still listed as queued in AGENTS.md`);
    }
  }
});
