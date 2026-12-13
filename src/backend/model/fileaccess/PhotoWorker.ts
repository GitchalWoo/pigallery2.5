const sharp = require('sharp') as typeof import('sharp');
import {Metadata, Sharp, SharpOptions} from 'sharp';
import {Logger} from '../../Logger';
import {FFmpegCommand, FFmpegFactory} from '../FFmpegFactory';
import {promises as fsp} from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {ExifrReader} from './ExifrReader';
import {ExtensionDecorator} from '../extension/ExtensionDecorator';

const RAW_EXTENSIONS = new Set(['.cr2', '.cr3', '.arw', '.nef', '.nrw', '.orf', '.rw2', '.pef', '.raf']);

sharp.cache(false);

/**
 * Limits for decoding an animated GIF/WebP (FI3): above either one, only the first frame is rendered.
 * Sharp decodes every frame of an animation at once, so a long or large one can take a lot of memory and time.
 */
export const MAX_ANIMATION_FRAMES = 100;
export const MAX_ANIMATION_PIXELS = 32_000_000; // width x frame height x frames

/**
 * Lets `write` create the file under a temporary name next to `outPath` and moves it into place only when it succeeded.
 * A failed or interrupted render then leaves no partial file that later requests would serve as the cached derivative.
 */
export async function writeAtomically(outPath: string, write: (tmpPath: string) => Promise<void>): Promise<void> {
  const ext = path.extname(outPath);
  const tmpPath = path.join(
    path.dirname(outPath),
    '.' + path.basename(outPath, ext) + '.' + crypto.randomBytes(6).toString('hex') + '.tmp' + ext
  );
  try {
    await write(tmpPath);
    await fsp.rename(tmpPath, outPath);
  } catch (err) {
    await fsp.rm(tmpPath, {force: true}).catch((): void => {
      // the render error matters, not the cleanup
    });
    throw err;
  }
}

export class PhotoWorker {
  private static videoRenderer: ((input: MediaRendererInput) => Promise<void>) | null = null;

  public static render(input: SvgRendererInput | MediaRendererInput): Promise<void> {
    if (input.type === ThumbnailSourceType.Photo) {
      return this.renderFromImage(input);
    }
    if (input.type === ThumbnailSourceType.Video) {
      return this.renderFromVideo(input as MediaRendererInput);
    }
    throw new Error('Unsupported media type to render thumbnail:' + String(input.type));
  }

  public static renderFromImage(input: SvgRendererInput | MediaRendererInput, dryRun = false): Promise<void> {
    return ImageRendererFactory.render(input, dryRun);
  }

  public static renderFromVideo(input: MediaRendererInput): Promise<void> {
    if (PhotoWorker.videoRenderer === null) {
      PhotoWorker.videoRenderer = VideoRendererFactory.build();
    }
    return PhotoWorker.videoRenderer(input);
  }
}

export enum ThumbnailSourceType {
  Photo = 1,
  Video = 2,
}

interface RendererInput {
  type: ThumbnailSourceType;
  size: number;
  makeSquare?: boolean;
  outPath?: string;
  quality: number;
  useLanczos3: boolean;
  cut?: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  cutOriginalSize?: {
    width: number;
    height: number;
  };
}

export interface MediaRendererInput extends RendererInput {
  mediaPath: string;
  smartSubsample: boolean;
  sharpOptions: SharpOptions;
  animate: boolean; // animates the output. Used for Gifs
}

export interface SvgRendererInput extends RendererInput {
  svgString: string;
}

