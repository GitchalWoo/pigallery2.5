import {Request} from 'express';
import {SessionContext} from '../model/SessionContext';
import type {PersonalAccessTokenScope, TokenMeDTO} from '../../common/entities/PersonalAccessTokenDTO';

export type AuthMethod = 'session' | 'token' | 'sharing' | 'visitor' | 'cloudflare';

export interface RequestAuthContext {
  method: AuthMethod;
  session: SessionContext;
  scopes?: readonly PersonalAccessTokenScope[];
  token?: TokenMeDTO;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the global Express.Request needs the namespace
  namespace Express {
    interface Request {
      authContext?: RequestAuthContext;
    }
  }
}

export class RequestSession {
  public static setAuthContext(req: Request, authContext: RequestAuthContext): void {
    req.authContext = authContext;
  }

  public static getAuthContext(req: Request): RequestAuthContext | undefined {
    return req.authContext;
  }

  public static isTokenAuth(req: Request): boolean {
    return req.authContext?.method === 'token';
  }

  public static getToken(req: Request): TokenMeDTO | undefined {
    return req.authContext?.token;
  }

  /**
   * The context of the authenticated request (unified authContext or logged-in cookie session).
   * AuthenticationMWs.authenticate records authContext once per request; any handler that later
   * replaces req.session.context in the same request must also update it via setAuthContext().
   */
  public static getContext(req: Request): SessionContext {
    if (req.authContext?.session) {
      return req.authContext.session;
    }
    if (!req.session.context) {
      throw new Error('No session context, the request is not authenticated');
    }
    return req.session.context;
  }

  public static getOptionalContext(req: Request): SessionContext | undefined {
    return req.authContext?.session ?? req.session?.context;
  }
}
