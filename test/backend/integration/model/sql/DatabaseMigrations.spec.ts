import {expect} from 'chai';
import {DataSource} from 'typeorm';
import {DBTestHelper} from '../../../DBTestHelper';
import {SQLConnection} from '../../../../../src/backend/model/database/SQLConnection';
import {UserEntity} from '../../../../../src/backend/model/database/enitites/UserEntity';
import {SharingEntity} from '../../../../../src/backend/model/database/enitites/SharingEntity';
import {SavedSearchEntity} from '../../../../../src/backend/model/database/enitites/album/SavedSearchEntity';
import {PersonalAccessTokenEntity} from '../../../../../src/backend/model/database/enitites/PersonalAccessTokenEntity';
import {VersionEntity} from '../../../../../src/backend/model/database/enitites/VersionEntity';
import {PersonalAccessTokenPreset, PersonalAccessTokenScope} from '../../../../../src/common/entities/PersonalAccessTokenDTO';
import {PasswordHelper} from '../../../../../src/backend/model/PasswordHelper';
import {UserRoles} from '../../../../../src/common/entities/UserDTO';
import {DataStructureVersion} from '../../../../../src/common/DataStructureVersion';
import {IndexingManager} from '../../../../../src/backend/model/database/IndexingManager';
import {PhotoEntity} from '../../../../../src/backend/model/database/enitites/PhotoEntity';
import {VideoEntity} from '../../../../../src/backend/model/database/enitites/VideoEntity';
import {DirectoryDTOUtils, ParentDirectoryDTO} from '../../../../../src/common/entities/DirectoryDTO';
import {Utils} from '../../../../../src/common/Utils';
import {TestHelper} from '../../../../TestHelper';
import {
  DirectorySearch,
  SearchQueryTypes,
  TextSearch,
  TextSearchQueryMatchTypes
} from '../../../../../src/common/entities/SearchQueryDTO';

// to help WebStorm to handle the test cases
declare let describe: any;
declare const it: any;
const tmpDescribe = describe;
describe = DBTestHelper.describe();

/**
 * Upgrade of a populated version 44 database (the schema before #1205) to version 45.
 */
