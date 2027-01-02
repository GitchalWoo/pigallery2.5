import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as util from 'node:util';
import {type Request} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../../../src/common/entities/Error';
import {ObjectManagers} from '../../../../../src/backend/model/ObjectManagers';
import {SettingsMWs} from '../../../../../src/backend/middlewares/admin/SettingsMWs';
import {ServerConfig, ServerUserConfig} from '../../../../../src/common/config/private/PrivateConfig';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import {Config} from '../../../../../src/common/config/private/Config';
import {SupportedFormats} from '../../../../../src/common/SupportedFormats';
import {UserRoles} from '../../../../../src/common/entities/UserDTO';
import {ExtensionConfigWrapper} from '../../../../../src/backend/model/extension/ExtensionConfigWrapper';
import {ConfigClassBuilder} from 'typeconfig/node';
import {DBTestHelper} from '../../../DBTestHelper';
import {TestHelper} from '../../../../TestHelper';


declare let describe: any;
declare const it: any;
declare const before: any;
declare const beforeEach: any;
declare const afterEach: any;
const tmpDescribe = describe;
describe = DBTestHelper.describe();

describe('Settings middleware', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;

  before(sqlHelper.clearDB);
  beforeEach(async () => {
    await sqlHelper.initDB();
    await ObjectManagers.getInstance().init();
  });

  it('keeps the running and persisted config when media settings are rejected', async () => {
    const runningFolder = Config.Media.folder;
    const savedFolder = (await ExtensionConfigWrapper.original()).Media.folder;
    const media = ConfigClassBuilder.attachPrivateInterface(Config.Media).toJSON({skipTags: {secret: true}});
    const req = {
      session: {context: {user: {role: UserRoles.Admin}}},
      body: {settingsPath: 'Media', settings: {...media, folder: path.join(TestHelper.TMP_DIR, 'missing-media-folder')}},
    } as Request;
    const error = await new Promise<unknown>((resolve, reject) => {
      SettingsMWs.updateSettings(req, null!, resolve).catch(reject);
    });
    expect(error).to.be.instanceOf(ErrorDTO).and.have.property('code', ErrorCodes.SETTINGS_ERROR);
    expect(Config.Media.folder).to.equal(runningFolder);
    expect((await ExtensionConfigWrapper.original()).Media.folder).to.equal(savedFolder);
  });

  it('should refuse a log file name of only spaces', async () => {
    const server = ConfigClassBuilder.attachPrivateInterface(Config.Server).toJSON({skipTags: {secret: true}}) as Record<string, any>;
    const save = (file: string): Promise<ErrorDTO | undefined> => {
      const req: any = {
        session: {context: {user: {role: UserRoles.Admin}}}, sessionOptions: {}, query: {}, params: {},
        body: {settingsPath: 'Server', settings: {...server, Log: {...server['Log'], file}}}
      };
      return new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(req, null!, resolve as any).catch(resolve);
      });
    };

    const err = await save(' ');
    expect(err).to.be.instanceOf(ErrorDTO);
    expect(err!.message).to.contain('Server.Log.file');
    expect(Config.Server.Log.file).to.equal('');
    expect((await ExtensionConfigWrapper.original()).Server.Log.file).to.equal('');

    expect(await save('')).to.be.undefined;
  });

  it('should save empty enforced users settings', (done: (err?: any) => void) => {
    const req: any = {
      session: {context: {user: {role: UserRoles.Admin}}},
      sessionOptions: {},
      query: {},
      params: {},
      body: {
        settingsPath: 'Users',
        settings: ConfigClassBuilder.attachPrivateInterface(new ServerUserConfig()).toJSON()
      }
    };
    req.body.settings.enforcedUsers = [];
    const next: any = (err: ErrorDTO) => {
      try {
        expect(err).to.be.undefined;
        expect(Config.Users.enforcedUsers.length).to.be.equal(0);
        done();
      } catch (err) {
        console.error(err);
        done(err);
      }
    };
    SettingsMWs.updateSettings(req, null!, next);


  });
  it('should save enforced users settings', (done: (err?: any) => void) => {

    const req: any = {
      session: {context: {user: {role: UserRoles.Admin}}},
      sessionOptions: {},
      query: {},
      params: {},
      body: {
        settingsPath: 'Users',
        settings: {
          enforcedUsers: [],
          authenticationRequired: false,
          unAuthenticatedUserRole: UserRoles.User
        }
      }
    };

    req.body.settings.enforcedUsers = [{name: 'Apple', password: 'Apple pass', role: UserRoles.User}];

    const next2: any = (_err: ErrorDTO) => {
      try {
        expect(Config.Users.enforcedUsers.length).to.be.equal(1);
        expect(Config.Users.enforcedUsers[0].name).to.be.equal('Apple');
        expect(Config.Users.enforcedUsers.length).to.be.equal(1);
        ExtensionConfigWrapper.original().then((cfg) => {
          try {
            expect(cfg.Users.enforcedUsers.length).to.be.equal(1);
            expect(cfg.Users.enforcedUsers[0].name).to.be.equal('Apple');
            done();
          } catch (err) {
            console.error(err);
            done(err);
          }
        }).catch(done);
      } catch (err) {
        console.error(err);
        done(err);
      }
    };
    SettingsMWs.updateSettings(req, null!, next2);

  });


  it('rejects assigning Developer through nested or enforced-user settings', async () => {
    for (const settings of [
      {oidc: {autoCreateUserRole: UserRoles.Developer}},
      {enforcedUsers: [{name: 'protected', role: UserRoles.Developer}]}
    ]) {
      const req: any = {session: {context: {user: {role: UserRoles.Admin}}}, body: {settingsPath: 'Users', settings}};
      let error!: ErrorDTO;
      await SettingsMWs.updateSettings(req, null!, err => {error = err;});
      expect(error?.code).to.equal(ErrorCodes.SETTINGS_ERROR);
      expect(error.message!.toString()).to.include('above your own');
    }
  });

  it('prevents Admin from mapping or hijacking Cloudflare Access settings for a Developer user', async () => {
    const dev = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'dev_owner',
      password: 'dev-password',
      role: UserRoles.Developer,
    });
    const regularAdmin = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'regular_admin',
      password: 'admin-password',
      role: UserRoles.Admin,
    });

    const runUpdate = (req: any): Promise<ErrorDTO | undefined> =>
      new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(req, null!, (err?: unknown) => resolve(err as ErrorDTO | undefined)).catch(resolve as any);
      });

    // 1. Admin cannot add a mapping targeting a Developer (by userId or username)
    const adminAddDevReq: any = {
      session: {context: {user: {role: UserRoles.Admin}}},
      body: {
        settingsPath: 'Users',
        settings: {
          cloudflareAccess: {
            enabled: true,
            teamDomain: 'https://myteam.cloudflareaccess.com',
            audTag: 'aud-1',
            externalHostname: 'photos.example.com',
            tunnelPeerIps: ['10.89.0.15'],
            userMappings: [{subject: 'cf-dev-sub', userId: dev.id, username: dev.name}],
          },
        },
      },
    };
    let error = await runUpdate(adminAddDevReq);
    expect(error?.code).to.equal(ErrorCodes.SETTINGS_ERROR);
    expect(error?.message?.toString()).to.include('above your own');

    // 2. Developer CAN save the mapping and trust settings
    const devSaveReq: any = {
      session: {context: {user: {role: UserRoles.Developer}}},
      body: adminAddDevReq.body,
    };
    error = await runUpdate(devSaveReq);
    expect(error).to.be.undefined;

    // 3. While a Developer is mapped, Admin CANNOT change trust settings (e.g. teamDomain or tunnelPeerIps)
    const adminTamperTrustReq: any = {
      session: {context: {user: {role: UserRoles.Admin}}},
      body: {
        settingsPath: 'Users',
        settings: {
          cloudflareAccess: {
            enabled: true,
            teamDomain: 'https://attacker.cloudflareaccess.com',
            audTag: 'aud-1',
            externalHostname: 'photos.example.com',
            tunnelPeerIps: ['10.89.0.15'],
            userMappings: [{subject: 'cf-dev-sub', userId: dev.id, username: dev.name}],
          },
        },
      },
    };
    error = await runUpdate(adminTamperTrustReq);
    expect(error?.code).to.equal(ErrorCodes.SETTINGS_ERROR);
    expect(error?.message?.toString()).to.include('above your own');

    // 4. Admin CAN still add a mapping for a user at or below Admin role when trust settings are unchanged
    const adminAddSelfReq: any = {
      session: {context: {user: {role: UserRoles.Admin}}},
      body: {
        settingsPath: 'Users',
        settings: {
          cloudflareAccess: {
            enabled: true,
            teamDomain: 'https://myteam.cloudflareaccess.com',
            audTag: 'aud-1',
            externalHostname: 'photos.example.com',
            tunnelPeerIps: ['10.89.0.15'],
            userMappings: [
              {subject: 'cf-dev-sub', userId: dev.id, username: dev.name},
              {subject: 'cf-admin-sub', userId: regularAdmin.id, username: regularAdmin.name},
            ],
          },
        },
      },
    };
    error = await runUpdate(adminAddSelfReq);
    expect(error).to.be.undefined;

    // Clean up Cloudflare Access config so later tests start disabled
    const resetReq: any = {
      session: {context: {user: {role: UserRoles.Developer}}},
      body: {
        settingsPath: 'Users',
        settings: {
          cloudflareAccess: {
            enabled: false,
            teamDomain: '',
            audTag: '',
            externalHostname: '',
            tunnelPeerIps: [],
            userMappings: [],
          },
        },
      },
    };
    error = await runUpdate(resetReq);
    expect(error).to.be.undefined;
  });

  describe('config.json protection', () => {
    let configPath: string;
    let savedFile: string | null;
    let originalMaxPreviewMarkers: number;

    const saveMap = async (maxPreviewMarkers = 33): Promise<ErrorDTO | undefined> => {
      const map = ConfigClassBuilder.attachPrivateInterface(Config.Map).toJSON({skipTags: {secret: true}}) as Record<string, unknown>;
      const req: any = {
        session: {context: {user: {role: UserRoles.Admin}}},
        sessionOptions: {},
        query: {},
        params: {},
        body: {settingsPath: 'Map', settings: {...map, maxPreviewMarkers}},
      };
      return new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(req, null!, resolve as any).catch(resolve);
      });
    };

    beforeEach(async () => {
      originalMaxPreviewMarkers = Config.Map.maxPreviewMarkers;
      configPath = (ConfigClassBuilder.attachPrivateInterface(await ExtensionConfigWrapper.original()).__options as { configPath: string }).configPath;
      fs.mkdirSync(path.dirname(configPath), {recursive: true});
      savedFile = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;
    });

    afterEach(() => {
      if (savedFile === null) {
        fs.rmSync(configPath, {force: true});
      } else {
        fs.writeFileSync(configPath, savedFile);
      }
      Config.resetToDefaults();
      Config.loadSync({preventSaving: true});
      Config.Map.maxPreviewMarkers = originalMaxPreviewMarkers;
      SupportedFormats.init();
    });

    it('should not save over a config.json with an invalid value before a valid setting', async () => {
      const broken = JSON.stringify({Map: {enabled: 'not a boolean'}, Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, broken);
      const logged: string[] = [];
      const origError = console.error;
      console.error = (...args: unknown[]) => { logged.push(util.format(...args)); };
      try {
        const err = await saveMap(33);

        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(err!.message).to.contain('Can\'t read the config file or command-line/environment setting').and.to.contain('restart the app');
        expect((err!.details as Error)?.cause).to.be.undefined;
        expect(logged.join('\n')).to.contain('Map.enabled should be a boolean');
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(broken);
        expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
      } finally {
        console.error = origError;
      }
    });

    it('should not save over malformed JSON or non-object roots and should not leak secrets or paths', async () => {
      const cases = [
        {content: '{"Server": {"sessionSecret": ["super-secret-token-123"]}, "Map": {', expectedLog: 'invalid JSON syntax at position'},
        {content: '[]', expectedLog: 'configuration root must be a JSON object'},
        {content: 'null', expectedLog: 'configuration root must be a JSON object'},
      ];
      for (const tc of cases) {
        fs.writeFileSync(configPath, tc.content);
        const logged: string[] = [];
        const origError = console.error;
        console.error = (...args: unknown[]) => { logged.push(util.format(...args)); };
        try {
          const err = await saveMap(33);

          expect(err).to.be.instanceOf(ErrorDTO);
          expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
          expect(err!.message).to.contain('Can\'t read the config file or command-line/environment setting').and.to.contain('restart the app');
          expect(err!.message).to.not.contain('super-secret-token-123');
          expect(err!.message).to.not.contain(path.dirname(configPath));
          expect((err!.details as Error)?.cause).to.be.undefined;
          expect(logged.join('\n')).to.contain(tc.expectedLog);
          expect(logged.join('\n')).to.not.contain('super-secret-token-123');
          expect(fs.readFileSync(configPath, 'utf8')).to.equal(tc.content);
          expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
        } finally {
          console.error = origError;
        }
      }
    });

    it('should save on first start without config.json, with empty files, and with --config-save-if-not-exist=false', async () => {
      // First start without file
      fs.rmSync(configPath, {force: true});
      expect(await saveMap(33)).to.be.undefined;
      const first = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(first.Map.maxPreviewMarkers).to.equal(33);
      expect(first.AlbumCover.Sorting).to.be.an('array').and.not.be.empty;

      // Empty and whitespace-only files (e.g. touch config.json before bind mount)
      for (const empty of ['', '  \n\t ']) {
        fs.writeFileSync(configPath, empty);
        expect(await saveMap(34)).to.be.undefined;
        expect(JSON.parse(fs.readFileSync(configPath, 'utf8')).Map.maxPreviewMarkers).to.equal(34);
      }

      // --config-save-if-not-exist=false with no file
      fs.rmSync(configPath, {force: true});
      const configOptions = ConfigClassBuilder.attachPrivateInterface(Config).__options as ConfigClassOptions<ServerConfig>;
      const savedSaveIfNotExist = configOptions.saveIfNotExist;
      configOptions.saveIfNotExist = false;
      try {
        expect(await saveMap(35)).to.be.undefined;
        expect(JSON.parse(fs.readFileSync(configPath, 'utf8')).Map.maxPreviewMarkers).to.equal(35);
      } finally {
        configOptions.saveIfNotExist = savedSaveIfNotExist;
      }
    });

    it('should save settings normally and preserve unrelated sections in a valid config.json', async () => {
      fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));

      const err = await saveMap(44);

      expect(err).to.be.undefined;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Map.maxPreviewMarkers).to.equal(44);
      expect(persisted.Jobs.maxSavedProgress).to.equal(77);
      expect(Config.Map.maxPreviewMarkers).to.equal(44);
    });
  });
});
