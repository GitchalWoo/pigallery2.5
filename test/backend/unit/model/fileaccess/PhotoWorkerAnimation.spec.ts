import {expect} from 'chai';
import * as path from 'node:path';
import * as fs from 'node:fs';
import {
  ImageRendererFactory,
  MAX_ANIMATION_FRAMES,
  MAX_ANIMATION_PIXELS,
  MediaRendererInput,
  PhotoWorker,
  ThumbnailSourceType,
  writeAtomically
} from '../../../../../src/backend/model/fileaccess/PhotoWorker';
import {PhotoProcessing} from '../../../../../src/backend/model/fileaccess/fileprocessing/PhotoProcessing';
import {Config} from '../../../../../src/common/config/private/Config';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';

const sharp = require('sharp') as typeof import('sharp');

/**
 * Writes an animation with `frames` frames of `width` x `height` pixels.
 * Every frame differs from the previous one in all its pixels, or the encoder would merge them (also after downscaling).
 */
async function writeAnimation(filePath: string, format: 'gif' | 'webp', width: number, height: number, frames: number): Promise<void> {
  const raw = Buffer.alloc(width * height * frames);
  for (let f = 0; f < frames; f++) {
    raw.fill(f % 2 === 0 ? 255 : 0, f * width * height, (f + 1) * width * height);
  }
  await sharp(raw, {raw: {width, height: height * frames, channels: 1, pageHeight: height}})[format]().toFile(filePath);
}

