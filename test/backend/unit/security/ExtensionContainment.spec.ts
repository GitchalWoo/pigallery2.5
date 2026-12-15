import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import AdmZip from 'adm-zip';
import {Config} from '../../../../src/common/config/private/Config';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {ExtensionManager} from '../../../../src/backend/model/extension/ExtensionManager';
import {ExtensionObject} from '../../../../src/backend/model/extension/ExtensionObject';
import {ExtensionPath} from '../../../../src/backend/model/extension/ExtensionPath';
import {ExtensionConfigTemplateLoader} from '../../../../src/backend/model/extension/ExtensionConfigTemplateLoader';
import {ExtensionConfigWrapper} from '../../../../src/backend/model/extension/ExtensionConfigWrapper';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ServerExtensionsEntryConfig} from '../../../../src/common/config/private/subconfigs/ServerExtensionsConfig';

describe('Extension filesystem containment', () => {
  let root: string;
  let originalFolder: string;
  let originalEnabled: boolean;
  let manager: ExtensionManager;
  beforeEach(() => {
    originalFolder = ProjectPath.ExtensionFolder;
    originalEnabled = Config.Extensions.enabled;
    Config.Extensions.enabled = true;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-extension-containment-'));
    ProjectPath.ExtensionFolder = path.join(root, 'extensions');
    fs.mkdirSync(ProjectPath.ExtensionFolder);
    fs.mkdirSync(path.join(root, 'outside'));
    fs.writeFileSync(path.join(root, 'outside/keep'), 'keep');
    manager = new ExtensionManager();
  });
  afterEach(() => {
    ProjectPath.ExtensionFolder = originalFolder;
    Config.Extensions.enabled = originalEnabled;
    fs.rmSync(root, {recursive: true, force: true});
  });

  for (const name of ['', '.', '..', '../outside', '/outside', 'a/b', 'a\\b', 'C:drive', 'a\0b']) {
    it(`rejects invalid extension names before install, reload, or delete: ${JSON.stringify(name)}`, async () => {
      await assert.rejects(manager.installExtension(name), /Invalid extension/);
      await assert.rejects(manager.reloadExtension(name), /Invalid extension/);
      await assert.rejects(manager.deleteExtension(name), /Invalid extension/);
      assert.equal(fs.readFileSync(path.join(root, 'outside/keep'), 'utf8'), 'keep');
    });
  }

  it('rejects external, internal, and dangling extension folder aliases', async () => {
    fs.mkdirSync(path.join(ProjectPath.ExtensionFolder, 'real'));
    for (const [name, target] of [['external', path.join(root, 'outside')], ['internal', 'real'], ['dangling', 'missing']]) {
      fs.symlinkSync(target, path.join(ProjectPath.ExtensionFolder, name));
      assert.throws(() => ExtensionPath.folder(name), /symbolic link/);
      await assert.rejects(manager.deleteExtension(name), /symbolic link/);
    }
    assert.ok(fs.existsSync(path.join(ProjectPath.ExtensionFolder, 'real')));
  });

  it('rejects linked extension code, config, and package files before loading', async () => {
    const ext = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(ext);
    fs.writeFileSync(path.join(root, 'outside/code.js'), 'throw new Error("OUTSIDE CODE EXECUTED")');
    for (const file of ['server.js', 'config.js', 'package.json']) {
      fs.symlinkSync(path.join(root, 'outside/code.js'), path.join(ext, file));
      assert.throws(() => ExtensionPath.optionalEntry(ext, file), /symlink escapes/);
    }
    assert.throws(() => new ExtensionConfigTemplateLoader().loadSingleExtension('sample', Config), /symlink escapes/);
    Config.Extensions.extensions.addProperty('sample', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('sample'));
    try {
      await assert.rejects((manager as any).initSingleExtension('sample'), /symlink escapes/);
    } finally {
      Config.Extensions.extensions.removeProperty('sample');
    }
  });

  it('does not execute external code during cleanup', async () => {
    const ext = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(ext);
    const serverEntry = path.join(ext, 'server.js');
    fs.writeFileSync(serverEntry, `
      exports.init = () => {};
      exports.cleanUp = () => require('node:fs').writeFileSync(__dirname + '/cleaned', 'original');
    `);
    fs.writeFileSync(path.join(root, 'outside/code.js'), 'throw new Error("OUTSIDE CODE EXECUTED")');
    Config.Extensions.extensions.addProperty('sample', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('sample'));
    try {
      await manager.reloadExtension('sample');
      fs.unlinkSync(serverEntry);
      fs.symlinkSync(path.join(root, 'outside/code.js'), serverEntry);
      await assert.rejects(manager.reloadExtension('sample'), /symlink escapes/);
      assert.equal(fs.readFileSync(path.join(ext, 'cleaned'), 'utf8'), 'original');
      assert.equal(manager.extObjects['sample'], undefined);
    } finally {
      Config.Extensions.extensions.removeProperty('sample');
      delete require.cache[serverEntry];
    }
  });

  it('does not save a config that it could not read fully when it deletes an extension', async () => {
    const folder = path.join(ProjectPath.ExtensionFolder, 'to-delete');
    fs.mkdirSync(folder);
    const serverEntry = path.join(folder, 'server.js');
    fs.writeFileSync(serverEntry, `
      exports.init = () => {};
      exports.cleanUp = () => require('node:fs').writeFileSync(__dirname + '/cleaned', 'cleaned');
    `);
    Config.Extensions.extensions.addProperty('to-delete', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('to-delete'));
    const config = await ExtensionConfigWrapper.original();
    const configPath = (ConfigClassBuilder.attachPrivateInterface(config).__options as { configPath: string }).configPath;
    const file = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;
    // everything after the broken value would be saved with its default (both type errors and range errors)
    const brokenCases = [
      JSON.stringify({Map: {enabled: 'not a boolean'}, Jobs: {maxSavedProgress: 77}}),
      JSON.stringify({Server: {port: 65536}, Jobs: {maxSavedProgress: 77}}),
    ];
    try {
      await manager.reloadExtension('to-delete');
      assert.ok(manager.extObjects['to-delete']);
      for (const broken of brokenCases) {
        fs.writeFileSync(configPath, broken);

        await assert.rejects(manager.deleteExtension('to-delete'), /Can't read the config file/);
        assert.equal(fs.readFileSync(configPath, 'utf8'), broken);
        // nothing is changed before the config is known to be readable: the extension still runs, its folder stays
        assert.ok(manager.extObjects['to-delete']);
        assert.equal(fs.existsSync(path.join(folder, 'cleaned')), false);
        assert.ok(fs.existsSync(serverEntry));
      }
    } finally {
      if (file === null) {
        fs.unlinkSync(configPath);
      } else {
        fs.writeFileSync(configPath, file);
      }
      if (manager.extObjects['to-delete']) {
        await (manager as unknown as { cleanUpSingleExtension(id: string): Promise<void> }).cleanUpSingleExtension('to-delete');
      }
      Config.Extensions.extensions.removeProperty('to-delete');
      delete require.cache[serverEntry];
    }
  });

  it('does not hold the config lock while extension cleanup runs and preserves concurrent settings saves', async () => {
    const folder = path.join(ProjectPath.ExtensionFolder, 'slow-delete');
    fs.mkdirSync(folder);
    const serverEntry = path.join(folder, 'server.js');
    let cleanUpEntered!: () => void;
    const cleanUpStarted = new Promise<void>(resolve => {cleanUpEntered = resolve;});
    let releaseCleanUp!: () => void;
    const cleanUpGate = new Promise<void>(resolve => {releaseCleanUp = resolve;});
    (global as Record<string, unknown>)['__testSlowDeleteHook'] = async () => {
      cleanUpEntered();
      await cleanUpGate;
    };
    fs.writeFileSync(serverEntry, `
      exports.init = () => {};
      exports.cleanUp = () => global.__testSlowDeleteHook();
    `);
    Config.Extensions.extensions.addProperty('slow-delete', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('slow-delete'));
    const config = await ExtensionConfigWrapper.original();
    const configPath = (ConfigClassBuilder.attachPrivateInterface(config).__options as { configPath: string }).configPath;
    const file = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;
    try {
      await manager.reloadExtension('slow-delete');
      fs.writeFileSync(configPath, JSON.stringify({
        Jobs: {maxSavedProgress: 20},
        Extensions: {extensions: {'slow-delete': {enabled: true, path: 'slow-delete'}}},
      }));

      const deletePromise = manager.deleteExtension('slow-delete');
      await cleanUpStarted;

      // Config reads and writes must not block while extension cleanUp() is running
      const readDuringCleanup = await ExtensionConfigWrapper.withConfigLock(() => ExtensionConfigWrapper.original());
      assert.equal(readDuringCleanup.Jobs.maxSavedProgress, 20);

      // Simulate a concurrent settings save completing during extension cleanup
      await ExtensionConfigWrapper.withConfigLock(async () => {
        const cfg = await ExtensionConfigWrapper.original(false, true);
        cfg.Jobs.maxSavedProgress = 88;
        await cfg.save();
      });

      releaseCleanUp();
      await deletePromise;

      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      assert.equal(persisted.Jobs.maxSavedProgress, 88);
      assert.equal(persisted.Extensions.extensions['slow-delete'], undefined);
    } finally {
      releaseCleanUp?.();
      delete (global as Record<string, unknown>)['__testSlowDeleteHook'];
      if (file === null) {
        fs.rmSync(configPath, {force: true});
      } else {
        fs.writeFileSync(configPath, file);
      }
      if (manager.extObjects['slow-delete']) {
        await (manager as unknown as { cleanUpSingleExtension(id: string): Promise<void> }).cleanUpSingleExtension('slow-delete');
      }
      Config.Extensions.extensions.removeProperty('slow-delete');
      delete require.cache[serverEntry];
    }
  });

  it('rejects directory modules and dangling code links', () => {
    const ext = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(ext);
    fs.mkdirSync(path.join(ext, 'server.js'));
    assert.throws(() => ExtensionPath.optionalEntry(ext, 'server.js'), /entry type/);
    fs.symlinkSync('missing.js', path.join(ext, 'config.js'));
    assert.throws(() => ExtensionPath.optionalEntry(ext, 'config.js'), /ENOENT/);
  });

  it('ignores private download staging during extension discovery', () => {
    fs.mkdirSync(path.join(ProjectPath.ExtensionFolder, '.download-test'));
    fs.writeFileSync(path.join(ProjectPath.ExtensionFolder, 'archive.zip'), 'archive');
    fs.mkdirSync(path.join(ProjectPath.ExtensionFolder, 'sample'));
    assert.deepEqual((new ExtensionConfigTemplateLoader() as any).getExtensionFolders(), ['sample']);
  });

  it('marks matching extension IDs as installed without changing catalog entries', async () => {
    manager.repository.getExtensionList = async () => [
      {id: 'Sample', name: 'Installed'},
      {id: 'other', name: 'Uninstalled'},
    ] as any;
    Config.Extensions.extensions.addProperty('sample', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('sample'));
    try {
      const result = await manager.getExtensionListWithInstallStatus();
      assert.deepEqual(result.map(entry => entry.installed), [true, false]);
      assert.equal(result[0].name, 'Installed');
    } finally {
      Config.Extensions.extensions.removeProperty('sample');
    }
  });

  it('skips unsafe discovery entries and keeps valid extensions available', () => {
    fs.mkdirSync(path.join(ProjectPath.ExtensionFolder, 'valid'));
    fs.mkdirSync(path.join(ProjectPath.ExtensionFolder, 'my extension'));
    fs.symlinkSync(path.join(root, 'outside'), path.join(ProjectPath.ExtensionFolder, 'external'));
    fs.symlinkSync('missing', path.join(ProjectPath.ExtensionFolder, 'dangling'));
    assert.deepEqual((new ExtensionConfigTemplateLoader() as any).getExtensionFolders(), ['valid']);
    assert.throws(() => ExtensionPath.folder('my extension'), /Invalid extension/);
  });

  it('skips linked templates during bulk discovery but rejects direct loading', () => {
    const folder = path.join(ProjectPath.ExtensionFolder, 'unsafe');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(root, 'outside/server.js'), 'throw new Error("OUTSIDE CODE EXECUTED")');
    fs.symlinkSync(path.join(root, 'outside/server.js'), path.join(folder, 'server.js'));
    const loader = new ExtensionConfigTemplateLoader();
    const config: any = {Extensions: {extensions: {keys: (): string[] => []}}};
    assert.doesNotThrow(() => loader.loadExtensionTemplates(config));
    assert.throws(() => loader.loadSingleExtension('unsafe', Config), /symlink escapes/);
  });

  it('does not rediscover rolled-back templates from the in-memory cache', () => {
    const folder = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'server.js'), 'module.exports = {};');
    const entries = new Map<string, unknown>();
    const config: any = {Extensions: {extensions: {
      keys: () => Array.from(entries.keys()),
      addProperty: (name: string, _type: unknown, value: unknown) => entries.set(name, value),
      removeProperty: (name: string) => entries.delete(name)
    }}};
    const loader = new ExtensionConfigTemplateLoader();
    loader.loadSingleExtension('sample', config);
    assert.ok(entries.has('sample'));
    fs.rmSync(folder, {recursive: true});
    loader.forgetExtension('sample');
    loader.loadExtensionTemplates(config);
    assert.equal(entries.has('sample'), false);
  });

  for (const phase of ['extract', 'template', 'init']) {
    it(`removes its own extension directory after ${phase} failure and allows retry`, async () => {
      manager.repository.getExtensionList = async () => [{id: 'sample', zipUrl: 'https://example.invalid/extension.zip'} as any];
      (manager as any).downloadFile = async (_url: string, target: string) => {
        const zip = new AdmZip();
        zip.addFile('server.js', Buffer.from('module.exports = {};'));
        zip.writeZip(target);
      };
      const loader = ExtensionConfigTemplateLoader.Instance;
      const originalLoad = loader.loadSingleExtension;
      const originalExtract = (manager as any).unzipFile.bind(manager);
      let fail = true;
      let released = false;
      loader.loadSingleExtension = () => {
        if (fail && phase === 'template') throw new Error('template failure');
      };
      (manager as any).initSingleExtension = async () => {
        if (fail && phase === 'init') {
          const partial = new ExtensionObject('partial', 'sample', 'sample', manager.events);
          partial.messengers.cleanUp = () => { released = true; };
          manager.extObjects['partial'] = partial;
          throw new Error('init failure');
        }
      };
      (manager as any).unzipFile = async (archive: string, folder: string) => {
        await originalExtract(archive, folder);
        if (fail && phase === 'extract') throw new Error('extract failure');
      };
      try {
        await assert.rejects(manager.installExtension('sample'), new RegExp(phase + ' failure'));
        assert.deepEqual(fs.readdirSync(ProjectPath.ExtensionFolder), []);
        assert.deepEqual(Object.keys(manager.extObjects), []);
        if (phase === 'init') assert.equal(released, true);
        fail = false;
        await manager.installExtension('sample');
        assert.deepEqual(fs.readdirSync(ProjectPath.ExtensionFolder), ['sample']);
        assert.ok(fs.existsSync(path.join(ProjectPath.ExtensionFolder, 'sample/server.js')));
      } finally {
        loader.loadSingleExtension = originalLoad;
      }
    });
  }

  it('preserves existing installations when extraction fails', async () => {
    const folder = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'server.js'), 'original');
    manager.repository.getExtensionList = async () => [{id: 'sample', zipUrl: 'https://example.invalid/extension.zip'} as any];
    (manager as any).downloadFile = async (_url: string, target: string) => {
      const zip = new AdmZip();
      zip.addFile('server.js', Buffer.from('overwrite'));
      zip.writeZip(target);
    };
    await assert.rejects(manager.installExtension('sample'), /destination already exists/);
    assert.equal(fs.readFileSync(path.join(folder, 'server.js'), 'utf8'), 'original');
    assert.deepEqual(fs.readdirSync(ProjectPath.ExtensionFolder), ['sample']);
  });

  async function extract(zip: AdmZip): Promise<void> {
    const archive = path.join(ProjectPath.ExtensionFolder, 'archive.zip');
    zip.writeZip(archive);
    const target = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(target, {recursive: true});
    await (manager as any).unzipFile(archive, target);
  }

  for (const name of ['../escape', '/absolute', 'C:/escape', 'dir/../../escape', 'dir\\escape', 'a/./b']) {
    it(`rejects unsafe archive names before extracting: ${name}`, async () => {
      const zip = new AdmZip();
      const entry = zip.addFile('placeholder', Buffer.from('bad'));
      entry.entryName = name;
      await assert.rejects(extract(zip), /Unsafe extension archive/);
      assert.deepEqual(fs.readdirSync(path.join(ProjectPath.ExtensionFolder, 'sample')), []);
      assert.equal(fs.readFileSync(path.join(root, 'outside/keep'), 'utf8'), 'keep');
    });
  }

  it('rejects archive symlinks', async () => {
    const zip = new AdmZip();
    const entry = zip.addFile('link', Buffer.from('../../outside'));
    entry.attr = (0o120777 << 16) >>> 0;
    await assert.rejects(extract(zip), /Unsafe extension archive/);
  });

  for (const wrapped of [false, true]) {
    it(`extracts normal ${wrapped ? 'wrapped' : 'flat'} archives and nested files`, async () => {
      const zip = new AdmZip();
      const prefix = wrapped ? 'repository-main/' : '';
      zip.addFile(prefix + 'server.js', Buffer.from('module.exports = {};'));
      zip.addFile(prefix + 'assets/icon.txt', Buffer.from('icon'));
      await extract(zip);
      const ext = path.join(ProjectPath.ExtensionFolder, 'sample');
      assert.equal(fs.readFileSync(path.join(ext, 'assets/icon.txt'), 'utf8'), 'icon');
      assert.deepEqual(fs.readdirSync(ext).sort(), ['assets', 'server.js']);
    });
  }

  it('does not overwrite existing files or follow destination symlinks', async () => {
    const ext = path.join(ProjectPath.ExtensionFolder, 'sample');
    fs.mkdirSync(ext);
    fs.symlinkSync(path.join(root, 'outside/keep'), path.join(ext, 'server.js'));
    const zip = new AdmZip();
    zip.addFile('server.js', Buffer.from('overwrite'));
    await assert.rejects(extract(zip), /symlink escapes/);
    assert.equal(fs.readFileSync(path.join(root, 'outside/keep'), 'utf8'), 'keep');
    assert.deepEqual(fs.readdirSync(ext), ['server.js']);
  });

  it('cleans download staging when installation fails', async () => {
    manager.repository.getExtensionList = async () => [{id: 'sample', zipUrl: 'https://example.invalid/extension.zip'} as any];
    (manager as any).downloadFile = async () => { throw new Error('download failed'); };
    await assert.rejects(manager.installExtension('sample'), /download failed/);
    assert.deepEqual(fs.readdirSync(ProjectPath.ExtensionFolder), []);
  });
});
