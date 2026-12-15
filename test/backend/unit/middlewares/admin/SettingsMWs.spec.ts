import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as util from 'node:util';
import {type Request} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../../../src/common/entities/Error';
import {ObjectManagers} from '../../../../../src/backend/model/ObjectManagers';
import {SettingsMWs} from '../../../../../src/backend/middlewares/admin/SettingsMWs';
import {RenderingMWs} from '../../../../../src/backend/middlewares/RenderingMWs';
import {ConfigDiagnostics} from '../../../../../src/backend/model/diagnostics/ConfigDiagnostics';
import {PasswordHelper} from '../../../../../src/backend/model/PasswordHelper';
import {ServerConfig, ServerUserConfig} from '../../../../../src/common/config/private/PrivateConfig';
import {PrivateConfigClass} from '../../../../../src/common/config/private/PrivateConfigClass';
import {SortByTypes} from '../../../../../src/common/entities/SortingMethods';
import {ServerExtensionsEntryConfig} from '../../../../../src/common/config/private/subconfigs/ServerExtensionsConfig';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import {ConfigLoader} from 'typeconfig/src/ConfigLoader';
import {Config} from '../../../../../src/common/config/private/Config';
import {SupportedFormats} from '../../../../../src/common/SupportedFormats';
import {UserRoles} from '../../../../../src/common/entities/UserDTO';
import {ExtensionConfigWrapper} from '../../../../../src/backend/model/extension/ExtensionConfigWrapper';
import {ExtensionConfigTemplateLoader} from '../../../../../src/backend/model/extension/ExtensionConfigTemplateLoader';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ConfigProperty, SubConfigClass} from 'typeconfig/common';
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

  describe('config.json protection', () => {
    let configPath: string;
    let savedFile: string | null;
    let originalMaxPreviewMarkers: number;
    let originalMaxSavedProgress: number;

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

    const saveJobs = async (maxSavedProgress = 88): Promise<ErrorDTO | undefined> => {
      const jobs = ConfigClassBuilder.attachPrivateInterface(Config.Jobs).toJSON({skipTags: {secret: true}}) as Record<string, unknown>;
      const req: any = {
        session: {context: {user: {role: UserRoles.Admin}}},
        sessionOptions: {},
        query: {},
        params: {},
        body: {settingsPath: 'Jobs', settings: {...jobs, maxSavedProgress}},
      };
      return new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(req, null!, resolve as any).catch(resolve);
      });
    };

    beforeEach(async () => {
      originalMaxPreviewMarkers = Config.Map.maxPreviewMarkers;
      originalMaxSavedProgress = Config.Jobs.maxSavedProgress;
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
      Config.Jobs.maxSavedProgress = originalMaxSavedProgress;
      SupportedFormats.init();
    });

    // the app reads the file up to the first invalid value: saving would write the defaults over everything after it
    it('should not save over a config.json with an invalid value before a valid setting', async () => {
      const broken = JSON.stringify({Map: {enabled: 'not a boolean'}, Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, broken);

      const err = await saveMap(33);

      expect(err).to.be.instanceOf(ErrorDTO);
      expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
      expect(err!.message).to.contain('Map.enabled').and.to.contain('by hand');
      expect(err!.message).to.not.contain(path.dirname(configPath));
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(broken);
      expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
    });

    it('should not save over a config.json with an out-of-range numeric value', async () => {
      const broken = JSON.stringify({Server: {port: 65536}, Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, broken);

      const err = await saveMap(33);

      expect(err).to.be.instanceOf(ErrorDTO);
      expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
      expect(err!.message).to.contain('out of the allowed range').and.to.contain('by hand');
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(broken);
      expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
    });

    it('should not save over a config.json that is malformed JSON and should not leak secrets or paths', async () => {
      const malformed = '{"Server": {"sessionSecret": ["super-secret-token-123"]}, "Map": {';
      fs.writeFileSync(configPath, malformed);

      const err = await saveMap(33);

      expect(err).to.be.instanceOf(ErrorDTO);
      expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
      expect(err!.message).to.contain('invalid JSON syntax').and.to.contain('by hand');
      expect(err!.message).to.not.contain('super-secret-token-123');
      expect(err!.message).to.not.contain(path.dirname(configPath));
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(malformed);
      expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
    });

    it('should not overwrite malformed JSON before validation when --config-rewrite-cli=true is set', async () => {
      const malformed = '{"Map": {';
      fs.writeFileSync(configPath, malformed);
      const configOptions = ConfigClassBuilder.attachPrivateInterface(Config).__options as ConfigClassOptions<ServerConfig>;
      const savedRewriteCli = configOptions.rewriteCLIConfig;
      const savedArgv = [...process.argv];
      configOptions.rewriteCLIConfig = true;
      process.argv.push('--Server-port=4321');
      try {
        const err = await saveMap(33);

        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(malformed);
      } finally {
        configOptions.rewriteCLIConfig = savedRewriteCli;
        process.argv.splice(0, process.argv.length, ...savedArgv);
      }
    });

    it('should not overwrite malformed JSON when opening Admin settings (GET) with --config-rewrite-cli=true', async () => {
      const malformed = '{"Map": {';
      fs.writeFileSync(configPath, malformed);
      const configOptions = ConfigClassBuilder.attachPrivateInterface(Config).__options as ConfigClassOptions<ServerConfig>;
      const savedRewriteCli = configOptions.rewriteCLIConfig;
      const savedArgv = [...process.argv];
      configOptions.rewriteCLIConfig = true;
      process.argv.push('--Server-port=4321');
      try {
        const headers: Record<string, string> = {};
        let rendered: unknown = null;
        const res: any = {
          setHeader: (k: string, v: string) => {headers[k] = v;},
          json: (body: unknown) => {rendered = body;},
        };
        await RenderingMWs.renderConfig({} as Request, res);

        expect(rendered).to.not.be.null;
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(malformed);
      } finally {
        configOptions.rewriteCLIConfig = savedRewriteCli;
        process.argv.splice(0, process.argv.length, ...savedArgv);
      }
    });

    it('should not overwrite partially loaded config.json via password migration when opening Admin settings (GET)', async () => {
      const broken = JSON.stringify({
        Users: {enforcedUsers: [{name: 'PlainAdmin', password: 'plaintext-password', role: UserRoles.Admin}]},
        Server: {port: 65536},
        Jobs: {maxSavedProgress: 77},
      });
      fs.writeFileSync(configPath, broken);

      const headers: Record<string, string> = {};
      let rendered: {result?: {Users?: {enforcedUsers?: {name: string; password: string; encrypted: boolean}[]}}} | null = null;
      const res: any = {
        setHeader: (k: string, v: string) => {headers[k] = v;},
        json: (body: any) => {rendered = body;},
      };
      await RenderingMWs.renderConfig({} as Request, res);

      expect(rendered).to.not.be.null;
      expect(rendered!.result?.Users?.enforcedUsers?.[0]?.password).to.equal('');
      expect(rendered!.result?.Users?.enforcedUsers?.[0]?.encrypted).to.equal(true);
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(broken);
    });

    it('should report a dedicated message for a non-object JSON root and sanitized messages for enum/integer errors', async () => {
      for (const root of ['[]', 'null']) {
        fs.writeFileSync(configPath, root);
        const err = await saveMap(33);
        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.message).to.contain('configuration root must be a JSON object');
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(root);
      }

      const badEnum = JSON.stringify({Map: {mapProvider: 'invalid-provider'}, Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, badEnum);
      const enumErr = await saveMap(33);
      expect(enumErr).to.be.instanceOf(ErrorDTO);
      expect(enumErr!.message).to.contain('Map.mapProvider should be an Enum');
      expect(enumErr!.message).to.not.contain('invalid-provider');
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(badEnum);

      const badInt = JSON.stringify({Map: {maxPreviewMarkers: 'not-a-number'}, Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, badInt);
      const intErr = await saveMap(33);
      expect(intErr).to.be.instanceOf(ErrorDTO);
      expect(intErr!.message).to.contain('should be an unsigned integer');
      expect(intErr!.message).to.not.contain('not-a-number');
      expect(fs.readFileSync(configPath, 'utf8')).to.equal(badInt);
    });

    it('should read config.json only once across an entire settings save so a transient second read cannot lose settings', async () => {
      const valid = JSON.stringify({Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, valid);
      const origReadFile = fs.promises.readFile;
      let reads = 0;
      (fs.promises as any).readFile = async (...args: Parameters<typeof origReadFile>) => {
        if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(configPath)) {
          reads++;
          if (reads > 1) {
            const err = Object.assign(new Error('transient read error'), {code: 'EIO'});
            throw err;
          }
        }
        return origReadFile.apply(fs.promises, args);
      };
      try {
        const err = await saveMap(44);
        expect(err).to.be.undefined;
        expect(reads).to.equal(1);
        const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(persisted.Map.maxPreviewMarkers).to.equal(44);
        expect(persisted.Jobs.maxSavedProgress).to.equal(77);
      } finally {
        fs.promises.readFile = origReadFile;
      }
    });

    it('should sanitize filesystem errors without exposing configPath', async () => {
      fs.rmSync(configPath, {force: true});
      fs.mkdirSync(configPath);
      try {
        const err = await saveMap(33);

        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(err!.message).to.contain('file could not be read').and.to.contain('by hand');
        expect(err!.message).to.not.contain(path.dirname(configPath));
      } finally {
        fs.rmSync(configPath, {recursive: true, force: true});
      }
    });

    it('should save settings on a first start without an existing config.json and preserve array defaults', async () => {
      fs.rmSync(configPath, {force: true});

      const err = await saveMap(33);

      expect(err).to.be.undefined;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Map.maxPreviewMarkers).to.equal(33);
      expect(persisted.Users.enforcedUsers).to.deep.equal([]);
      expect(persisted.AlbumCover.Sorting).to.be.an('array').and.not.be.empty;
      expect(Config.Map.maxPreviewMarkers).to.equal(33);
    });

    it('should allow explicit saves when --config-save-if-not-exist=false and no config.json exists', async () => {
      fs.rmSync(configPath, {force: true});
      const configOptions = ConfigClassBuilder.attachPrivateInterface(Config).__options as ConfigClassOptions<ServerConfig>;
      const savedSaveIfNotExist = configOptions.saveIfNotExist;
      configOptions.saveIfNotExist = false;
      try {
        const err = await saveMap(33);

        expect(err).to.be.undefined;
        expect(JSON.parse(fs.readFileSync(configPath, 'utf8')).Map.maxPreviewMarkers).to.equal(33);
        expect(Config.Map.maxPreviewMarkers).to.equal(33);
      } finally {
        configOptions.saveIfNotExist = savedSaveIfNotExist;
      }
    });

    it('should save settings normally and preserve unrelated sections in a valid config.json', async () => {
      const valid = JSON.stringify({Jobs: {maxSavedProgress: 77}});
      fs.writeFileSync(configPath, valid);

      const err = await saveMap(44);

      expect(err).to.be.undefined;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Map.maxPreviewMarkers).to.equal(44);
      expect(persisted.Jobs.maxSavedProgress).to.equal(77);
      expect(Config.Map.maxPreviewMarkers).to.equal(44);
    });

    it('should report CLI/ENV advice instead of file advice when a CLI flag is invalid', async () => {
      fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));
      const savedArgv = [...process.argv];
      process.argv.push('--Server-port=70000');
      try {
        const err = await saveMap(33);

        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(err!.message).to.contain('command-line or environment configuration');
        expect(err!.message).to.not.contain('Fix the file by hand');
      } finally {
        process.argv.splice(0, process.argv.length, ...savedArgv);
      }
    });

    it('should preserve typed extension config and strip secret fields when saving Extensions settings', async () => {
      @SubConfigClass({softReadonly: true})
      class TypedExtConfig {
        @ConfigProperty({type: String, tags: {secret: true}})
        apiToken = 'initial-secret';

        @ConfigProperty({type: String})
        label = 'initial-label';
      }

      const extDir = path.join(TestHelper.TMP_DIR, 'ext-settings-save-test');
      const extFolder = path.join(extDir, 'typed-ext');
      const prevExtFolder = ProjectPath.ExtensionFolder;
      fs.mkdirSync(extFolder, {recursive: true});
      fs.writeFileSync(path.join(extFolder, 'server.js'), 'exports.init = () => {};\n');
      (global as Record<string, unknown>)['__testTypedExtConfig'] = TypedExtConfig;
      fs.writeFileSync(
        path.join(extFolder, 'config.js'),
        'exports.initConfig = (ext) => { ext.setConfigTemplate(global.__testTypedExtConfig); };\n'
      );
      ProjectPath.ExtensionFolder = extDir;
      try {
        fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(Config);

        const extJson = ConfigClassBuilder.attachPrivateInterface(Config.Extensions).toJSON({skipTags: {secret: true}}) as Record<string, any>;
        extJson['extensions']['typed-ext'].configs = {label: 'updated-label', apiToken: 'should-be-stripped'};
        const req: any = {
          session: {context: {user: {role: UserRoles.Admin}}},
          sessionOptions: {},
          query: {},
          params: {},
          body: {settingsPath: 'Extensions', settings: extJson},
        };
        const err = await new Promise<ErrorDTO | undefined>((resolve) => {
          SettingsMWs.updateSettings(req, null!, resolve as any).catch(resolve);
        });

        expect(err).to.be.undefined;
        const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(persisted.Jobs.maxSavedProgress).to.equal(77);
        expect(persisted.Extensions.extensions['typed-ext'].configs.label).to.equal('updated-label');
        // Secret field in incoming payload is stripped by transformer, preserving the saved secret
        expect(persisted.Extensions.extensions['typed-ext'].configs.apiToken).to.equal('initial-secret');
      } finally {
        delete (global as Record<string, unknown>)['__testTypedExtConfig'];
        ExtensionConfigTemplateLoader.Instance.forgetExtension('typed-ext');
        ProjectPath.ExtensionFolder = prevExtFolder;
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(Config);
        fs.rmSync(extDir, {recursive: true, force: true});
      }
    });

    it('should not leak secret or raw config values via error causes, server logs, or rendered error responses', async () => {
      const cases = [
        {
          name: 'malformed JSON with secret',
          content: '{"Server": {"sessionSecret": ["super-secret-token-123"]}, "Map": {',
          secret: 'super-secret-token-123',
          expectedLogFragment: 'invalid JSON syntax',
        },
        {
          name: 'out-of-range numeric value',
          content: JSON.stringify({Server: {port: 987654}, Jobs: {maxSavedProgress: 77}}),
          secret: '987654',
          expectedLogFragment: 'Value should be less than 65535',
        },
        {
          name: 'invalid enum value',
          content: JSON.stringify({Map: {mapProvider: 'secret-enum-val'}, Jobs: {maxSavedProgress: 77}}),
          secret: 'secret-enum-val',
          expectedLogFragment: 'Map.mapProvider should be an Enum',
        },
      ];

      for (const tc of cases) {
        fs.writeFileSync(configPath, tc.content);
        const logged: string[] = [];
        const origConsoleError = console.error;
        console.error = (...args: unknown[]) => {
          logged.push(util.format(...args));
        };
        try {
          const err = await saveMap(33);
          expect(err, tc.name).to.be.instanceOf(ErrorDTO);
          expect((err!.details as Error)?.cause, `${tc.name}: no raw cause`).to.be.undefined;
          expect(util.inspect(err), `${tc.name}: util.inspect`).to.not.contain(tc.secret);
          expect(err!.message, `${tc.name}: message`).to.not.contain(tc.secret);
          expect(err!.detailsStr, `${tc.name}: detailsStr`).to.not.contain(tc.secret);

          // Simulate the real Express error handler for a Developer user (keeps detailsStr and logs err)
          let rendered: unknown = null;
          const req: any = {
            method: 'PUT',
            originalUrl: '/pgapi/settings',
            session: {context: {user: {role: UserRoles.Developer}}},
          };
          const res: any = {
            headersSent: false,
            statusCode: 200,
            status(code: number) {
              this.statusCode = code;
              return this;
            },
            json(body: unknown) {
              rendered = body;
              return this;
            },
          };
          RenderingMWs.renderError(err as unknown as Error, req, res, () => undefined);

          const renderedText = JSON.stringify(rendered);
          const allLogs = logged.join('\n');
          expect(renderedText, `${tc.name}: HTTP response`).to.not.contain(tc.secret);
          expect(renderedText, `${tc.name}: HTTP response path`).to.not.contain(path.dirname(configPath));
          expect(allLogs, `${tc.name}: server logs`).to.not.contain(tc.secret);
          expect(allLogs, `${tc.name}: expected log context`).to.contain(tc.expectedLogFragment);
        } finally {
          console.error = origConsoleError;
        }
      }
    });

    it('should serialize concurrent settings saves so neither overwrites the other and recover after a failure', async () => {
      fs.writeFileSync(configPath, JSON.stringify({Map: {maxPreviewMarkers: 50}, Jobs: {maxSavedProgress: 20}}));

      const [mapErr, jobsErr] = await Promise.all([saveMap(44), saveJobs(88)]);

      expect(mapErr).to.be.undefined;
      expect(jobsErr).to.be.undefined;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Map.maxPreviewMarkers).to.equal(44);
      expect(persisted.Jobs.maxSavedProgress).to.equal(88);
      expect(Config.Map.maxPreviewMarkers).to.equal(44);
      expect(Config.Jobs.maxSavedProgress).to.equal(88);

      // A failing save must release the lock so subsequent queued saves still succeed
      const media = ConfigClassBuilder.attachPrivateInterface(Config.Media).toJSON({skipTags: {secret: true}});
      const badReq = {
        session: {context: {user: {role: UserRoles.Admin}}},
        body: {settingsPath: 'Media', settings: {...media, folder: path.join(TestHelper.TMP_DIR, 'missing-media-folder')}},
      } as Request;
      const failingSave = new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(badReq, null!, resolve as any).catch(resolve);
      });
      const [badErr, followUpErr] = await Promise.all([failingSave, saveMap(55)]);

      expect(badErr).to.be.instanceOf(ErrorDTO).and.have.property('code', ErrorCodes.SETTINGS_ERROR);
      expect(followUpErr).to.be.undefined;
      const afterRecovery = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(afterRecovery.Map.maxPreviewMarkers).to.equal(55);
      expect(afterRecovery.Jobs.maxSavedProgress).to.equal(88);
    });

    it('should treat an empty or whitespace-only config.json as a fresh start and preserve array defaults', async () => {
      for (const empty of ['', '   \n\t  ']) {
        fs.writeFileSync(configPath, empty);

        const err = await saveMap(33);

        expect(err).to.be.undefined;
        const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(persisted.Map.maxPreviewMarkers).to.equal(33);
        expect(persisted.Users.enforcedUsers).to.deep.equal([]);
        expect(persisted.AlbumCover.Sorting).to.be.an('array').and.not.be.empty;
      }
    });

    it('should preserve hyphenated setting paths in sanitized error messages', async () => {
      const extDir = path.join(TestHelper.TMP_DIR, 'ext-hyphen-error-test');
      const extFolder = path.join(extDir, 'typed-ext');
      const prevExtFolder = ProjectPath.ExtensionFolder;
      fs.mkdirSync(extFolder, {recursive: true});
      fs.writeFileSync(path.join(extFolder, 'server.js'), 'exports.init = () => {};\n');
      ProjectPath.ExtensionFolder = extDir;
      try {
        const broken = JSON.stringify({
          Extensions: {extensions: {'typed-ext': {enabled: 'not-a-boolean'}}},
          Jobs: {maxSavedProgress: 77},
        });
        fs.writeFileSync(configPath, broken);

        const err = await saveMap(33);

        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(err!.message).to.contain('Extensions.extensions.typed-ext.enabled should be a boolean');
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(broken);
      } finally {
        ExtensionConfigTemplateLoader.Instance.forgetExtension('typed-ext');
        ProjectPath.ExtensionFolder = prevExtFolder;
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(Config);
        fs.rmSync(extDir, {recursive: true, force: true});
      }
    });

    it('should report errors in the file __defaults block as config file errors rather than CLI/ENV errors', async () => {
      const cases = [
        {
          content: JSON.stringify({__defaults: 'bad', Jobs: {maxSavedProgress: 77}}),
          expectedReason: '__defaults must be a JSON object',
        },
        {
          content: JSON.stringify({__defaults: [], Jobs: {maxSavedProgress: 77}}),
          expectedReason: '__defaults must be a JSON object',
        },
        {
          content: JSON.stringify({__defaults: null, Jobs: {maxSavedProgress: 77}}),
          expectedReason: '__defaults must be a JSON object',
        },
        {
          content: JSON.stringify({__defaults: {Server: {port: 65536}}, Jobs: {maxSavedProgress: 77}}),
          expectedReason: 'out of the allowed range',
        },
        {
          content: JSON.stringify({__defaults: {Server: {Log: null}}, Jobs: {maxSavedProgress: 77}}),
          expectedReason: 'invalid configuration value',
        },
      ];

      for (const tc of cases) {
        fs.writeFileSync(configPath, tc.content);

        const err = await saveMap(33);

        expect(err, tc.content).to.be.instanceOf(ErrorDTO);
        expect(err!.code, tc.content).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(err!.message, tc.content).to.contain(tc.expectedReason).and.to.contain('Fix the file by hand');
        expect(err!.message, tc.content).to.not.contain('command-line or environment configuration');
        expect(fs.readFileSync(configPath, 'utf8')).to.equal(tc.content);
      }
    });

    it('should satisfy the typeconfig internal contract required for single-read strict loading', () => {
      const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass()) as unknown as Record<string, unknown>;
      for (const method of [
        '__loadDefaultsFromFileContent',
        '__loadCLIENVDefaults',
        '__loadConfigFromFileContent',
        '__processRewritableInputs',
        '__processOptions',
        '__getENVAliases',
      ]) {
        expect(pc[method], `PrivateConfigClass.${method}`).to.be.a('function');
      }
      const rootConfig = pc['__rootConfig'] as Record<string, unknown> | undefined;
      expect(rootConfig?.['__inheritDefaultsFromParent'], '__rootConfig.__inheritDefaultsFromParent').to.be.a('function');
      expect(ConfigLoader.getCLIArgsAsObject, 'ConfigLoader.getCLIArgsAsObject').to.be.a('function');
      expect(ConfigLoader.getENVArgsAsObject, 'ConfigLoader.getENVArgsAsObject').to.be.a('function');
    });

    it('should never expose canary secret values across every typeconfig validation error class', async () => {
      enum CanaryEnum { Alpha = 1, Beta = 2 }

      @SubConfigClass({softReadonly: true})
      class AllTypesExtConfig {
        @ConfigProperty({type: 'boolean'})
        flag = true;

        @ConfigProperty({type: 'array', arrayType: String})
        items: string[] = [];

        @ConfigProperty({type: 'integer'})
        intVal = 1;

        @ConfigProperty({type: 'unsignedInt', min: 10, max: 20})
        rangedVal = 15;

        @ConfigProperty({type: 'ratio'})
        ratioVal = 0.5;

        @ConfigProperty({type: 'positiveFloat'})
        posFloat = 1.5;

        @ConfigProperty({type: CanaryEnum})
        mode: CanaryEnum = CanaryEnum.Alpha;

        @ConfigProperty({type: Date})
        when: Date = new Date('2026-01-01T00:00:00Z');
      }

      const extDir = path.join(TestHelper.TMP_DIR, 'ext-canary-types-test');
      const extFolder = path.join(extDir, 'canary-ext');
      const prevExtFolder = ProjectPath.ExtensionFolder;
      fs.mkdirSync(extFolder, {recursive: true});
      fs.writeFileSync(path.join(extFolder, 'server.js'), 'exports.init = () => {};\n');
      (global as Record<string, unknown>)['__testCanaryExtConfig'] = AllTypesExtConfig;
      fs.writeFileSync(
        path.join(extFolder, 'config.js'),
        'exports.initConfig = (ext) => { ext.setConfigTemplate(global.__testCanaryExtConfig); };\n'
      );
      ProjectPath.ExtensionFolder = extDir;
      try {
        const CANARY = 'CANARY_SECRET_9f8e7d';
        const extPayload = (configs: Record<string, unknown>) =>
          JSON.stringify({Extensions: {extensions: {'canary-ext': {configs}}}, Jobs: {maxSavedProgress: 77}});

        const cases: {name: string; content: string; secret: string}[] = [
          {name: 'boolean', content: extPayload({flag: CANARY}), secret: CANARY},
          {name: 'array', content: extPayload({items: CANARY}), secret: CANARY},
          {name: 'integer', content: extPayload({intVal: CANARY}), secret: CANARY},
          {name: 'range max', content: extPayload({rangedVal: 987654}), secret: '987654'},
          {name: 'range min', content: extPayload({rangedVal: -424242}), secret: '-424242'},
          {name: 'ratio', content: extPayload({ratioVal: 7.77777}), secret: '7.77777'},
          {name: 'positiveFloat', content: extPayload({posFloat: -3.33333}), secret: '-3.33333'},
          {name: 'enum', content: extPayload({mode: CANARY}), secret: CANARY},
          {name: 'Date', content: extPayload({when: CANARY}), secret: CANARY},
          {name: 'Server.sessionSecret array', content: JSON.stringify({Server: {sessionSecret: CANARY}}), secret: CANARY},
          {
            name: 'ConstraintError',
            content: JSON.stringify({
              Server: {sessionSecret: [CANARY]},
              AlbumCover: {Sorting: [{method: SortByTypes.Random, ascending: true}, {method: SortByTypes.Name, ascending: true}]},
            }),
            secret: CANARY,
          },
          {name: 'non-object __defaults', content: JSON.stringify({__defaults: CANARY}), secret: CANARY},
          {name: 'malformed JSON', content: `{"Server":{"sessionSecret":["${CANARY}"]},"Map":{`, secret: CANARY},
        ];

        for (const tc of cases) {
          fs.writeFileSync(configPath, tc.content);
          const logged: string[] = [];
          const origConsoleError = console.error;
          console.error = (...args: unknown[]) => {
            logged.push(util.format(...args));
          };
          try {
            const err = await saveMap(33);
            expect(err, tc.name).to.be.instanceOf(ErrorDTO);
            expect(err!.code, tc.name).to.equal(ErrorCodes.SETTINGS_ERROR);
            expect((err!.details as Error)?.cause, `${tc.name}: no cause`).to.be.undefined;
            expect(util.inspect(err), `${tc.name}: util.inspect`).to.not.contain(tc.secret);

            let rendered: unknown = null;
            const req: any = {
              method: 'PUT',
              originalUrl: '/pgapi/settings',
              session: {context: {user: {role: UserRoles.Developer}}},
            };
            const res: any = {
              headersSent: false,
              statusCode: 200,
              status(code: number) {
                this.statusCode = code;
                return this;
              },
              json(body: unknown) {
                rendered = body;
                return this;
              },
            };
            RenderingMWs.renderError(err as unknown as Error, req, res, () => undefined);

            const renderedText = JSON.stringify(rendered);
            const allLogs = logged.join('\n');
            expect(renderedText, `${tc.name}: Developer HTTP JSON`).to.not.contain(tc.secret);
            expect(renderedText, `${tc.name}: Developer HTTP path`).to.not.contain(path.dirname(configPath));
            expect(allLogs, `${tc.name}: server logs`).to.not.contain(tc.secret);
            expect(fs.readFileSync(configPath, 'utf8'), `${tc.name}: file untouched`).to.equal(tc.content);
          } finally {
            console.error = origConsoleError;
          }
        }
      } finally {
        delete (global as Record<string, unknown>)['__testCanaryExtConfig'];
        ExtensionConfigTemplateLoader.Instance.forgetExtension('canary-ext');
        ProjectPath.ExtensionFolder = prevExtFolder;
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(Config);
        fs.rmSync(extDir, {recursive: true, force: true});
      }
    });

    it('should allow an Admin to save Users settings when a protected Developer has a plaintext password in config.json', async () => {
      const initial = JSON.stringify({
        Users: {
          authenticationRequired: true,
          enforcedUsers: [{name: 'RootDev', password: 'dev-plaintext-password', role: UserRoles.Developer}],
        },
        Jobs: {maxSavedProgress: 77},
      });
      fs.writeFileSync(configPath, initial);

      const makeUsersReq = (enforcedUsers: unknown[], authenticationRequired = false): any => ({
        session: {context: {user: {role: UserRoles.Admin}}},
        sessionOptions: {},
        query: {},
        params: {},
        body: {
          settingsPath: 'Users',
          settings: {
            ...ConfigClassBuilder.attachPrivateInterface(new ServerUserConfig()).toJSON(),
            authenticationRequired,
            enforcedUsers,
          },
        },
      });

      // Unchanged protected Developer must not trip a false bcrypt random-salt mismatch
      const okErr = await new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(
          makeUsersReq([{name: 'RootDev', password: '', encrypted: true, role: UserRoles.Developer}], false),
          null!,
          resolve as any
        ).catch(resolve);
      });

      expect(okErr).to.be.undefined;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Users.authenticationRequired).to.equal(false);
      expect(persisted.Jobs.maxSavedProgress).to.equal(77);
      expect(persisted.Users.enforcedUsers[0].password).to.equal('');
      expect(persisted.Users.enforcedUsers[0].encrypted).to.equal(true);
      expect(PasswordHelper.comparePassword('dev-plaintext-password', persisted.Users.enforcedUsers[0].encryptedPassword)).to.equal(true);

      // Attempting to change the protected Developer's password must still be rejected
      const tamperErr = await new Promise<ErrorDTO | undefined>((resolve) => {
        SettingsMWs.updateSettings(
          makeUsersReq([{name: 'RootDev', password: 'hijacked-password', encrypted: false, role: UserRoles.Developer}], false),
          null!,
          resolve as any
        ).catch(resolve);
      });
      expect(tamperErr).to.be.instanceOf(ErrorDTO);
      expect(tamperErr!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
      expect(tamperErr!.message).to.contain('Cannot change enforced users above your own role');
    });

    it('should migrate plaintext enforced-user passwords on disk when opening Admin settings (GET) with a valid config.json', async () => {
      const validWithPlaintext = JSON.stringify({
        Users: {enforcedUsers: [{name: 'PlainAdmin', password: 'plaintext-password', role: UserRoles.Admin}]},
        Jobs: {maxSavedProgress: 77},
      });
      fs.writeFileSync(configPath, validWithPlaintext);

      const headers: Record<string, string> = {};
      let rendered: unknown = null;
      const res: any = {
        setHeader: (k: string, v: string) => {headers[k] = v;},
        json: (body: unknown) => {rendered = body;},
      };
      await RenderingMWs.renderConfig({} as Request, res);

      expect(rendered).to.not.be.null;
      const persisted = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      expect(persisted.Jobs.maxSavedProgress).to.equal(77);
      expect(persisted.Users.enforcedUsers[0].password).to.equal('');
      expect(persisted.Users.enforcedUsers[0].encrypted).to.equal(true);
      expect(PasswordHelper.comparePassword('plaintext-password', persisted.Users.enforcedUsers[0].encryptedPassword)).to.equal(true);
    });

    it('should release the config lock before runDiagnostics() so slow diagnostics do not block GET /settings', async () => {
      fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));
      const origRunDiagnostics = ConfigDiagnostics.runDiagnostics;
      let diagnosticsEntered!: () => void;
      const diagnosticsStarted = new Promise<void>(resolve => {diagnosticsEntered = resolve;});
      let releaseDiagnostics!: () => void;
      const diagnosticsGate = new Promise<void>(resolve => {releaseDiagnostics = resolve;});

      (ConfigDiagnostics as any).runDiagnostics = async () => {
        diagnosticsEntered();
        await diagnosticsGate;
      };
      try {
        const savePromise = saveMap(44);
        await diagnosticsStarted;

        let rendered: unknown = null;
        const res: any = {
          setHeader: () => undefined,
          json: (body: unknown) => {rendered = body;},
        };
        // Must complete without waiting for diagnosticsGate to resolve
        await RenderingMWs.renderConfig({} as Request, res);
        expect(rendered).to.not.be.null;

        releaseDiagnostics();
        const err = await savePromise;
        expect(err).to.be.undefined;
      } finally {
        releaseDiagnostics?.();
        ConfigDiagnostics.runDiagnostics = origRunDiagnostics;
      }
    });

    it('should not mutate live Config when persisting config.json fails', async () => {
      fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));
      const origWriteFile = fs.promises.writeFile;
      (fs.promises as any).writeFile = async (...args: Parameters<typeof origWriteFile>) => {
        if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(configPath)) {
          throw Object.assign(new Error('read-only filesystem'), {code: 'EROFS'});
        }
        return origWriteFile.apply(fs.promises, args);
      };
      try {
        const err = await saveMap(44);
        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.code).to.equal(ErrorCodes.SETTINGS_ERROR);
        expect(Config.Map.maxPreviewMarkers).to.equal(originalMaxPreviewMarkers);
      } finally {
        fs.promises.writeFile = origWriteFile;
      }
    });

    it('should allowlist server logs for unrecognized errors and keep extension keys with spaces, @ or +', async () => {
      // Unrecognized error containing a secret must never echo its raw message into server logs
      fs.writeFileSync(configPath, JSON.stringify({Jobs: {maxSavedProgress: 77}}));
      const origReadFile = fs.promises.readFile;
      const logged: string[] = [];
      const origConsoleError = console.error;
      console.error = (...args: unknown[]) => {
        logged.push(util.format(...args));
      };
      (fs.promises as any).readFile = async (...args: Parameters<typeof origReadFile>) => {
        if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(configPath)) {
          throw new Error('unexpected parser detail with raw-secret-value-999');
        }
        return origReadFile.apply(fs.promises, args);
      };
      try {
        const err = await saveMap(33);
        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.message).to.contain('invalid configuration value');
        expect(err!.message).to.not.contain('raw-secret-value-999');
        expect(logged.join('\n')).to.not.contain('raw-secret-value-999');
        expect(logged.join('\n')).to.contain('Error: invalid configuration value');
      } finally {
        fs.promises.readFile = origReadFile;
        console.error = origConsoleError;
      }

      // Keys with spaces, @, and + retain their full property path
      const origLoadTemplates = ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates;
      ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates = (config: any) => {
        origLoadTemplates.call(ExtensionConfigTemplateLoader.Instance, config);
        if (!config.Extensions.extensions['my ext+1@v2']) {
          config.Extensions.extensions.addProperty('my ext+1@v2', {type: ServerExtensionsEntryConfig}, new ServerExtensionsEntryConfig('my ext+1@v2'));
        }
      };
      try {
        const broken = JSON.stringify({
          Extensions: {extensions: {'my ext+1@v2': {enabled: 'not-a-boolean'}}},
          Jobs: {maxSavedProgress: 77},
        });
        fs.writeFileSync(configPath, broken);

        const err = await saveMap(33);
        expect(err).to.be.instanceOf(ErrorDTO);
        expect(err!.message).to.contain('Extensions.extensions.my ext+1@v2.enabled should be a boolean');
      } finally {
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates = origLoadTemplates;
      }
    });
  });
});