describe('DatabaseMigrations 44 -> 45', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;

  const isSQLite = (conn: DataSource) => conn.options.type === 'better-sqlite3';
  const q = (conn: DataSource, name: string) => conn.driver.escape(name);

  const allowQuery: TextSearch = {type: SearchQueryTypes.directory, value: '/allowed'};
  const shareQuery: TextSearch = {type: SearchQueryTypes.directory, value: '/shared'};
  const dirQuery: DirectorySearch = {type: SearchQueryTypes.directory, value: '/shared/*', matchType: TextSearchQueryMatchTypes.globMatch};

  /**
   * Turns the current schema back into version 44: no directory lists, no directory query, searchQuery NOT NULL.
   * An unknown column in each table checks that the migration does not drop or rebuild what it does not know.
   */
  const downgradeTo44 = async (conn: DataSource, addLegacyNote = true): Promise<void> => {
    const runner = conn.createQueryRunner();
    try {
      if (isSQLite(conn)) {
        await runner.query('PRAGMA foreign_keys = OFF');
      }
      for (const [table, column] of [['user_entity', 'allowDirectoryList'], ['user_entity', 'blockDirectoryList'], ['sharing_entity', 'directoryQuery'], ['sharing_entity', 'preventDownload']]) {
        await runner.query(`ALTER TABLE ${q(conn, table)} DROP COLUMN ${q(conn, column)}`);
      }
      if (isSQLite(conn)) {
        const table = await runner.getTable('sharing_entity');
        const column = table!.findColumnByName('searchQuery');
        const notNull = column!.clone();
        notNull.isNullable = false;
        await runner.changeColumn(table!, column!, notNull);
      } else {
        await runner.query(`ALTER TABLE ${q(conn, 'sharing_entity')} MODIFY ${q(conn, 'searchQuery')} TEXT NOT NULL`);
      }
      if (addLegacyNote) {
        for (const table of ['user_entity', 'sharing_entity']) {
          await runner.query(`ALTER TABLE ${q(conn, table)} ADD COLUMN ${q(conn, 'legacyNote')} TEXT NULL`);
          await runner.query(`UPDATE ${q(conn, table)} SET ${q(conn, 'legacyNote')} = 'must survive'`);
        }
      }
      await runner.query(`DROP TABLE IF EXISTS ${q(conn, 'personal_access_token_entity')}`);
      await runner.query(`UPDATE ${q(conn, 'version_entity')} SET ${q(conn, 'version')} = 44`);
      await downgradeMediaTo47(conn);
    } finally {
      if (isSQLite(conn)) {
        await runner.query('PRAGMA foreign_keys = ON');
      }
      await runner.release();
    }
  };

  const mediaNumberColumns = ['metadataCameraDataFstop', 'metadataCameraDataExposure', 'metadataCameraDataFocallength',
    'metadataPositionDataGPSDataLatitude', 'metadataPositionDataGPSDataLongitude'];

  /**
   * Turns the media table back into version 47: no fps column, and FLOAT GPS and camera numbers on MySQL/MariaDB.
   */
  const downgradeMediaTo47 = async (conn: DataSource): Promise<void> => {
    await conn.query(`ALTER TABLE ${q(conn, 'media_entity')} DROP COLUMN ${q(conn, 'metadataFps')}`);
    if (!isSQLite(conn)) {
      for (const column of mediaNumberColumns) {
        await conn.query(`ALTER TABLE ${q(conn, 'media_entity')} MODIFY ${q(conn, column)} float NULL`);
      }
    }
  };

  const normalizeTableName = (name: string): string => name.includes('.') ? name.split('.').pop()! : name;

  const snapshotSchema = async (conn: DataSource) => {
    const runner = conn.createQueryRunner();
    try {
      const entityTableNames = conn.entityMetadatas.map(m => m.tableName);
      const tables = await runner.getTables(entityTableNames);
      return tables
        .map(t => {
          const uniqueKeys = new Set<string>();
          const indexes = [
            ...t.indices.map(idx => ({
              columnNames: [...idx.columnNames],
              isUnique: !!idx.isUnique,
            })),
            ...t.uniques.map(u => ({
              columnNames: [...u.columnNames],
              isUnique: true,
            })),
          ].filter(idx => {
            const key = `${idx.isUnique ? 'U' : 'I'}:${idx.columnNames.join(',')}`;
            if (uniqueKeys.has(key)) {
              return false;
            }
            uniqueKeys.add(key);
            return true;
          }).sort((a, b) =>
            `${a.columnNames.join(',')}:${a.isUnique}`.localeCompare(`${b.columnNames.join(',')}:${b.isUnique}`)
          );

          const foreignKeys = t.foreignKeys
            .map(fk => ({
              columnNames: [...fk.columnNames],
              referencedTableName: normalizeTableName(fk.referencedTableName),
              referencedColumnNames: [...fk.referencedColumnNames],
              onDelete: (fk.onDelete ?? 'NO ACTION').toUpperCase(),
            }))
            .sort((a, b) =>
              `${a.columnNames.join(',')}->${a.referencedTableName}(${a.referencedColumnNames.join(',')})`
                .localeCompare(`${b.columnNames.join(',')}->${b.referencedTableName}(${b.referencedColumnNames.join(',')})`)
            );

          return {
            name: normalizeTableName(t.name),
            columns: t.columns
              .map(c => ({
                name: c.name,
                isNullable: c.isNullable,
                isPrimary: c.isPrimary,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
            indexes,
            foreignKeys,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } finally {
      await runner.release();
    }
  };

  const populate = async (conn: DataSource): Promise<{ user: UserEntity, sharings: SharingEntity[] }> => {
    const user = await conn.getRepository(UserEntity).save({
      name: 'existing user', password: PasswordHelper.cryptPassword('existing password'),
      role: UserRoles.User, overrideAllowBlockList: true, allowQuery
    } as unknown as UserEntity);
    const sharings: SharingEntity[] = [];
    for (const [key, password] of [['share-open', null], ['share-password', 'secret']]) {
      sharings.push(await conn.getRepository(SharingEntity).save({
        sharingKey: key, creator: user, searchQuery: shareQuery, password,
        expires: Date.now() + 100000, timeStamp: 1234
      } as unknown as SharingEntity));
    }
    return {user, sharings};
  };

  const reopen = async (): Promise<DataSource> => {
    await SQLConnection.close();
    return await SQLConnection.getConnection() as DataSource;
  };

  beforeEach(async () => {
    await sqlHelper.initDB();
  });

  afterEach(async () => {
    await sqlHelper.clearDB();
  });

  it('adds the download setting and personal access tokens table from populated schema 45 without changing existing shares', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user, sharings} = await populate(conn);
    await conn.query(`ALTER TABLE ${q(conn, 'sharing_entity')} DROP COLUMN ${q(conn, 'preventDownload')}`);
    await conn.query(`DROP TABLE IF EXISTS ${q(conn, 'personal_access_token_entity')}`);
    await conn.query(`UPDATE ${q(conn, 'version_entity')} SET ${q(conn, 'version')} = 45`);

    const migrated = await reopen();
    expect((await migrated.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);
    const rows = await migrated.getRepository(SharingEntity).find({relations: {creator: true}, order: {id: 'ASC'}});
    expect(rows.map(s => [s.id, s.sharingKey, s.password, s.expires, s.timeStamp, s.creator.id, s.preventDownload]))
      .to.deep.equal(sharings.map(s => [s.id, s.sharingKey, s.password, s.expires, s.timeStamp, user.id, false]));
  });

  it('migrates populated schema 46 to 47 preserving users, shares and albums', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user, sharings} = await populate(conn);
    const album = await conn.getRepository(SavedSearchEntity).save({
      name: 'Existing Album',
      searchQuery: allowQuery,
      locked: false,
    });
    await conn.query(`DROP TABLE IF EXISTS ${q(conn, 'personal_access_token_entity')}`);
    await conn.query(`UPDATE ${q(conn, 'version_entity')} SET ${q(conn, 'version')} = 46`);

    const migrated = await reopen();
    expect((await migrated.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);

    const migratedUsers = await migrated.getRepository(UserEntity).find();
    expect(migratedUsers.map(u => u.id)).to.include(user.id);
    expect(await migrated.getRepository(SharingEntity).count()).to.equal(sharings.length);
    const migratedAlbum = await migrated.getRepository(SavedSearchEntity).findOneBy({id: album.id});
    expect(migratedAlbum?.name).to.equal('Existing Album');

    const savedToken = await migrated.getRepository(PersonalAccessTokenEntity).save({
      user,
      userId: user.id,
      name: 'Post-migration token',
      preset: PersonalAccessTokenPreset.ReadOnly,
      scopes: [PersonalAccessTokenScope.GalleryRead, PersonalAccessTokenScope.GalleryPreview],
      tokenHash: 'a'.repeat(64),
      previousTokenHash: null,
      previousExpiresAt: null,
      createdAt: Date.now(),
      expiresAt: Date.now() + 3600_000,
      lastUsedAt: null,
      rotatedAt: null,
      revokedAt: null,
    });
    expect(savedToken.id).to.be.a('number');

    if (isSQLite(migrated)) {
      const fks = await migrated.query(`PRAGMA foreign_key_list(${q(migrated, 'personal_access_token_entity')})`) as {table: string; from: string; to: string; on_delete: string}[];
      expect(fks.some(fk => fk.table === 'user_entity' && fk.from === 'userId' && fk.to === 'id' && fk.on_delete === 'CASCADE')).to.equal(true);
    }

    // Deleting the owner cascades to its personal access tokens
    await migrated.getRepository(UserEntity).delete({id: user.id});
    expect(await migrated.getRepository(PersonalAccessTokenEntity).countBy({id: savedToken.id})).to.equal(0);
  });

  it('migrates populated schema 47 to 48: adds the fps column and stores the GPS and camera numbers as double', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user} = await populate(conn);
    const parent = TestHelper.getRandomizedDirectoryEntry();
    const photo = TestHelper.getPhotoEntry(parent);
    TestHelper.getVideoEntry(parent);
    DirectoryDTOUtils.removeReferences(parent);
    await new IndexingManager().saveToDB(Utils.clone(parent) as ParentDirectoryDTO);
    const before = await conn.getRepository(PhotoEntity).findOneByOrFail({name: photo.name});
    // MySQL/MariaDB FLOAT keeps the numbers of the media rows, rounded
    await downgradeMediaTo47(conn);
    await conn.query(`UPDATE ${q(conn, 'version_entity')} SET ${q(conn, 'version')} = 47`);

    const migrated = await reopen();
    expect((await migrated.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);
    expect((await migrated.getRepository(UserEntity).find()).map(u => u.id)).to.include(user.id);
    expect(await migrated.getRepository(SharingEntity).count()).to.equal(2);

    const saved = await migrated.getRepository(PhotoEntity).findOneByOrFail({name: photo.name});
    expect(saved.id).to.equal(before.id);
    const {GPSData} = before.metadata.positionData;
    expect(saved.metadata.positionData.GPSData.latitude).to.be.closeTo(GPSData.latitude, 0.001);
    expect(saved.metadata.positionData.GPSData.longitude).to.be.closeTo(GPSData.longitude, 0.001);
    expect(saved.metadata.cameraData.fStop).to.be.closeTo(before.metadata.cameraData.fStop, 0.001);
    expect(saved.metadata.cameraData.model).to.equal(before.metadata.cameraData.model);

    const runner = migrated.createQueryRunner();
    const table = await runner.getTable('media_entity');
    await runner.release();
    expect(table!.findColumnByName('metadataFps')!.isNullable).to.equal(true);
    if (!isSQLite(migrated)) {
      expect(mediaNumberColumns.map(c => table!.findColumnByName(c)!.type)).to.deep.equal(mediaNumberColumns.map(() => 'double'));
    }

    // the new columns take the full values
    const [video] = await migrated.getRepository(VideoEntity).find();
    await migrated.getRepository(VideoEntity).update({id: video.id}, {metadata: {fps: 30}} as never);
    expect((await migrated.getRepository(VideoEntity).findOneByOrFail({id: video.id})).metadata.fps).to.equal(30);
    await migrated.getRepository(PhotoEntity).update({id: saved.id},
      {metadata: {positionData: {GPSData: {latitude: 37.871093, longitude: -122.25678}}}} as never);
    expect((await migrated.getRepository(PhotoEntity).findOneByOrFail({id: saved.id})).metadata.positionData.GPSData)
      .to.deep.equal({latitude: 37.871093, longitude: -122.25678});

    if (isSQLite(migrated)) {
      expect(await migrated.query('PRAGMA integrity_check')).to.deep.equal([{integrity_check: 'ok'}]);
    }
  });

  it('keeps the users and the sharings and adds the directory access columns', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user, sharings} = await populate(conn);
    await downgradeTo44(conn);

    const migrated = await reopen();

    expect((await migrated.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);
    const users = await migrated.getRepository(UserEntity).find();
    expect(users.map(u => u.name)).to.include('existing user');
    const migratedUser = users.find(u => u.id === user.id);
    expect(migratedUser!.password).to.equal(user.password);
    expect(migratedUser!.allowQuery).to.deep.equal(allowQuery);
    expect(migratedUser!.allowDirectoryList).to.equal(null);
    expect(migratedUser!.blockDirectoryList).to.equal(null);

    const migratedSharings = await migrated.getRepository(SharingEntity).find({relations: {creator: true}, order: {id: 'ASC'}});
    expect(migratedSharings.map(s => [s.id, s.sharingKey, s.password, s.expires, s.timeStamp, s.creator.id]))
      .to.deep.equal(sharings.map(s => [s.id, s.sharingKey, s.password, s.expires, s.timeStamp, user.id]));
    for (const s of migratedSharings) {
      expect(s.searchQuery).to.deep.equal(shareQuery);
      expect(s.directoryQuery).to.equal(null);
    }

    // unknown columns are not touched
    for (const table of ['user_entity', 'sharing_entity']) {
      const rows = await migrated.query(`SELECT ${q(migrated, 'legacyNote')} AS note FROM ${q(migrated, table)}`);
      expect(rows.map((r: { note: string }) => r.note)).to.include('must survive');
    }

    if (isSQLite(migrated)) {
      expect(await migrated.query('PRAGMA integrity_check')).to.deep.equal([{integrity_check: 'ok'}]);
      expect(await migrated.query('PRAGMA foreign_key_check')).to.deep.equal([]);
      expect(await migrated.query('PRAGMA foreign_keys')).to.deep.equal([{foreign_keys: 1}]);
    }
  });

  it('allows directory sharings and directory lists after the upgrade', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user} = await populate(conn);
    await downgradeTo44(conn);

    const migrated = await reopen();
    const saved = await migrated.getRepository(SharingEntity).save({
      sharingKey: 'share-directory', creator: user, searchQuery: null, directoryQuery: dirQuery,
      password: null, expires: Date.now() + 100000, timeStamp: Date.now()
    } as unknown as SharingEntity);
    const found = await migrated.getRepository(SharingEntity).findOneBy({id: saved.id});
    expect(found!.searchQuery).to.equal(null);
    expect(found!.directoryQuery).to.deep.equal(dirQuery);

    await migrated.getRepository(UserEntity).update({id: user.id}, {allowDirectoryList: [dirQuery], blockDirectoryList: []});
    const updated = await migrated.getRepository(UserEntity).findOneBy({id: user.id});
    expect(updated!.allowDirectoryList).to.deep.equal([dirQuery]);
  });

  it('deleting a user still deletes its sharings after the upgrade', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    const {user} = await populate(conn);
    await downgradeTo44(conn);

    const migrated = await reopen();
    await migrated.getRepository(UserEntity).delete({id: user.id});
    expect(await migrated.getRepository(SharingEntity).count()).to.equal(0);
  });

  it('can be retried after a partial upgrade', async () => {
    const conn = await SQLConnection.getConnection() as DataSource;
    await populate(conn);
    await downgradeTo44(conn);
    // MySQL commits each DDL: a failed run can leave some of the new columns behind
    await conn.query(`ALTER TABLE ${q(conn, 'user_entity')} ADD COLUMN ${q(conn, 'allowDirectoryList')} TEXT NULL`);

    const migrated = await reopen();
    expect((await migrated.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);
    expect(await migrated.getRepository(SharingEntity).count()).to.equal(2);
  });

  it('produces a schema equivalent to a fresh database when migrating from version 44 to current', async () => {
    const freshConn = await SQLConnection.getConnection() as DataSource;
    const freshSchema = await snapshotSchema(freshConn);
    expect(freshSchema.length).to.be.greaterThan(0);

    await downgradeTo44(freshConn, false);
    const migratedConn = await reopen();
    expect((await migratedConn.getRepository(VersionEntity).find())[0].version).to.equal(DataStructureVersion);

    const migratedSchema = await snapshotSchema(migratedConn);
    expect(migratedSchema).to.deep.equal(freshSchema);
  });
});
