// `npm run knip`: unused files, exports and dependencies (config in knip.jsonc).
// The backend build writes compiled `.js` files next to the `.ts` sources, and knip resolves
// imports to those copies, which reports almost every source file as unused. So knip runs on
// a temporary copy of the files git knows about (tracked plus new, not ignored), with the real
// node_modules linked in. Extra arguments go to knip, e.g. `npm run knip -- --fix`.
import {execFileSync} from 'node:child_process';
import {cp, mkdir, mkdtemp, rm, symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {root, run} from './tooling.mjs';

// Not read by knip, and large: media fixtures and documentation.
const skippedFolders = ['demo/', 'docs/', 'test/backend/assets/'];

export function sourceFiles(cwd = root) {
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd, encoding: 'utf8'});
  return output.split('\0').filter(file => file && !skippedFolders.some(folder => file.startsWith(folder)));
}

export async function knip(args = process.argv.slice(2)) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pigallery2-knip-'));
  try {
    for (const file of sourceFiles()) {
      const source = path.join(root, file);
      if (!existsSync(source)) continue; // deleted in the working tree, not yet staged
      const target = path.join(dir, file);
      await mkdir(path.dirname(target), {recursive: true});
      await cp(source, target);
    }
    await symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    await run(process.execPath, [path.join(root, 'node_modules/knip/bin/knip.js'), ...args], {cwd: dir});
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  knip().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