describe('PhotoWorker animation limits and output (FI3)', () => {
  const rootDir = path.join(__dirname, '../../../../..');
  const tempDir = path.join(rootDir, 'test/tmp/photoworker-animation-tests');

  const renderInput = (mediaPath: string, outPath: string, animate: boolean): MediaRendererInput => ({
    type: ThumbnailSourceType.Photo,
    mediaPath,
    size: 10,
    makeSquare: false,
    outPath,
    quality: 80,
    useLanczos3: false,
    smartSubsample: false,
    sharpOptions: {},
    animate,
  });

  const framesOf = async (filePath: string): Promise<number> => (await sharp(filePath).metadata()).pages ?? 1;

  before(async () => {
    await fs.promises.rm(tempDir, {recursive: true, force: true});
    await fs.promises.mkdir(tempDir, {recursive: true});
  });

  after(async () => {
    await fs.promises.rm(tempDir, {recursive: true, force: true});
  });

  for (const format of ['gif', 'webp'] as const) {
    it(`keeps every frame of a small animated ${format}`, async () => {
      const src = path.join(tempDir, 'small.' + format);
      const out = path.join(tempDir, 'small_' + format + '_out.webp');
      await writeAnimation(src, format, 20, 10, 5);

      await PhotoWorker.renderFromImage(renderInput(src, out, true));

      expect(await framesOf(out)).to.equal(5);
    });

    it(`renders only the first frame of a ${format} with more than ${MAX_ANIMATION_FRAMES} frames`, async () => {
      const src = path.join(tempDir, 'long.' + format);
      const out = path.join(tempDir, 'long_' + format + '_out.webp');
      await writeAnimation(src, format, 4, 4, MAX_ANIMATION_FRAMES + 1);

      await PhotoWorker.renderFromImage(renderInput(src, out, true));

      expect(await framesOf(out)).to.equal(1);
    });
  }

  it('renders only the first frame when the frames together exceed the pixel limit', async () => {
    const src = path.join(tempDir, 'large.gif');
    const out = path.join(tempDir, 'large_out.webp');
    // 17 frames, well below the frame limit, but 2000 x 1000 x 17 = 34 million pixels
    await writeAnimation(src, 'gif', 2000, 1000, 17);
    expect(2000 * 1000 * 17).to.be.greaterThan(MAX_ANIMATION_PIXELS);

    expect(await ImageRendererFactory.isAnimationWithinLimits(src)).to.be.false;
    await PhotoWorker.renderFromImage(renderInput(src, out, true));

    expect(await framesOf(out)).to.equal(1);
  });

  it('renders the first frame when animation is off', async () => {
    const src = path.join(tempDir, 'still.gif');
    const out = path.join(tempDir, 'still_out.webp');
    await writeAnimation(src, 'gif', 20, 10, 5);

    await PhotoWorker.renderFromImage(renderInput(src, out, false));

    expect(await framesOf(out)).to.equal(1);
  });

  it('does not let sharpOptions.pages bypass the limits', async () => {
    const src = path.join(tempDir, 'pages.gif');
    const out = path.join(tempDir, 'pages_out.webp');
    await writeAnimation(src, 'gif', 4, 4, MAX_ANIMATION_FRAMES + 1);

    await PhotoWorker.renderFromImage({...renderInput(src, out, true), sharpOptions: {pages: -1}});

    expect(await framesOf(out)).to.equal(1);
  });

  it('treats a single-frame image as not animated', async () => {
    const src = path.join(tempDir, 'single.gif');
    await writeAnimation(src, 'gif', 20, 10, 1);

    expect(await ImageRendererFactory.isAnimationWithinLimits(src)).to.be.false;
  });

  describe('writeAtomically', () => {
    it('moves the file into place only after the write succeeded', async () => {
      const out = path.join(tempDir, 'atomic_ok.webp');
      await writeAtomically(out, async (tmpPath) => {
        expect(tmpPath).to.not.equal(out);
        expect(path.dirname(tmpPath)).to.equal(path.dirname(out));
        expect(path.extname(tmpPath)).to.equal('.webp');
        await fs.promises.writeFile(tmpPath, 'done');
      });

      expect(await fs.promises.readFile(out, 'utf8')).to.equal('done');
    });

    it('leaves neither the output nor the temporary file after a failed write', async () => {
      const dir = path.join(tempDir, 'atomic-fail');
      await fs.promises.mkdir(dir, {recursive: true});
      const out = path.join(dir, 'atomic_fail.webp');

      let error: unknown = null;
      try {
        await writeAtomically(out, async (tmpPath) => {
          await fs.promises.writeFile(tmpPath, 'partial');
          throw new Error('encoder crashed');
        });
      } catch (e) {
        error = e;
      }

      expect((error as Error)?.message).to.equal('encoder crashed');
      expect(await fs.promises.readdir(dir)).to.deep.equal([]);
    });
  });

  describe('PhotoProcessing', () => {
    let imageFolder: string;
    let savedImageFolder: string;
    let savedTempFolder: string;
    let savedTranscodedFolder: string;

    before(async () => {
      await Config.load();
      Config.Media.Photo.thumbnailSizes = [10];
      savedImageFolder = ProjectPath.ImageFolder;
      savedTempFolder = ProjectPath.TempFolder;
      savedTranscodedFolder = ProjectPath.TranscodedFolder;
      imageFolder = path.join(tempDir, 'images');
      ProjectPath.ImageFolder = imageFolder;
      ProjectPath.TempFolder = path.join(tempDir, 'cache');
      ProjectPath.TranscodedFolder = path.join(ProjectPath.TempFolder, 'tc');
      await fs.promises.mkdir(imageFolder, {recursive: true});
      await fs.promises.mkdir(ProjectPath.TranscodedFolder, {recursive: true});
      PhotoProcessing.init();
    });

    after(async () => {
      ProjectPath.ImageFolder = savedImageFolder;
      ProjectPath.TempFolder = savedTempFolder;
      ProjectPath.TranscodedFolder = savedTranscodedFolder;
      await Config.load();
    });

    it('tags animated GIF and WebP derivatives, and only when animation is on', async () => {
      const gif = path.join(imageFolder, 'a.gif');
      const webp = path.join(imageFolder, 'a.webp');
      const jpg = path.join(imageFolder, 'a.jpg');
      await writeAnimation(gif, 'gif', 20, 10, 3);
      await writeAnimation(webp, 'webp', 20, 10, 3);
      await sharp({create: {width: 20, height: 10, channels: 3, background: '#808080'}}).jpeg().toFile(jpg);

      const name = (file: string): string => path.basename(PhotoProcessing.generateConvertedPath(file, 10));
      Config.Media.Photo.animateGif = true;
      expect(name(gif)).to.contain('anim');
      expect(name(webp)).to.contain('anim');
      expect(name(jpg)).to.not.contain('anim');
      for (const file of [gif, webp, jpg]) {
        expect(await PhotoProcessing.isValidConvertedPath(PhotoProcessing.generateConvertedPath(file, 10)), file).to.be.true;
      }
      // a WebP derivative named before FI3 no longer matches the setting
      const untagged = path.join(path.dirname(PhotoProcessing.generateConvertedPath(webp, 10)), name(webp).replace('anim', ''));
      expect(await PhotoProcessing.isValidConvertedPath(untagged)).to.be.false;

      Config.Media.Photo.animateGif = false;
      expect(name(gif)).to.not.contain('anim');
      expect(name(webp)).to.not.contain('anim');
      expect(await PhotoProcessing.isValidConvertedPath(PhotoProcessing.generateConvertedPath(webp, 10))).to.be.true;
      Config.Media.Photo.animateGif = true;
    });

    it('generates the thumbnail once a previously unreadable source can be read', async () => {
      const src = path.join(imageFolder, 'broken.jpg');
      await fs.promises.writeFile(src, 'not an image');

      let error: unknown = null;
      try {
        await PhotoProcessing.generateThumbnail(src, 10, ThumbnailSourceType.Photo, false);
      } catch (e) {
        error = e;
      }
      expect(error).to.not.equal(null);
      const outPath = PhotoProcessing.generateConvertedPath(src, 10);
      expect(fs.existsSync(outPath)).to.be.false;
      expect((await fs.promises.readdir(path.dirname(outPath))).filter(f => f.includes('broken'))).to.deep.equal([]);

      await sharp({create: {width: 20, height: 10, channels: 3, background: '#808080'}}).jpeg().toFile(src);
      const generated = await PhotoProcessing.generateThumbnail(src, 10, ThumbnailSourceType.Photo, false);

      expect(generated).to.equal(outPath);
      expect((await sharp(generated).metadata()).format).to.equal('webp');
    });
  });
});
