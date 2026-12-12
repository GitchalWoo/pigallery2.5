import {Express} from 'express';
import {Config} from '../../common/config/private/Config';
import {UserRoles} from '../../common/entities/UserDTO';
import {AuthenticationMWs} from '../middlewares/user/AuthenticationMWs';
import {BearerAuth} from '../middlewares/user/BearerAuth';
import {UserMWs} from '../middlewares/user/UserMWs';
import {PersonalAccessTokenMWs} from '../middlewares/user/PersonalAccessTokenMWs';
import {RenderingMWs} from '../middlewares/RenderingMWs';
import {ServerTimingMWs} from '../middlewares/ServerTimingMWs';
import {RateLimiter} from '../middlewares/RateLimiter';

export class PersonalAccessTokenRouter {
  private static readonly ownAccountSession = [
    AuthenticationMWs.authenticate,
    UserMWs.requireAccount,
  ];

  private static readonly adminAccountSession = [
    AuthenticationMWs.authenticate,
    AuthenticationMWs.authorise(UserRoles.Admin),
    UserMWs.requireAccount,
  ];

  public static route(app: Express): void {
    this.addTokenMe(app);
    this.addListOwnTokens(app);
    this.addCreateOwnToken(app);
    this.addRotateOwnToken(app);
    this.addRevokeOwnToken(app);
    this.addAdminListTokens(app);
    this.addAdminRevokeToken(app);
  }

  private static addTokenMe(app: Express): void {
    app.get(
      Config.Server.apiPath + '/token/me',
      BearerAuth.authenticateTokenMe,
      PersonalAccessTokenMWs.getTokenMe,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addListOwnTokens(app: Express): void {
    app.get(
      Config.Server.apiPath + '/tokens',
      this.ownAccountSession,
      PersonalAccessTokenMWs.listOwn,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addCreateOwnToken(app: Express): void {
    app.post(
      Config.Server.apiPath + '/tokens',
      RateLimiter.tokenManagementLimiter,
      this.ownAccountSession,
      PersonalAccessTokenMWs.createOwn,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addRotateOwnToken(app: Express): void {
    app.post(
      Config.Server.apiPath + '/tokens/:id/rotate',
      RateLimiter.tokenManagementLimiter,
      this.ownAccountSession,
      PersonalAccessTokenMWs.rotateOwn,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addRevokeOwnToken(app: Express): void {
    app.delete(
      Config.Server.apiPath + '/tokens/:id',
      RateLimiter.tokenManagementLimiter,
      this.ownAccountSession,
      PersonalAccessTokenMWs.revokeOwn,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addAdminListTokens(app: Express): void {
    app.get(
      Config.Server.apiPath + '/admin/tokens',
      this.adminAccountSession,
      PersonalAccessTokenMWs.listAllForAdmin,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }

  private static addAdminRevokeToken(app: Express): void {
    app.delete(
      Config.Server.apiPath + '/admin/tokens/:id',
      RateLimiter.tokenManagementLimiter,
      this.adminAccountSession,
      PersonalAccessTokenMWs.revokeAsAdmin,
      ServerTimingMWs.addServerTiming,
      RenderingMWs.renderResult
    );
  }
}
