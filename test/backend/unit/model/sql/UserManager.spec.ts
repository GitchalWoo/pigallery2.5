import * as chai from 'chai';
import {expect} from 'chai';
import {mock} from 'node:test';
import * as bcrypt from 'bcrypt';
import {PasswordHelper} from '../../../../../src/backend/model/PasswordHelper';
import {UserDTO, UserRoles} from '../../../../../src/common/entities/UserDTO';
import {DirectorySearch, ORSearchQuery, SearchQueryTypes, TextSearch} from '../../../../../src/common/entities/SearchQueryDTO';
import {DBTestHelper} from '../../../DBTestHelper';
import {ObjectManagers} from '../../../../../src/backend/model/ObjectManagers';
import {Utils} from '../../../../../src/common/Utils';
import {UserManager} from '../../../../../src/backend/model/database/UserManager';
import chaiAsPromised from 'chai-as-promised';

chai.use(chaiAsPromised);

declare let describe: any;
declare const it: any;
declare const beforeEach: any;
declare const afterEach: any;
const tmpDescribe = describe;
describe = DBTestHelper.describe(); // fake it so the IDE plays nicely (recognize the test)

describe('UserManager', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;
  describe('buildContext', () => {

    const testUser: UserDTO = {
      id: 1,
      name: 'test',
      password: 'testp',
      role: UserRoles.User
    };
    // Reset ObjectManagers before each test
    beforeEach(async () => {
      await sqlHelper.initDB();
      const um = ObjectManagers.getInstance().UserManager;
      // only the test user, without the default admin
      for (const user of await um.find({})) {
        await um.deleteUser(user.id);
      }
      testUser.id = (await um.createUser(Utils.clone(testUser))).id;
    });

    afterEach(sqlHelper.clearDB);

    it('checks the current target role in every management write', async () => {
      const manager = new UserManager();
      await manager.changeRole(testUser.id, UserRoles.Developer);
      await expect(manager.changeRole(testUser.id, UserRoles.User, UserRoles.Admin)).to.be.rejectedWith(Error);
      await expect(manager.updateSettings(testUser.id, {newPassword: 'changed'}, UserRoles.Admin)).to.be.rejectedWith(Error);
      await expect(manager.deleteUser(testUser.id, UserRoles.Admin)).to.be.rejectedWith(Error);
      const user = await manager.findOne({name: testUser.name, password: testUser.password});
      expect(user!.role).to.equal(UserRoles.Developer);
    });

    describe('findOne', () => {
      it('should return when passwords and name is also set', async () => {
        // Create a basic user with no queries
        const um = new UserManager();

        const u = await um.findOne({name: 'test',password: 'testp'});
        expect(u).to.not.be.null;
        expect(u!.name).to.eql('test');
      });
      it('should return when passwords is not set', async () => {
        // Create a basic user with no queries
        const um = new UserManager();

        const u = await um.findOne({name: 'test'});
        expect(u).to.not.be.null;
        expect(u!.name).to.eql('test');
      });

      it('should return null when passwords is  empty string', async () => {
        // Create a basic user with no queries
        const um = new UserManager();

        await expect(um.findOne({name: 'test', password: ''})).to.be.rejectedWith(Error);
      });

      it('should check a password for an unknown user too, so the response time does not tell which users exist', async () => {
        const um = new UserManager();
        const compare = mock.method(PasswordHelper, 'comparePasswordAsync');
        try {
          for (const name of ['test', 'unknown', 'Árvíztűrő']) {
            compare.mock.resetCalls();
            await expect(um.findOne({name, password: 'bad'})).to.be.rejectedWith('No entry found');
            expect(compare.mock.callCount(), name).to.equal(1);
            // the cost of the check depends on the rounds of the hash
            expect(bcrypt.getRounds(compare.mock.calls[0].arguments[1]!), name)
              .to.equal(bcrypt.getRounds(await PasswordHelper.cryptPasswordAsync('any')));
          }
        } finally {
          compare.mock.restore();
        }
      });

      it('should reject an unknown user even if the password check passes', async () => {
        const compare = mock.method(PasswordHelper, 'comparePasswordAsync', async () => true);
        try {
          await expect(new UserManager().findOne({name: 'unknown', password: 'any'})).to.be.rejectedWith('No entry found');
        } finally {
          compare.mock.restore();
        }
      });

    });

    // a lookup with a missing value must not match the first row (e.g.: the admin)
    describe('missing lookup values', () => {
      beforeEach(async () => {
        await ObjectManagers.getInstance().UserManager.createUser({
          name: 'Árvíztűrő',
          password: 'pass',
          role: UserRoles.Admin
        } as UserDTO);
      });

      it('should reject findOne without a value', async () => {
        const um = new UserManager();
        await expect(um.findOne({name: undefined})).to.be.rejectedWith(Error);
        await expect(um.findOne({id: undefined})).to.be.rejectedWith(Error);
        await expect(um.findOne({oidcSubject: undefined})).to.be.rejectedWith(Error);
        await expect(um.findOne({name: undefined, password: 'testp'})).to.be.rejectedWith(Error);
        await expect(um.findOne({})).to.be.rejectedWith(Error);
      });

      it('should reject find with an undefined value', async () => {
        const um = new UserManager();
        await expect(um.find({name: undefined})).to.be.rejectedWith(Error);
        expect((await um.find({})).length).to.eql(2);
      });

      it('should reject changing a user without an id', async () => {
        const um = new UserManager();
        await expect(um.deleteUser(undefined!)).to.be.rejectedWith(Error);
        await expect(um.deleteUser(NaN)).to.be.rejectedWith(Error);
        await expect(um.changeRole(undefined!, UserRoles.Guest)).to.be.rejectedWith(Error);
        await expect(um.unlinkOidc(undefined!, UserRoles.Developer)).to.be.rejectedWith(Error);
        await expect(um.updateSettings(undefined!, {newPassword: 'x'})).to.be.rejectedWith(Error);

        const users = (await um.find({})).sort((a, b) => a.id - b.id);
        expect(users.map(u => ({name: u.name, role: u.role, oidcSubject: u.oidcSubject}))).to.deep.equal([
          {name: 'test', role: UserRoles.User, oidcSubject: null},
          {name: 'Árvíztűrő', role: UserRoles.Admin, oidcSubject: null}
        ]);
        expect(await um.findOne({name: 'test', password: 'testp'})).to.not.be.null;
      });
    });

    describe('createUser', () => {
      const readUser = async (name: string) => Utils.clone(await new UserManager().findOne({name}));

      it('should add a new user instead of changing the one with the same id', async () => {
        const um = new UserManager();
        const before = (await readUser('test'))!;

        const created = await um.createUser({id: before.id, name: 'new user', password: 'new pass', role: UserRoles.Admin});

        expect(created.id).to.be.a('number').and.not.equal(before.id);
        expect((await readUser('new user'))!.id).to.equal(created.id);
        expect(await readUser('test')).to.deep.equal(before);
        expect((await um.find({})).length).to.equal(2);
      });

      it('should reject an already used name and keep the existing user', async () => {
        const um = new UserManager();
        const before = (await readUser('test'))!;

        await expect(um.createUser({name: 'test', password: 'new pass', role: UserRoles.Admin} as UserDTO)).to.be.rejectedWith(Error);
        await expect(um.createUser({id: before.id, name: 'test', password: 'new pass', role: UserRoles.Admin})).to.be.rejectedWith(Error);

        expect(await readUser('test')).to.deep.equal(before);
        expect((await um.find({})).length).to.equal(1);
      });

      it('should save all fields and return the created user', async () => {
        const um = new UserManager();
        const fields = {
          name: 'Árvíztűrő',
          role: UserRoles.User,
          oidcIssuer: 'https://idp',
          oidcSubject: '123',
          overrideAllowBlockList: true,
          allowQuery: {type: SearchQueryTypes.any_text, value: 'cat'} as TextSearch,
          blockDirectoryList: [{type: SearchQueryTypes.directory, value: 'private'} as DirectorySearch]
        };

        const created = await um.createUser({...Utils.clone(fields), password: 'pass'} as Partial<UserDTO> as UserDTO);

        expect(created).to.deep.include(fields);
        expect(created.id).to.be.a('number');
        const stored = await um.findOne({name: fields.name, password: 'pass'});
        expect(stored).to.deep.include({...fields, id: created.id, allowDirectoryList: null, blockQuery: null});
      });

      it('should refuse an allow or block query with an empty group', async () => {
        const um = new UserManager();
        const before = (await readUser('test'))!;
        // 'cat or ()' in the search field
        const query = {
          type: SearchQueryTypes.OR,
          list: [{type: SearchQueryTypes.any_text, value: 'cat'} as TextSearch, {type: SearchQueryTypes.any_text, value: ''} as TextSearch]
        } as ORSearchQuery;

        for (const key of ['allowQuery', 'blockQuery']) {
          await expect(um.createUser({name: 'new user', password: 'pass', role: UserRoles.User, [key]: query} as Partial<UserDTO> as UserDTO))
            .to.be.rejectedWith('empty group');
          await expect(um.updateSettings(before.id, {overrideAllowBlockList: true, [key]: query})).to.be.rejectedWith('empty group');
        }
        expect(await readUser('test')).to.deep.equal(before);
        expect((await um.find({})).length).to.equal(1);
      });
    });
  });
});

