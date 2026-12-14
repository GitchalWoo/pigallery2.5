import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

export const root = fileURLToPath(new URL('../', import.meta.url));

export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd: root, stdio: 'inherit', shell: false, ...options});
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal || code})`));
    });
  });
}

export function runTool(binary, args) {
  return run(process.execPath, [path.join(root, 'node_modules', binary), ...args]);
}

export function npmInvocation(args, env = process.env, platform = process.platform, execPath = process.execPath) {
  if (env.npm_execpath && path.extname(env.npm_execpath).toLowerCase() === '.js') {
    return {command: execPath, args: [env.npm_execpath, ...args], options: {shell: false}};
  }
  return {command: 'npm', args, options: {shell: platform === 'win32'}};
}

export function runNpm(args, options = {}) {
  const spec = npmInvocation(args);
  return run(spec.command, spec.args, {...spec.options, ...options});
}

function rewriteBundleImports(content, names) {
  const source = ts.createSourceFile('bundle.js', content, ts.ScriptTarget.Latest);
  const edits = [];
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('./')) {
      const name = names.get(specifier.text.slice(2));
      if (name) edits.push({start: specifier.getStart(source) + 1, end: specifier.getEnd() - 1, name});
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  for (const {start, end, name} of edits.reverse()) {
    content = content.slice(0, start) + './' + name + content.slice(end);
  }
  return content;
}

export async function localizeBundles(outputPath) {
  const folders = await readdir(outputPath, {withFileTypes: true});
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(outputPath, folder.name);
    const indexPath = path.join(dir, 'index.html');
    let html;
    try {
      html = await readFile(indexPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (/\bsrc=["'](?:\.\/)?browser-compatibility\.js["']/.test(html)) {
      const compatPath = path.join(dir, 'browser-compatibility.js');
      try {
        await access(compatPath);
      } catch {
        throw new Error(`Missing browser-compatibility.js referenced by ${indexPath}`);
      }
    }
    const originalHtml = html;
    // Angular 22.3's parse5 HTML rewriter escapes `<` and `>` inside attribute values
    // (e.g. `data-gallery-design="&lt;%= ... %&gt;"`, `<base href="&lt;%= ... %&gt;/">`).
    // Restore EJS template delimiters so Express/EJS evaluates them at request time.
    html = html.replace(/&lt;%([\s\S]*?)%&gt;/g, (_, expr) => `<%${expr.replaceAll('&amp;', '&')}%>`);
    const bundles = (await readdir(dir)).filter(name => /^(?:main|chunk|polyfills)-[\w-]+\.js$/.test(name)).sort();
    const sources = await Promise.all(bundles.map(name => readFile(path.join(dir, name), 'utf8')));
    // Rolldown chunks can import symbols back from main. Hash the localized graph before
    // rewriting it so cyclic imports and translation-only changes also invalidate importers.
    const graphHash = createHash('sha256').update(JSON.stringify(['localized-bundles-v1', folder.name, bundles, sources])).digest('hex');
    const names = new Map(bundles.map(name => {
      const kind = name.slice(0, name.indexOf('-'));
      const hash = createHash('sha256').update(graphHash).update(name).digest('hex').slice(0, 32);
      return [name, `${folder.name}.${kind}-${hash}.js`];
    }));
    for (const [index, name] of bundles.entries()) {
      const original = path.join(dir, name);
      await writeFile(original, rewriteBundleImports(sources[index], names));
      await rename(original, path.join(dir, names.get(name)));
    }
    html = html.replace(/(\b(?:src|href)=)(["'])(\.\/)?([^"']+)\2/g, (match, attribute, quote, prefix, name) => {
      const bundle = names.get(name);
      return bundle ? `${attribute}${quote}${prefix ?? ''}${bundle}${quote}` : match;
    });
    if (html !== originalHtml) await writeFile(indexPath, html);
  }
}

export async function buildFrontend({outputPath = 'dist', languages, release = false, statsJson = false, buildInfo} = {}) {
  let locales;
  if (languages) {
    locales = languages.split(',').map(locale => locale.trim()).filter(Boolean);
    const config = JSON.parse(await readFile(path.join(root, 'angular.json'), 'utf8'));
    const {sourceLocale, locales: translations} = config.projects.pigallery2.i18n;
    const supported = [sourceLocale.code, ...Object.keys(translations)];
    if (!locales.length || locales.some(locale => !supported.includes(locale))) {
      throw new Error(`Unsupported languages: ${languages}. Choose from ${supported.join(', ')}.`);
    }
  }
  // Keep dist/<locale>/ and release/dist/<locale>/ without the builder's browser/ subdirectory.
  await run(process.execPath, [path.join(root, 'scripts/frontend.mjs'), JSON.stringify({
    outputPath: {base: outputPath, browser: '', media: 'assets'},
    localize: locales || true,
    extractLicenses: release,
    statsJson,
    define: {
      PIGALLERY_BUILD_INFO: JSON.stringify(buildInfo),
    },
  })]);
  await localizeBundles(path.resolve(root, outputPath));
}
