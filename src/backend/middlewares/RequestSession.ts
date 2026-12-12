import {Request} from 'express';
import {SessionContext} from '../model/SessionContext';
import type {TokenMeDTO} from '../../common/entities/PersonalAccessTokenDTO';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the global Express.Request needs the namespace
  namespace Express {
    interface Request {
      patContext?: SessionContext;
      personalAccessToken?: TokenMeDTO;
    }
  }
}

export class RequestSession {
  /**
   * The context of the authenticated request (request-only PAT context or logged-in session).
   * AuthenticationMWs.authenticate sets it, so a route that authenticates always has it.
   */
  public static getContext(req: Request): SessionContext {
    if (req.patContext) {
      return req.patContext;
    }
    if (!req.session.context) {
      throw new Error('No session context, the request is not authenticated');
    }
    return req.session.context;
  }

  public static getOptionalContext(req: Request): SessionContext | undefined {
    return req.patContext ?? req.session?.context;
  }
}
