import {Config} from '../../../common/config/private/Config';
import {Request} from 'express';
import * as client from 'openid-client';
import * as crypto from 'node:crypto';
import {IsNull, LessThanOrEqual} from 'typeorm';
import {UserDTO, UserRoles} from '../../../common/entities/UserDTO';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {ObjectManagers} from '../../model/ObjectManagers';
import {SQLConnection} from '../../model/database/SQLConnection';
import {UserEntity} from '../../model/database/enitites/UserEntity';
import {PasswordHelper} from '../../model/PasswordHelper';
import {Logger} from '../../Logger';

export class OIDCAuthService {
  private static configPromise: Promise<client.Configuration> | null = null;

  public static reset(): void {
    this.configPromise = null;
  }

  /**
   * Step 1 of the OIDC authorization code flow: the URL of the authentication request at the provider.
   * The provider sends the authentication response back to Users.oidc.redirectUri.
   */
  public static async getAuthenticationRequestUrl(req: Request): Promise<string> {
    const config = await this.getConfig();
    const state = client.randomState();
    const verifier = client.randomPKCECodeVerifier();
    const challenge = await client.calculatePKCECodeChallenge(verifier);
    req.session.oidc = {
      state,
      verifier
    };
    const authUrl = client.buildAuthorizationUrl(config, {
      redirect_uri: Config.Users.oidc.redirectUri,
      scope: Config.Users.oidc.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    });
    return authUrl.href;
  }

