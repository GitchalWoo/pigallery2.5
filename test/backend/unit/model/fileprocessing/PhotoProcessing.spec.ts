import {expect} from 'chai';
import {Config} from '../../../../../src/common/config/private/Config';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';
import * as path from 'node:path';
import {PhotoProcessing} from '../../../../../src/backend/model/fileaccess/fileprocessing/PhotoProcessing';
import {TestHelper} from '../../../../TestHelper';


describe('PhotoProcessing', () => {
  afterEach(() => {
    Config.loadSync();
    ProjectPath.reset();
  });

  it('should generate converted gif file path', async () => {

    await Config.load();
    Config.Media.Photo.thumbnailSizes = [10, 20];
    ProjectPath.ImageFolder = path.join(__dirname, './../../../assets');
    const gifPath = path.join(ProjectPath.ImageFolder, 'earth.gif');


    for (const thSize of Config.Media.Photo.thumbnailSizes) {
      Config.Media.Photo.animateGif = true;

      expect(await PhotoProcessing
        .isValidConvertedPath(PhotoProcessing.generateConvertedPath(gifPath, thSize)))
        .to.be.true;

      Config.Media.Photo.animateGif = false;
      expect(await PhotoProcessing
        .isValidConvertedPath(PhotoProcessing.generateConvertedPath(gifPath, thSize)))
        .to.be.true;
    }

  });


  it('should generate converted thumbnail path', async () => {

    await Config.load();
    Config.Media.Photo.thumbnailSizes = [10, 20];
    ProjectPath.ImageFolder = path.join(__dirname, './../../../assets');
    const photoPath = path.join(ProjectPath.ImageFolder, 'test_png.png');

    for (const thSize of Config.Media.Photo.thumbnailSizes) {
      expect(await PhotoProcessing
        .isValidConvertedPath(PhotoProcessing.generateConvertedPath(photoPath, thSize)))
        .to.be.true;


      expect(await PhotoProcessing
        .isValidConvertedPath(PhotoProcessing.generateConvertedPath(photoPath + 'noPath', thSize)))
        .to.be.false;
    }


    expect(await PhotoProcessing
      .isValidConvertedPath(PhotoProcessing.generateConvertedPath(photoPath, 30)))
      .to.be.false;

  });

  it('should keep the thumbnails valid that were generated with the default settings of older versions', async () => {
    Config.loadSync();
    ProjectPath.ImageFolder = path.join(__dirname, './../../../assets');
    ProjectPath.TranscodedFolder = path.join(TestHelper.TMP_DIR, 'tc');
    const valid = (name: string): Promise<boolean> => PhotoProcessing.isValidConvertedPath(path.join(ProjectPath.TranscodedFolder, name));
    expect(await valid('test_png.png_320q80cs.webp')).to.be.true;
    expect(await valid('earth.gif_320q80animcs.webp')).to.be.true;
    // generated with the removed smartSubsample setting off
    expect(await valid('test_png.png_320q80.webp')).to.be.false;
  });

});
