import * as path from 'node:path';
import {promises as fsp} from 'node:fs';
import {Request, Response} from 'express';
import {expect} from 'chai';
import {Config} from '../../../../src/common/config/private/Config';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {ThumbnailGeneratorMWs} from '../../../../src/backend/middlewares/thumbnail/ThumbnailGeneratorMWs';
import {PhotoProcessing} from '../../../../src/backend/model/fileaccess/fileprocessing/PhotoProcessing';
import {ContentWrapper} from '../../../../src/common/entities/ContentWrapper';
import {DirectoryPathDTO} from '../../../../src/common/entities/DirectoryDTO';
import {MediaDTO} from '../../../../src/common/entities/MediaDTO';
import {TestHelper} from '../../../TestHelper';

describe('ThumbnailGeneratorMWs', () => {
  const tmpDir = path.join(TestHelper.TMP_DIR, 'thumbnail-info');
  const originalReaddir = fsp.readdir;
  let readFolders: string[];
  let savedFolder: string;
  let savedTempFolder: string;
  let savedIconSize: number;
  let savedThumbnailSizes: number[];
  let savedAnimateGif: boolean;

  beforeEach(async () => {
    savedFolder = Config.Media.folder;
    savedTempFolder = Config.Media.tempFolder;
    savedIconSize = Config.Media.Photo.iconSize;
    savedThumbnailSizes = [...Config.Media.Photo.thumbnailSizes];
    savedAnimateGif = Config.Media.Photo.animateGif;

    Config.Media.folder = path.join(tmpDir, 'images');
    Config.Media.tempFolder = path.join(tmpDir, 'tmp');
    Config.Media.Photo.iconSize = 45;
    Config.Media.Photo.thumbnailSizes = [320, 1080];
    Config.Media.Photo.animateGif = true;
    await fsp.rm(tmpDir, {recursive: true, force: true});
    await fsp.mkdir(tmpDir, {recursive: true});
    ProjectPath.reset();
    readFolders = [];
    (fsp as any).readdir = (folder: string, ...args: unknown[]) => {
      readFolders.push(folder);
      return (originalReaddir as any)(folder, ...args);
    };
  });

  afterEach(async () => {
    fsp.readdir = originalReaddir;
    Config.Media.folder = savedFolder;
    Config.Media.tempFolder = savedTempFolder;
    Config.Media.Photo.iconSize = savedIconSize;
    Config.Media.Photo.thumbnailSizes = savedThumbnailSizes;
    Config.Media.Photo.animateGif = savedAnimateGif;
    ProjectPath.reset();
    await fsp.rm(tmpDir, {recursive: true, force: true});
  });

  const addThumbnail = async (directory: DirectoryPathDTO, name: string, size: number): Promise<void> => {
    const file = PhotoProcessing.generateConvertedPath(
      path.join(ProjectPath.ImageFolder, directory.path, directory.name, name),
      size
    );
    await fsp.mkdir(path.dirname(file), {recursive: true});
    await fsp.writeFile(file, '');
  };

  const photos = (directory: DirectoryPathDTO, ...names: string[]): MediaDTO[] =>
    names.map(name => ({name, directory}) as MediaDTO);

  const decorate = (cw: ContentWrapper): Promise<void> =>
    new Promise((resolve, reject) => {
      void ThumbnailGeneratorMWs.addThumbnailInformation({resultPipe: cw} as Request, {} as Response,
        (err?: unknown) => err ? reject(err as Error) : resolve());
    });

  const search = async (media: MediaDTO[]): Promise<(number | undefined)[]> => {
    await decorate({searchResult: {media}} as ContentWrapper);
    return media.map(m => m.missingThumbnails);
  };

  const bit = (size: number): number => Config.Media.Photo.generateThumbnailMap()[size];
  const all = (): number => bit(45) + bit(320) + bit(1080);

  it('should mark the missing sizes of the photos of a search', async () => {
    const dir = {path: './', name: 'Árvíztűrő'};
    await addThumbnail(dir, 'tükörfúrógép.jpg', 320);
    for (const size of [45, 320, 1080]) {
      await addThumbnail(dir, 'full.jpg', size);
    }
    await addThumbnail(dir, 'animated.gif', 45);
    await addThumbnail(dir, 'animated.webp', 45);
    const notConverted = {path: './', name: 'not converted'};

    expect(await search([
      ...photos(dir, 'tükörfúrógép.jpg', 'full.jpg', 'animated.gif', 'animated.webp', 'new.jpg'),
      ...photos(notConverted, '1.jpg', '2.jpg', '3.jpg', '4.jpg')
    ])).to.deep.equal([
      bit(45) + bit(1080),
      undefined,
      bit(320) + bit(1080),
      bit(320) + bit(1080),
      all(),
      all(),
      all(),
      all(),
      all()
    ]);
  });

  it('should not mix up photos with the same name in different folders', async () => {
    const a = {path: './', name: 'a'};
    const b = {path: 'a/', name: 'a'};
    await addThumbnail(b, '1.jpg', 320);
    expect(await search([...photos(a, '1.jpg', '2.jpg', '3.jpg'), ...photos(b, '1.jpg', '2.jpg', '3.jpg')]))
      .to.deep.equal([all(), all(), all(), bit(45) + bit(1080), all(), all()]);
  });

  it('should read every folder only once', async () => {
    const a = {path: './', name: 'a'};
    const b = {path: './', name: 'b'};
    // the search result is not ordered by folder
    await search([...photos(a, '1.jpg', '2.jpg'), ...photos(b, '1.jpg', '2.jpg', '3.jpg'), ...photos({...a}, '3.jpg', '4.jpg')]);
    expect(readFolders.sort()).to.deep.equal(['a', 'b'].map(d => path.join(ProjectPath.TranscodedFolder, d)));
  });

  it('should not read a whole folder for a few photos', async () => {
    const dir = {path: './', name: 'huge'};
    await addThumbnail(dir, '1.jpg', 320);
    expect(await search(photos(dir, '1.jpg', '2.jpg'))).to.deep.equal([bit(45) + bit(1080), all()]);
    expect(readFolders).to.deep.equal([]);
  });

  it('should mark the missing sizes of a directory listing and its cover', async () => {
    const dir = {path: './', name: '.'};
    await addThumbnail(dir, '1.jpg', 320);
    await addThumbnail(dir, 'cover.jpg', 1080);
    // the media of a directory listing have no directory
    const media = ['1.jpg', '2.jpg', '3.jpg'].map(name => ({name}) as MediaDTO);
    const cover = {name: 'cover.jpg'} as MediaDTO;
    await decorate({directory: {...dir, media, cache: {cover}}} as unknown as ContentWrapper);
    expect(media.map(m => m.missingThumbnails)).to.deep.equal([bit(45) + bit(1080), all(), all()]);
    expect(cover.missingThumbnails).to.equal(bit(45) + bit(320));
    expect(readFolders).to.deep.equal([ProjectPath.TranscodedFolder]);
  });

  it('should batch readdir lookups in addThumbnailInfoToMedia (Timeline path)', async () => {
    const a = {path: './', name: 'tl-a'};
    const b = {path: './', name: 'tl-b'};
    await addThumbnail(a, '1.jpg', 320);
    await addThumbnail(b, 'only.jpg', 45);
    const media = [
      ...photos(a, '1.jpg', '2.jpg', '3.jpg'),
      ...photos(b, 'only.jpg')
    ];
    await ThumbnailGeneratorMWs.addThumbnailInfoToMedia(media);
    expect(media.map(m => m.missingThumbnails)).to.deep.equal([
      bit(45) + bit(1080),
      all(),
      all(),
      bit(320) + bit(1080)
    ]);
    expect(readFolders).to.deep.equal([path.join(ProjectPath.TranscodedFolder, 'tl-a')]);
  });

  it('should not mutate Config.Media.Photo.thumbnailSizes or change client config hash', async () => {
    Config.Media.Photo.thumbnailSizes = [320, 540, 1080, 2160];
    const before = JSON.stringify(Config.getClientConfig());
    await search(photos({path: './', name: 'a'}, '1.jpg', '2.jpg', '3.jpg'));
    expect(Config.Media.Photo.thumbnailSizes).to.deep.equal([320, 540, 1080, 2160]);
    expect(JSON.stringify(Config.getClientConfig())).to.equal(before);
  });
});