export class VideoRendererFactory {
  public static build(): (input: MediaRendererInput) => Promise<void> {
    const ffmpeg = FFmpegFactory.get();
    const render = (input: MediaRendererInput): Promise<void> => {
      return new Promise((resolve, reject): void => {
        Logger.silly('[FFmpeg] rendering thumbnail: ' + input.mediaPath);

        ffmpeg(input.mediaPath).ffprobe().then(data => {
          const outPath = input.outPath;
          if (!outPath) {
            return reject(new Error('[FFmpeg] No output path for the video thumbnail: ' + input.mediaPath));
          }

          let width = null;
          let height = null;
          for (const stream of data.streams) {
            if (stream.width && stream.height && !isNaN(stream.width) && !isNaN(stream.height)) {
              width = stream.width;
              height = stream.height;
              break;
            }
          }
          if (!width || !height || isNaN(width) || isNaN(height)) {
            return reject(new Error(`[FFmpeg] Can not read video dimension. Found: ${width}x${height}`));
          }
          const command: FFmpegCommand = ffmpeg(input.mediaPath);
          const fileName = path.basename(outPath);
          const folder = path.dirname(outPath);
          let executedCmd = '';
          command
            .on('start', (cmd: string): void => {
              executedCmd = cmd;
            })
            .on('end', (): void => {
              resolve();
            })
            .on('error', (e: unknown): void => {
              reject(new Error('[FFmpeg] ' + String(e) + ' executed: ' + executedCmd, {cause: e}));
            })
            .outputOptions(['-qscale:v 50']);
          if (input.makeSquare === false) {
            const newSize =
              width < height
                ? Math.min(input.size, width) + 'x?'
                : '?x' + Math.min(input.size, height);
            command.takeScreenshots({
              timemarks: ['10%'],
              size: newSize,
              filename: fileName,
              folder,
            });
          } else {
            command.takeScreenshots({
              timemarks: ['10%'],
              size: input.size + 'x' + input.size,
              filename: fileName,
              folder,
            });
          }
        }).catch((err: unknown) => reject(new Error('[FFmpeg] ' + String(err), {cause: err})));
      });
    };
    return (input: MediaRendererInput): Promise<void> => {
      if (!input.outPath) {
        return render(input);
      }
      return writeAtomically(input.outPath, (tmpPath) => render({...input, outPath: tmpPath}));
    };
  }
}

export const MAX_COMPRESSED_PREVIEW_BYTES = 32 * 1024 * 1024; // 32 MiB

export interface RawPreviewResult {
  buffer: Buffer;
  orientation: number; // effective EXIF orientation (1-8)
  containerOrientation?: number;
  previewOrientation?: number;
  source: 'strip' | 'thumbnail' | 'exifr-thumb';
}

export class ImageRendererFactory {

  public static parseSafeRange(rawOffset: unknown, rawLength: unknown): {offset: number; length: number} | null {
    const isOffsetArr = Array.isArray(rawOffset);
    const isLengthArr = Array.isArray(rawLength);
    if (isOffsetArr !== isLengthArr) {
      return null;
    }
    let off = rawOffset;
    let len = rawLength;
    if (isOffsetArr) {
      if ((rawOffset as unknown[]).length !== 1 || (rawLength as unknown[]).length !== 1) {
        return null;
      }
      off = (rawOffset as unknown[])[0];
      len = (rawLength as unknown[])[0];
    }
    if (typeof off !== 'number' || typeof len !== 'number') {
      return null;
    }
    if (!Number.isSafeInteger(off) || !Number.isSafeInteger(len)) {
      return null;
    }
    if (off < 0 || len <= 0) {
      return null;
    }
    return {offset: off, length: len};
  }

  public static async readByteRange(filePath: string, offset: number, length: number): Promise<Buffer> {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length <= 0) {
      throw new Error(`Invalid range parameters: offset=${offset}, length=${length}`);
    }
    if (length > MAX_COMPRESSED_PREVIEW_BYTES) {
      throw new Error(`Requested length ${length} exceeds maximum allowed preview size ${MAX_COMPRESSED_PREVIEW_BYTES}`);
    }

