import {AuthenticationMWs} from '../middlewares/user/AuthenticationMWs';
import {Express} from 'express';
import {GalleryMWs} from '../middlewares/GalleryMWs';
import {RenderingMWs} from '../middlewares/RenderingMWs';
import {ThumbnailGeneratorMWs} from '../middlewares/thumbnail/ThumbnailGeneratorMWs';
import {UserRoles} from '../../common/entities/UserDTO';
import {ThumbnailSourceType} from '../model/fileaccess/PhotoWorker';
import {VersionMWs} from '../middlewares/VersionMWs';
import {SupportedFormats} from '../../common/SupportedFormats';
import {ServerTimingMWs} from '../middlewares/ServerTimingMWs';
import {MetaFileMWs} from '../middlewares/MetaFileMWs';
import {Config} from '../../common/config/private/Config';
import {RateLimiter} from '../middlewares/RateLimiter';
import {PersonalAccessTokenScope} from '../../common/entities/PersonalAccessTokenDTO';

export class GalleryRouter {
  public static route(app: Express): void {
    this.addGetImageIcon(app);
    this.addGetVideoIcon(app);
    this.addGetResizedPhoto(app);
    this.addGetBestFitVideo(app);
    this.addGetVideoThumbnail(app);
    this.addGetImage(app);
    this.addGetVideo(app);
    this.addGetMetaFile(app);
    this.addGetBestFitMetaFile(app);
    this.addRandom(app);
    this.addDirectoryList(app);
    this.addDirectoryZip(app);

    this.addSearch(app);
    this.addAutoComplete(app);
  }

  protected static addDirectoryList(app: Express): void {
    app.get(
      [
        new RegExp(`^${Config.Server.apiPath}/gallery/content(?:/(?<directory>.*))?$`),
        // only the gallery root: other paths below /gallery are other routes (e.g.: zip, random)
        new RegExp(`^${Config.Server.apiPath}/gallery/{0,2}$`)
      ],
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryRead),
      // sharing users can only list the directories of the sharing
      AuthenticationMWs.authorise(UserRoles.LimitedGuest),
      AuthenticationMWs.normalizePathParam('directory'),
      AuthenticationMWs.authoriseDirectory('directory'),
      VersionMWs.injectGalleryVersion,

      // specific part
      GalleryMWs.listDirectory,
      ThumbnailGeneratorMWs.addThumbnailInformation,
      GalleryMWs.cleanUpGalleryResults,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  protected static addDirectoryZip(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/zip/(?<searchQueryDTO>.+)$`),
      // common part
      GalleryMWs.noStore,
      RateLimiter.zipLimiter,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.authorise(UserRoles.LimitedGuest),
      GalleryMWs.authoriseDownload,

      // specific part
      GalleryMWs.parseSearchQuery,
      ServerTimingMWs.addServerTiming,
      GalleryMWs.zipDirectory
    );
  }

  protected static addGetImage(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Photos.join('|')}))$`, 'i'),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),
      GalleryMWs.authoriseDownload,

      // specific part
      GalleryMWs.loadFile,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetVideo(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Videos.join('|')}))$`, 'i'),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),
      GalleryMWs.authoriseDownload,

      // specific part
      GalleryMWs.loadFile,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetBestFitVideo(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Videos.join('|')}))/bestFit$`, 'i'),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      GalleryMWs.loadBestFitVideo,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetMetaFile(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.MetaFiles.join('|')}))$`, 'i'),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMetaFiles('mediaPath'),
      GalleryMWs.authoriseDownload,

      // specific part
      GalleryMWs.loadFile,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetBestFitMetaFile(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.MetaFiles.join('|')}))/bestFit$`, 'i'),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMetaFiles('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      MetaFileMWs.compressGPX,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addRandom(app: Express): void {
    const generatePreview = ThumbnailGeneratorMWs.generateThumbnailFactory(ThumbnailSourceType.Photo);
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/random/(?<searchQueryDTO>.+)$`),
      // common part
      GalleryMWs.noStore,
      AuthenticationMWs.authenticate,
      AuthenticationMWs.authorise(UserRoles.LimitedGuest),
      VersionMWs.injectGalleryVersion,

      // specific part
      GalleryMWs.parseSearchQuery,
      GalleryMWs.getRandomImage,
      GalleryMWs.loadFile,
      (req, res, next) => {
        if (req.session?.context?.user?.preventDownload === true) {
          req.params['size'] = String(Math.max(...Config.Media.Photo.thumbnailSizes));
          return generatePreview(req, res, next);
        }
        return next();
      },
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  /**
   * Used for serving photo thumbnails and previews
   * @param app
   * @protected
   */
  protected static addGetResizedPhoto(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Photos.join('|')}))/(?<size>[^/]+)$`, 'i'),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryPreview),
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      ThumbnailGeneratorMWs.generateThumbnailFactory(ThumbnailSourceType.Photo),
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetVideoThumbnail(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Videos.join('|')}))/(?<size>[^/]+)$`, 'i'),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryPreview),
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      ThumbnailGeneratorMWs.generateThumbnailFactory(ThumbnailSourceType.Video),
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetVideoIcon(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Videos.join('|')}))/icon$`, 'i'),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryPreview),
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      ThumbnailGeneratorMWs.generateIconFactory(ThumbnailSourceType.Video),
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addGetImageIcon(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/gallery/content/(?<mediaPath>.+?\\.(?:${SupportedFormats.Photos.join('|')}))/icon$`, 'i'),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryPreview),
      AuthenticationMWs.normalizePathParam('mediaPath'),
      AuthenticationMWs.authoriseMedia('mediaPath'),

      // specific part
      GalleryMWs.loadFile,
      ThumbnailGeneratorMWs.generateIconFactory(ThumbnailSourceType.Photo),
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderFile
    );
  }

  protected static addSearch(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/search/(?<searchQueryDTO>.+)$`),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryRead),
      // LimitedGuest is allowed, as search based sharings are rendered through this endpoint.
      // Their results are limited to the sharing by the user's projection.
      AuthenticationMWs.authorise(UserRoles.LimitedGuest),
      VersionMWs.injectGalleryVersion,

      // specific part
      GalleryMWs.parseSearchQuery,
      GalleryMWs.search,
      ThumbnailGeneratorMWs.addThumbnailInformation,
      GalleryMWs.cleanUpGalleryResults,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  protected static addAutoComplete(app: Express): void {
    app.get(
      new RegExp(`^${Config.Server.apiPath}/autocomplete/(?<value>.+)$`),
      // common part
      AuthenticationMWs.authenticateWithScope(PersonalAccessTokenScope.GalleryRead),
      // sharing users (LimitedGuest) can't search, so they don't need autocomplete either
      AuthenticationMWs.authorise(UserRoles.Guest),
      VersionMWs.injectGalleryVersion,

      // specific part
      GalleryMWs.autocomplete,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }
}
