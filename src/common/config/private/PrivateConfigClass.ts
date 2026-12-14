import {ServerConfig} from './PrivateConfig';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'node:fs';
import {ConfigClass} from 'typeconfig/node';
import {IConfigClass} from 'typeconfig/common';
import {PasswordHelper} from '../../../backend/model/PasswordHelper';
import {ClientConfig, TAGS} from '../public/ClientConfig';

const upTime = new Date().toISOString();
// TODO: Refactor Config to be injectable globally.
// This is a bad habit to let the Config know if its in a testing env.
const isTesting = Number(process.env['NODE_ENV']) === 1 || ['afterEach', 'after', 'beforeEach', 'before', 'describe', 'it']
  .every((fn) => (global as Record<string, unknown>)[fn] instanceof Function);
if (isTesting) {
  console.log('Running Config in testing mode');
}

@ConfigClass<IConfigClass<TAGS> & ServerConfig>({
  configPath: path.join(__dirname, !isTesting ? './../../../../config.json' : './../../../../test/tmp/config.json'),
  crateConfigPathIfNotExists: isTesting,
  saveIfNotExist: true,
  attachDescription: true,
  enumsAsString: true,
  softReadonly: true,
  cli: {
    enable: {
      configPath: true,
      attachState: true,
      attachDescription: true,
      rewriteCLIConfig: true,
      rewriteENVConfig: true,
      enumsAsString: true,
      saveIfNotExist: true,
      exitOnConfig: true,
    },
    defaults: {
      enabled: true,
    },
  },
  onLoadedSync: (config) => {
    const changed = PrivateConfigClass.normalizeEnforcedUsers(config);
    if (changed && !PrivateConfigClass.isReadOnlyLoad(config)) {
      config.saveSync();
    }
  }
})
export class PrivateConfigClass extends ServerConfig {
  private static readonly readOnlyLoadInstances = new WeakSet<object>();

  public static markReadOnlyLoad(config: object): void {
    PrivateConfigClass.readOnlyLoadInstances.add(config);
  }

  public static isReadOnlyLoad(config: object): boolean {
    return PrivateConfigClass.readOnlyLoadInstances.has(config);
  }

  public static normalizeEnforcedUsers(config: ServerConfig): boolean {
    let changed = false;
    for (let i = 0; i < config.Users.enforcedUsers.length; ++i) {
      const uc = config.Users.enforcedUsers[i];

      // encrypt password in memory; callers decide whether to persist
      if (uc.password) {
        if (!uc.encryptedPassword) {
          uc.encryptedPassword = PasswordHelper.cryptPassword(uc.password);
        }
        uc.password = '';
        changed = true;
      }
      if (!uc.encrypted) {
        uc.encrypted = !!uc.encryptedPassword;
        changed = true;
      }
      if (!uc.encrypted && !uc.password) {
        throw new Error('Password error for enforced user: ' + uc.name);
      }
    }
    return changed;
  }

  constructor() {
    super();
    if (!this.Server.sessionSecret || this.Server.sessionSecret.length === 0) {
      this.Server.sessionSecret = [
        crypto.randomBytes(256).toString('hex'),
        crypto.randomBytes(256).toString('hex'),
        crypto.randomBytes(256).toString('hex'),
      ];
    }

    // Releases embed provenance in package.json; local builds use an ignored sidecar.
    interface BuildInfo { appVersion?: string; appVersionUrl?: string; buildTime?: string; buildCommitHash?: string; }
    let buildInfo = require('../../../../package.json') as BuildInfo;
    const buildInfoPath = path.join(__dirname, '../../../../build-info.json');
    if (!buildInfo.appVersion && fs.existsSync(buildInfoPath)) {
      buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8')) as BuildInfo;
    }
    this.Environment.appVersion = buildInfo.appVersion || 'pigallery2.5@source';
    this.Environment.appVersionUrl = buildInfo.appVersionUrl || 'https://github.com/GitchalWoo/pigallery2.5/';
    this.Environment.buildTime = buildInfo.buildTime;
    this.Environment.buildCommitHash = buildInfo.buildCommitHash;
    this.Environment.upTime = upTime;
    this.Environment.isDocker = !!process.env['PI_DOCKER'];
  }

  getClientConfig() {
    return (this as unknown as IConfigClass<TAGS>).toJSON({
      attachVolatile: true,
      skipTags: {secret: true},
      keepTags: {client: true}
    }) as unknown as ClientConfig;
  }


}
