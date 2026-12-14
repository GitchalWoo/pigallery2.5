import * as fs from 'node:fs';
import * as exifr from 'exifr';

// exifr's declarations omit the reader and extractThumbnail method used to guarantee handle cleanup.
interface ExifrParser {
  read(path: string): Promise<void>;
  parse(): Promise<unknown>;
  extractThumbnail(): Promise<Uint8Array | undefined>;
  file?: {close(): void | Promise<void>};
}

interface ExifrFsReaderInstance {
  read(): Promise<void>;
  open(): Promise<void>;
  close(): Promise<void>;
  fh?: fs.promises.FileHandle;
  fs: typeof fs.promises;
  input: string;
  size: number;
}

const THUMBNAIL_ONLY_OPTIONS: Record<string, boolean> = {
  ifd0: false,
  ifd1: true,
  exif: false,
  gps: false,
  interop: false,
  sanitize: false,
  reviveValues: true,
  translateKeys: false,
  translateValues: false,
  mergeOutput: false,
  tiff: false,
};

// exifr (unmaintained) leaves its FileHandle open whenever reading, parsing, or thumbnail extraction throws or returns early.
// Node 26 turns a FileHandle closed by the garbage collector into an uncaught error (DEP0137 / #1408),
// so the fs reader is patched once here and every exifr operation closes exr.file in finally.
const PATCHED_SYMBOL = Symbol.for('pigallery2.exifrFsReaderPatched');
const currentFsReader = exifr.fileReaders.get('fs') as new (...args: unknown[]) => ExifrFsReaderInstance;

if (!(currentFsReader as unknown as Record<symbol, boolean>)[PATCHED_SYMBOL]) {
  class SafeExifrFsReader extends currentFsReader {
    static readonly [PATCHED_SYMBOL] = true;

    override async read(): Promise<void> {
      try {
        await super.read();
      } catch (err) {
        await this['close']();
        throw err;
      }
    }

    // exifr calls fileHandle.stat(path). Node 26 rejects the string as `options`, so every chunked read throws.
    override async open(): Promise<void> {
      if (this['fh'] === undefined) {
        const fh = await this['fs'].open(this['input'], 'r');
        try {
          this['size'] = (await fh.stat()).size;
        } catch (err) {
          await fh.close();
          throw err;
        }
        this['fh'] = fh;
      }
    }
  }

  exifr.fileReaders.set('fs', SafeExifrFsReader);
}

/**
 * Centralized exifr entry point that guarantees FileHandle cleanup on read, parse,
 * thumbnail failure, and early return.
 */
export class ExifrReader {
  public static async parse<T = Record<string, unknown>>(
    filePath: string,
    options?: Record<string, boolean>
  ): Promise<T | undefined> {
    const exr = new exifr.Exifr(options) as ExifrParser;
    try {
      await exr.read(filePath);
      return (await exr.parse()) as T | undefined;
    } finally {
      await exr.file?.close();
    }
  }

  public static async thumbnail(filePath: string): Promise<Buffer | undefined> {
    const exr = new exifr.Exifr(THUMBNAIL_ONLY_OPTIONS) as ExifrParser;
    try {
      await exr.read(filePath);
      const thumb = await exr.extractThumbnail();
      return thumb ? Buffer.from(thumb) : undefined;
    } finally {
      await exr.file?.close();
    }
  }

  public static async sidecar<T = Record<string, unknown>>(
    filePath: string,
    options?: Record<string, boolean>
  ): Promise<T | undefined> {
    return (await exifr.sidecar(filePath, options)) as T | undefined;
  }
}
