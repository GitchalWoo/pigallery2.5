import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Thumbnail} from './thumbnailManager.service';
import {type ThumbnailLoaderService, type ThumbnailLoadingListener, type ThumbnailTaskEntity} from './thumbnailLoader.service';
import {type Media} from './Media';

function setup(): {thumbnail: Thumbnail; loadImage: ReturnType<typeof vi.fn>; listener: () => ThumbnailLoadingListener} {
  let lastListener: ThumbnailLoadingListener | null = null;
  const loadImage = vi.fn((_media: Media, _priority: number, listener: ThumbnailLoadingListener): ThumbnailTaskEntity => {
    lastListener = listener;
    return {priority: 0, listener} as unknown as ThumbnailTaskEntity;
  });
  const loader = {loadImage, removeTask: vi.fn()} as unknown as ThumbnailLoaderService;
  const media = {
    isThumbnailAvailable: (): boolean => false,
    isReplacementThumbnailAvailable: (): boolean => false,
    getThumbnailPath: (): string => '/thumbnail/a.jpg',
  } as unknown as Media;
  const thumbnail = new Thumbnail(media, loader);
  return {
    thumbnail, loadImage, listener: (): ThumbnailLoadingListener => {
      if (!lastListener) {
        throw new Error('no thumbnail request');
      }
      return lastListener;
    }
  };
}

describe('Thumbnail retry (FI3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not retry a thumbnail that has not failed', () => {
    const {thumbnail, loadImage} = setup();

    expect(thumbnail.retry()).toBe(false);
    expect(loadImage).toHaveBeenCalledTimes(1);
  });

  it('requests a failed thumbnail again and shows it when it loads', () => {
    const {thumbnail, loadImage, listener} = setup();
    listener().onError(new Event('error'));
    expect(thumbnail.Error).toBe(true);
    vi.advanceTimersByTime(Thumbnail.RETRY_AFTER_MS);

    expect(thumbnail.retry()).toBe(true);
    expect(thumbnail.Error).toBe(false);
    expect(loadImage).toHaveBeenCalledTimes(2);

    listener().onLoad();
    expect(thumbnail.Available).toBe(true);
    expect(thumbnail.Src).toBe('/thumbnail/a.jpg');
    expect(thumbnail.Error).toBe(false);
  });

  it('retries only once when the source stays unreadable', () => {
    const {thumbnail, loadImage, listener} = setup();
    listener().onError(new Event('error'));
    vi.advanceTimersByTime(Thumbnail.RETRY_AFTER_MS);
    thumbnail.retry();
    listener().onError(new Event('error'));
    vi.advanceTimersByTime(Thumbnail.RETRY_AFTER_MS);

    expect(thumbnail.retry()).toBe(false);
    expect(thumbnail.Error).toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(2);
  });

  it('refuses a retry right after the failure without using it up', () => {
    const {thumbnail, loadImage, listener} = setup();
    listener().onError(new Event('error'));

    vi.advanceTimersByTime(Thumbnail.RETRY_AFTER_MS - 1);
    expect(thumbnail.retry()).toBe(false);
    expect(thumbnail.Error).toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(thumbnail.retry()).toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(2);
  });
});