    const handle = await fsp.open(filePath, 'r');
    let primaryError: unknown = null;
    try {
      const stat = await handle.stat();
      const fileSize = stat.size;
      if (offset > fileSize || length > fileSize - offset) {
        throw new Error(`Requested range [${offset}, ${offset + length}) exceeds file size ${fileSize}`);
      }

      const buf = Buffer.alloc(length);
      let totalRead = 0;
      while (totalRead < length) {
        const {bytesRead} = await handle.read(buf, totalRead, length - totalRead, offset + totalRead);
        if (bytesRead === 0) {
          throw new Error(`Premature end of file: expected ${length} bytes, got ${totalRead} bytes at offset ${offset}`);
        }
        totalRead += bytesRead;
      }
      return buf;
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try {
        await handle.close();
      } catch (closeErr) {
        if (primaryError) {
          Logger.warn('[ImageRendererFactory] Failed to close handle after error: ' + String(closeErr));
        } else {
          // only a close error without an earlier error is thrown, the earlier error wins otherwise
          // eslint-disable-next-line no-unsafe-finally -- thrown only when no earlier error is on its way out
          throw closeErr;
        }
      }
    }
  }

  public static async validatePreviewCandidate(buf: Buffer): Promise<{orientation?: number} | null> {
    if (!buf || buf.length === 0 || buf.length > MAX_COMPRESSED_PREVIEW_BYTES) {
      return null;
    }
    try {
      const meta = await sharp(buf).metadata();
      if (meta.format !== 'jpeg' || !meta.width || !meta.height || meta.width <= 0 || meta.height <= 0) {
        return null;
      }
      // Decode pixels to ensure data is not corrupted/truncated
      await sharp(buf).resize(1, 1).raw().toBuffer();
      let orientation: number | undefined = undefined;
      if (typeof meta.orientation === 'number' && Number.isInteger(meta.orientation) && meta.orientation >= 1 && meta.orientation <= 8) {
        orientation = meta.orientation;
      }
      return {orientation};
    } catch {
      return null;
    }
  }

  public static applyOrientation(image: Sharp, orientation: number): Sharp {
    switch (orientation) {
      case 1:
        return image;
      case 2:
        return image.rotate(180).flip();
      case 3:
        return image.rotate(180);
      case 4:
        return image.rotate(180).flop();
      case 5:
        return image.rotate(90).flip();
      case 6:
        return image.rotate(90);
      case 7:
        return image.rotate(270).flip();
      case 8:
        return image.rotate(270);
      default:
        return image;
    }
  }

  public static async getRawPreview(filePath: string): Promise<RawPreviewResult | null> {
    interface RawExif {
      ifd0?: Record<string, unknown>;
      tiff?: Record<string, unknown>;
    }
    let parsed: RawExif | null = null;
    let containerOrientation: number | undefined = undefined;
    try {
      parsed = (await ExifrReader.parse<RawExif>(filePath, {tiff: true, mergeOutput: false, translateValues: false})) ?? null;
      const rawOri = parsed?.ifd0?.['Orientation'] ?? parsed?.tiff?.['Orientation'];
      if (typeof rawOri === 'number' && Number.isInteger(rawOri) && rawOri >= 1 && rawOri <= 8) {
        containerOrientation = rawOri;
      }
    } catch (e) {
      Logger.debug('[ImageRendererFactory] exifr.parse failed: ' + String(e));
    }

    // Candidate 1: Strip offsets / counts
    const stripRange = ImageRendererFactory.parseSafeRange(parsed?.ifd0?.['StripOffsets'], parsed?.ifd0?.['StripByteCounts']);
    if (stripRange) {
      try {
        const buf = await ImageRendererFactory.readByteRange(filePath, stripRange.offset, stripRange.length);
        const valid = await ImageRendererFactory.validatePreviewCandidate(buf);
        if (valid) {
          const effectiveOrientation = valid.orientation ?? containerOrientation ?? 1;
          return {
            buffer: buf,
            orientation: effectiveOrientation,
            containerOrientation,
            previewOrientation: valid.orientation,
            source: 'strip',
          };
        }
      } catch (e) {
        Logger.debug('[ImageRendererFactory] Strip preview candidate failed: ' + String(e));
      }
    }

    // Candidate 2: Thumbnail offset / length
    const thumbRange = ImageRendererFactory.parseSafeRange(parsed?.ifd0?.['ThumbnailOffset'], parsed?.ifd0?.['ThumbnailLength']);
    if (thumbRange) {
      try {
        const buf = await ImageRendererFactory.readByteRange(filePath, thumbRange.offset, thumbRange.length);
        const valid = await ImageRendererFactory.validatePreviewCandidate(buf);
        if (valid) {
          const effectiveOrientation = valid.orientation ?? containerOrientation ?? 1;
          return {
            buffer: buf,
            orientation: effectiveOrientation,
            containerOrientation,
            previewOrientation: valid.orientation,
            source: 'thumbnail',
          };
        }
      } catch (e) {
        Logger.debug('[ImageRendererFactory] Thumbnail offset candidate failed: ' + String(e));
      }
    }

    // Candidate 3: exifr.thumbnail
    try {
      const thumb = await ExifrReader.thumbnail(filePath);
      if (thumb && thumb.byteLength <= MAX_COMPRESSED_PREVIEW_BYTES) {
        const buf = Buffer.from(thumb);
        const valid = await ImageRendererFactory.validatePreviewCandidate(buf);
        if (valid) {
          const effectiveOrientation = valid.orientation ?? containerOrientation ?? 1;
          return {
            buffer: buf,
            orientation: effectiveOrientation,
            containerOrientation,
            previewOrientation: valid.orientation,
            source: 'exifr-thumb',
          };
        }
      }
    } catch (e) {
      Logger.debug('[ImageRendererFactory] exifr.thumbnail candidate failed: ' + String(e));
    }

    return null;
  }

  public static async getRawPreviewBuffer(filePath: string): Promise<Buffer | null> {
    const preview = await ImageRendererFactory.getRawPreview(filePath);
    return preview ? preview.buffer : null;
  }

  /**
   * Tells from the header (no pixels decoded) if an image has more than one frame
   * and is small enough to decode all of them: see MAX_ANIMATION_FRAMES and MAX_ANIMATION_PIXELS.
   */
  public static async isAnimationWithinLimits(mediaPath: string, sharpOptions: SharpOptions = {}): Promise<boolean> {
    let metadata: Metadata;
    try {
      metadata = await sharp(mediaPath, {...sharpOptions, animated: false, pages: 1}).metadata();
    } catch (e) {
      Logger.debug('[SharpRenderer] Can not read the frames of ' + mediaPath + ': ' + String(e));
      return false;
    }
    const frames = metadata.pages ?? 1;
    if (frames <= 1) {
      return false;
    }
    const pixels = (metadata.width ?? 0) * (metadata.height ?? 0) * frames;
    if (frames > MAX_ANIMATION_FRAMES || pixels > MAX_ANIMATION_PIXELS) {
      Logger.debug('[SharpRenderer] Rendering only the first frame of ' + mediaPath + ': ' +
        frames + ' frames, ' + pixels + ' pixels');
      return false;
    }
    return true;
  }

  @ExtensionDecorator(e => e.gallery.ImageRenderer.render)
  public static async render(input: MediaRendererInput | SvgRendererInput, dryRun = false): Promise<void> {

    let image: Sharp | undefined = undefined;
    let previewResult: RawPreviewResult | null = null;
    let previewExtractError: unknown = null;

    if ((input as MediaRendererInput).mediaPath) {
      const mediaPath = (input as MediaRendererInput).mediaPath;
      Logger.silly(
        '[SharpRenderer] rendering photo:' +
        mediaPath +
        ', size:' +
        input.size
      );
      const ext = path.extname(mediaPath).toLowerCase();
      if (RAW_EXTENSIONS.has(ext)) {
        try {
          previewResult = await ImageRendererFactory.getRawPreview(mediaPath);
          if (previewResult) {
            image = sharp(previewResult.buffer, {
              failOn: 'none',
              animated: false,
              ...((input as MediaRendererInput).sharpOptions || {})
            });
            image = ImageRendererFactory.applyOrientation(image, previewResult.orientation);
          }
        } catch (e) {
          previewExtractError = e;
          Logger.debug('[SharpRenderer] Failed to extract raw preview: ' + String(e));
        }
      }
      if (!image) {
        const sharpOptions: SharpOptions = {failOn: 'none', ...((input as MediaRendererInput).sharpOptions || {})};
        // `pages` would override `animated`; the frame limit decides instead
        delete sharpOptions.pages;
        sharpOptions.animated = (input as MediaRendererInput).animate === true &&
          await ImageRendererFactory.isAnimationWithinLimits(mediaPath, sharpOptions);
        image = sharp(mediaPath, sharpOptions);
        image.rotate();
      }
    } else {
      const svg_buffer = Buffer.from((input as SvgRendererInput).svgString);
      image = sharp(svg_buffer, {density: 450});
    }

    const metadata: Metadata = await image.metadata();
    const effectiveOrientation = previewResult
      ? previewResult.orientation
      : (typeof metadata.orientation === 'number' && metadata.orientation >= 1 && metadata.orientation <= 8 ? metadata.orientation : 1);

    const isSwapped = effectiveOrientation >= 5 && effectiveOrientation <= 8;
    const effectiveWidth = isSwapped ? metadata.height : metadata.width;
    const effectiveHeight = isSwapped ? metadata.width : metadata.height;

    const kernel =
      input.useLanczos3 === true
        ? sharp.kernel.lanczos3
        : sharp.kernel.nearest;

    let currentWidth = effectiveWidth;
    let currentHeight = effectiveHeight;

    if (input.cut) {
      let cutToApply: typeof input.cut;
      if (input.cutOriginalSize && input.cutOriginalSize.width > 0 && input.cutOriginalSize.height > 0) {
        const scaleX = effectiveWidth / input.cutOriginalSize.width;
        const scaleY = effectiveHeight / input.cutOriginalSize.height;
        const cutLeft = Math.max(0, Math.min(Math.round(input.cut.left * scaleX), effectiveWidth - 1));
        const cutTop = Math.max(0, Math.min(Math.round(input.cut.top * scaleY), effectiveHeight - 1));
        const cutWidth = Math.max(1, Math.min(Math.round(input.cut.width * scaleX), effectiveWidth - cutLeft));
        const cutHeight = Math.max(1, Math.min(Math.round(input.cut.height * scaleY), effectiveHeight - cutTop));
        cutToApply = {left: cutLeft, top: cutTop, width: cutWidth, height: cutHeight};
      } else {
        const cutLeft = Math.max(0, Math.min(input.cut.left, effectiveWidth - 1));
        const cutTop = Math.max(0, Math.min(input.cut.top, effectiveHeight - 1));
        const cutWidth = Math.max(1, Math.min(input.cut.width, effectiveWidth - cutLeft));
        const cutHeight = Math.max(1, Math.min(input.cut.height, effectiveHeight - cutTop));
        cutToApply = {left: cutLeft, top: cutTop, width: cutWidth, height: cutHeight};
      }
      image.extract(cutToApply);
      currentWidth = cutToApply.width;
      currentHeight = cutToApply.height;
    }

    if (input.makeSquare === false) {
      if (currentHeight > currentWidth) {
        image.resize(Math.min(input.size, currentWidth), null, {
          kernel,
        });
      } else {
        image.resize(null, Math.min(input.size, currentHeight), {
          kernel,
        });
      }
    } else {
      image.resize(input.size, input.size, {
        kernel,
        position: sharp.gravity.centre,
        fit: 'cover',
      });
    }

    let processedImg: Sharp;
    if ((input as MediaRendererInput).mediaPath) {
      processedImg = image.webp({
        effort: 6,
        quality: input.quality,
        smartSubsample: (input as MediaRendererInput).smartSubsample
      });
    } else {
      if (!(input as SvgRendererInput).svgString) {
        throw new Error('Nothing to render: neither mediaPath nor svgString is set');
      }
      processedImg = image.png({effort: 6, quality: input.quality});
    }
    // do not save to file
    if (dryRun) {
      await processedImg.toFormat('webp').toBuffer();
      return;
    }
    if (!input.outPath) {
      throw new Error('No output path to render to');
    }
    try {
      await writeAtomically(input.outPath, async (tmpPath) => {
        await processedImg.toFile(tmpPath);
      });
    } catch (err) {
      if (previewExtractError) {
        Logger.error('[SharpRenderer] Error rendering photo with raw preview extraction failure:', previewExtractError);
      }
      throw err;
    }
  }
}
