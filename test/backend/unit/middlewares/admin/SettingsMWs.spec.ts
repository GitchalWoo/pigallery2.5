import {expect} from 'chai';
import * as path from 'node:path';
import {type Request} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../../../src/common/entities/Error';
import {ObjectManagers} from '../../../../../src/backend/model/ObjectManagers';
import {SettingsMWs} from '../../../../../src/backend/middlewares/admin/SettingsMWs';
import {ServerUserConfig} from '../../../../../src/common/config/private/PrivateConfig';
import {Config} from '../../../../../src/common/config/private/Config';
import {UserRoles} from '../../../../../src/common/entities/UserDTO';
import {ExtensionConfigWrapper} from '../../../../../src/backend/model/extension/ExtensionConfigWrapper';
import {ConfigClassBuilder} from 'typeconfig/node';
import {DBTestHelper} from '../../../DBTestHelper';
import {TestHelper} from '../../../../TestHelper';


declare let describe: any;
declare const it: any;
declare const before: any;
declare const beforeEach: any;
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
});
