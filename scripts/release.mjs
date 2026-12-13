import {createWriteStream, realpathSync} from 'node:fs';
import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {parseArgs} from 'node:util';
import {ZipArchive} from 'archiver';
import {buildFrontend, root, run, runTool} from './tooling.mjs';
import {createBuildInfo} from './build-info.mjs';

export function releasePackage(source, {skipOptional = '', forceOptional = false, buildTime, buildCommitHash, appVersion, appVersionUrl} = {}) {
  const pkg = structuredClone(source);
  delete pkg.devDependencies;
  delete pkg.c8;
  pkg.scripts = {start: 'node ./src/backend/index.js'};
  const skipped = skipOptional.split(/[ ,]+/).filter(Boolean);
  for (const name of Object.keys(pkg.optionalDependencies || {})) {
    if (skipped.some(pattern => name.includes(pattern))) delete pkg.optionalDependencies[name];
  }
  if (forceOptional) {
    Object.assign(pkg.dependencies, pkg.optionalDependencies);
    delete pkg.optionalDependencies;
  }
  pkg.buildTime = buildTime || new Date().toISOString();
  if (buildCommitHash) pkg.buildCommitHash = buildCommitHash;
  if (appVersion) pkg.appVersion = appVersion;
  if (appVersionUrl) pkg.appVersionUrl = appVersionUrl;
  return pkg;
}

export async function createRelease(options = {}) {
  const releaseDir = path.join(root, 'release');
  const buildInfo = createBuildInfo();
  await rm(releaseDir, {recursive: true, force: true});
  await mkdir(releaseDir, {recursive: true});
  await buildFrontend({outputPath: 'release/dist', languages: options.languages, release: true, buildInfo});
  await runTool('typescript/bin/tsc', ['--project', 'tsconfig.release.json']);
  for (const file of ['README.md', 'LICENSE', 'src/backend/model/diagnostics/image_formats', 'src/backend/model/diagnostics/blank.jpg']) {
    const target = path.join(releaseDir, file);
    await mkdir(path.dirname(target), {recursive: true});
    await cp(path.join(root, file), target, {recursive: true});
  }
  const source = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  await writeFile(path.join(releaseDir, 'package.json'), JSON.stringify(releasePackage(source, {...options, ...buildInfo}), null, 2) + '\n');
  const lockArgs = ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'];
  if (process.env.npm_execpath && path.extname(process.env.npm_execpath).toLowerCase() === '.js') {
    await run(process.execPath, [process.env.npm_execpath, ...lockArgs], {cwd: releaseDir});
  } else {
    await run('npm', lockArgs, {cwd: releaseDir, shell: process.platform === 'win32'});
  }
  if (options.skipZip) {
    console.log('Release ready: release/');
    return;
  }

  const archive = new ZipArchive({zlib: {level: 9}});
  const output = pipeline(archive, createWriteStream(path.join(root, 'pigallery2.zip')));
  archive.glob('**/*', {cwd: releaseDir, dot: true, nodir: true});
  await Promise.all([output, archive.finalize()]);
  console.log('Release ready: release/ and pigallery2.zip');
}

if (process.argv[1] && realpathSync(process.argv[1]) === path.join(root, 'scripts/release.mjs')) {
  const {values} = parseArgs({options: {
    languages: {type: 'string'},
    'skip-opt-packages': {type: 'string'},
    'force-opt-packages': {type: 'boolean'},
    'skip-zip': {type: 'boolean'},
  }});
  await createRelease({
    languages: values.languages,
    skipOptional: values['skip-opt-packages'],
    forceOptional: values['force-opt-packages'],
    skipZip: values['skip-zip'],
  });
}
