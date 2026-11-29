import {expect} from 'chai';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ExtensionConfigWrapper} from '../../../../src/backend/model/extension/ExtensionConfigWrapper';
import {TestHelper} from '../../../TestHelper';
import * as fs from 'node:fs';
import * as path from 'node:path';


describe('Config', () => {
  const configFile = path.join(TestHelper.TMP_DIR, 'config.json');
  beforeEach(async () => {
    try {
      await fs.promises.rm(configFile, {force: true});
    } catch {
      // nothing to clean up
    }
  });
  afterEach(async () => {
    try {
      await fs.promises.rm(configFile, {force: true});
    } catch {
      // nothing to clean up
    }
    delete process.env['default-Media-tempFolder'];
  });
  it('should load default from env', () => {
    process.env['default-Media-tempFolder'] = 'test/test';
    const conf = ExtensionConfigWrapper.originalSync();
    expect(conf.Media.tempFolder).to.be.equal('test/test');
    expect(ConfigClassBuilder.attachPrivateInterface(conf.Media).__defaults['tempFolder']).to.be.equal('test/test');
    expect(process.env['default-Media-tempFolder']).to.be.equal('test/test');
    const conf2 = ExtensionConfigWrapper.originalSync();
    expect(ConfigClassBuilder.attachPrivateInterface(conf2.Media).__defaults['tempFolder']).to.be.equal('test/test');
    expect(conf2.Media.tempFolder).to.be.equal('test/test');
  });
});

describe('Config UI', () => {
  // An empty default that the settings form treats as required makes the whole
  // section unsavable ("Can't save: invalid form."), e.g. Server.Log.file.
  it('should mark every visible setting with an empty default as uiOptional', () => {
    const conf = ExtensionConfigWrapper.originalSync();
    const offenders: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = (state: Record<string, any>, prefix: string) => {
      for (const key of Object.keys(state)) {
        const s = state[key];
        const name = prefix + key;
        // fields shown only when relevant (e.g. the Mapbox token) may stay required
        if (s.volatile || s.tags?.secret || s.tags?.relevant) {
          continue;
        }
        if (s.isConfigType && s.value?.__state) {
          walk(s.value.__state, name + '.');
          continue;
        }
        if ((s.value === '' || s.value === null || typeof s.value === 'undefined') &&
          !s.tags?.uiOptional && !s.isConfigArrayType && !Array.isArray(s.value)) {
          offenders.push(name);
        }
      }
    };
    walk(ConfigClassBuilder.attachPrivateInterface(conf).__state, '');
    expect(offenders).to.deep.equal([]);
  });
});