  /**
   * Step 2 of the OIDC authorization code flow: validates the authentication response,
   * exchanges its code for the tokens and returns with the user of their claims.
   */
  public static async getUserFromAuthenticationResponse(req: Request): Promise<UserDTO> {
    const storedOidc = req.session.oidc;
    const params = req.query; // code, state
    if (!storedOidc?.state || params['state'] !== storedOidc?.state) {
      throw new ErrorDTO(ErrorCodes.GENERAL_ERROR, 'Invalid OIDC state');
    }
    const config = await this.getConfig();

    const currentUrl = new URL(Config.Users.oidc.redirectUri);
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value === 'string') {
        currentUrl.searchParams.set(key, value);
      } else if (Array.isArray(value)) {
        for (const v of value) {
          if (typeof v === 'string') {
            currentUrl.searchParams.append(key, v);
          }
        }
      }
    }

    const tokens = await client.authorizationCodeGrant(
      config,
      currentUrl,
      {
        pkceCodeVerifier: storedOidc?.verifier,
        expectedState: storedOidc.state,
        idTokenExpected: true
      }
    );
    const claims = tokens.claims();
    const issuer = claims?.iss;
    const subject = claims?.sub;
    if (!issuer || !subject) {
      throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'OIDC: missing issuer or subject claim');
    }

    const usernameClaim = Config.Users.oidc.usernameClaim || 'preferred_username';
    const emailClaim = Config.Users.oidc.emailClaim || 'email';
    let preferredUserName = this.profileClaim(claims[usernameClaim]);
    let email = this.profileClaim(claims[emailClaim]);
    let emailVerified = claims['email_verified'];
    if ((!preferredUserName || !email) && tokens.access_token && config.serverMetadata().userinfo_endpoint) {
      try {
        const userInfo = await client.fetchUserInfo(config, tokens.access_token, subject);
        preferredUserName ||= this.profileClaim(userInfo[usernameClaim]);
        if (!email) {
          email = this.profileClaim(userInfo[emailClaim]);
          emailVerified = userInfo.email_verified;
        }
      } catch {
        Logger.warn('[OIDCAuthService]', 'Could not retrieve matching OIDC UserInfo claims');
      }
    }

    const strict = Config.Users.oidc.strictSecurity;
    const allowedDomains = Config.Users.oidc.allowedDomains || [];
    // domain allow-list if configured
    if (allowedDomains.length > 0) {
      if (!email) {
        throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'OIDC: email claim required when allowedDomains is configured');
      }
      // strict mode does not trust everyone at the provider, so the email has to be verified
      if (strict ? emailVerified !== true : (emailVerified !== undefined && emailVerified !== true && emailVerified !== 'true')) {
        throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'OIDC: email is not verified by identity provider');
      }
      const domain = String(email).split('@')[1] || '';
      const allowed = allowedDomains.some(d => d.toLowerCase() === domain.toLowerCase());
      if (!allowed) {
        throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, `Email domain not allowed: ${domain}`);
      }
    }

    const conn = await SQLConnection.getConnection();
    const userRepo = conn.getRepository(UserEntity);
    // 1. Primary lookup: bind by (issuer, subject)
    let user = await userRepo.findOneBy({oidcIssuer: issuer, oidcSubject: subject});

    if (!user) {
      const verifiedEmail = emailVerified === true && /^[^@\s]+@[^@\s]+$/.test(email) ? email : '';
      // without allowed domains, the part before the @ could belong to anyone: admin@any-domain is not the admin
      const emailName = (!strict && allowedDomains.length > 0) ? email.split('@')[0] : verifiedEmail;
      const matchedName = preferredUserName || emailName;
      if (!matchedName) {
        if (email) {
          throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'OIDC: missing username and the email is not verified.' +
            (strict ? '' : ' Set "Allowed email domains" to match users by the part of their email before the @'));
        }
        throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'OIDC: missing username/email');
      }

      // In strict mode, the username claim is not verified and may be user-chosen at the provider,
      // so existing users are linked only by a verified full email matching their account name (GHSA-j9w3-5xf6-3vxw).
      const lookupName = strict ? verifiedEmail : matchedName;
      const existingUserByName = lookupName ? await userRepo.findOneBy({name: lookupName}) : null;
      if (existingUserByName) {
        // AUD2 sets the upper bound for name-based linking in both modes.
        const maxRole = strict ? Math.min(Config.Users.oidc.strictLinkMaxRole, UserRoles.User) : UserRoles.User;
        if (Number(existingUserByName.role) > maxRole) {
          throw new ErrorDTO(
            ErrorCodes.NOT_AUTHORISED,
            'The user role does not allow automatic OIDC linking.'
          );
        }
        if (existingUserByName.oidcIssuer || existingUserByName.oidcSubject) {
          throw new ErrorDTO(
            ErrorCodes.GENERAL_ERROR,
            `User "${lookupName}" is already linked to another OIDC identity.`
          );
        }
        // Another login or a role change can happen after the name lookup.
        await userRepo.update({
          id: existingUserByName.id,
          role: LessThanOrEqual(maxRole),
          oidcIssuer: IsNull(),
          oidcSubject: IsNull()
        }, {oidcIssuer: issuer, oidcSubject: subject});
        user = await userRepo.findOneBy({id: existingUserByName.id, oidcIssuer: issuer, oidcSubject: subject});
        ObjectManagers.getInstance().SessionManager.invalidateSessionCache();
      } else if (Config.Users.oidc.autoCreateUser) {
        if (strict && await userRepo.findOneBy({name: matchedName})) {
          Logger.warn('[OIDCAuthService]', `Not creating user "${matchedName}": a user with this name exists and is not linked to this OIDC account`);
          throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'User is not linked to this OIDC account');
        }
        const rnd = crypto.randomBytes(16).toString('hex');
        const newUser: Omit<UserDTO, 'id'> = {
          name: matchedName,
          password: await PasswordHelper.cryptPasswordAsync(rnd),
          role: Config.Users.oidc.autoCreateUserRole ?? UserRoles.Guest,
          oidcIssuer: issuer,
          oidcSubject: subject
        };
        user = await ObjectManagers.getInstance().UserManager.createUser(newUser);
      }
    }

    if (!user) {
      throw new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND, 'User not found');
    }

    // cleanup
    delete req.session.oidc;
    return user;
  }

  private static profileClaim(value: unknown): string {
    return typeof value === 'string' ? value : '';
  }

  private static async getConfig(): Promise<client.Configuration> {
    if (this.configPromise) {
      return this.configPromise;
    }
    if (!Config.Users.oidc.enabled) {
      throw new Error('OIDC is not enabled');
    }
    const issuerUrl = Config.Users.oidc.issuerUrl;
    if (!issuerUrl) {
      throw new Error('OIDC issuerUrl is not configured');
    }
    this.configPromise = (async () => {
      const serverUrl = new URL(issuerUrl);
      const execute = serverUrl.protocol === 'http:' ? [client.allowInsecureRequests] : undefined;
      const clientSecret = Config.Users.oidc.clientSecret;
      const clientAuth = clientSecret
        ? client.ClientSecretPost(clientSecret)
        : client.None();

      return await client.discovery(
        serverUrl,
        Config.Users.oidc.clientId,
        clientSecret ? {client_secret: clientSecret} : undefined,
        clientAuth,
        execute ? {execute} : undefined
      );
    })();
    return this.configPromise;
  }
}
