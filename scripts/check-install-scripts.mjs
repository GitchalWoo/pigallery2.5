// `npm run check-install-scripts`: every dependency with an install script needs an
// `allowScripts` entry in package.json, and every entry must still match one.
// npm 11.20 silently skips the install script of a dependency that `allowScripts` does not
// cover, so a new native addon, or a new version of a pinned `name@version` key, would
// install without its binary. The check reads package-lock.json, so it also sees the
// packages of other platforms (e.g. macOS-only `fsevents`) and needs no install or network.
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {root} from './test-env.mjs';

/** `name` or `name@1.2.3` (a scoped name keeps its leading `@`). */
export function parseKey(key) {
  const at = key.lastIndexOf('@');
  if (at <= 0) {
    return {name: key, version: null};
  }
  const version = key.slice(at + 1);
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
    return null; // ranges and anything else: npm accepts more, this check does not
  }
  return {name: key.slice(0, at), version};
}

/** The packages of the lockfile that have an install script, as `{name, version}`. */
export function packagesWithInstallScripts(lock) {
  return Object.entries(lock.packages ?? {})
    .filter(([location, pkg]) => location !== '' && pkg.hasInstallScript)
    .map(([location, pkg]) => ({
      name: pkg.name ?? location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version: pkg.version,
    }));
}

const matches = (entry, pkg) => entry.name === pkg.name && (entry.version === null || entry.version === pkg.version);

/** Problems with `allowScripts`; empty when every install script is decided and no entry is stale. */
export function installScriptProblems(pkgJson, lock) {
  const problems = [];
  const keys = Object.keys(pkgJson.allowScripts ?? {});
  const entries = [];
  for (const key of keys) {
    const entry = parseKey(key);
    if (entry === null) {
      problems.push(`allowScripts["${key}"]: use "name" or "name@x.y.z"`);
    } else {
      entries.push({key, ...entry});
    }
  }
  const scripted = packagesWithInstallScripts(lock);
  for (const pkg of scripted) {
    if (!entries.some(entry => matches(entry, pkg))) {
      problems.push(`${pkg.name}@${pkg.version} has an install script but no allowScripts entry: ` +
        'review the script, then add "' + pkg.name + '@' + pkg.version + '": true (needs it) or "' + pkg.name + '": false (does not)');
    }
  }
  for (const entry of entries) {
    if (!scripted.some(pkg => matches(entry, pkg))) {
      problems.push(`allowScripts["${entry.key}"] matches no package with an install script in package-lock.json ` +
        '(updated or removed?): update or remove it');
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  const problems = installScriptProblems(read('package.json'), read('package-lock.json'));
  if (problems.length > 0) {
    console.error('allowScripts does not match the install scripts of package-lock.json:\n' +
      problems.map(problem => '  - ' + problem).join('\n'));
    process.exit(1);
  }
  console.log('allowScripts covers every install script in package-lock.json');
}
