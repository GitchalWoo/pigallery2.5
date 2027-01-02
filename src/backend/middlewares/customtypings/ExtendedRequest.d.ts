
import {LoginCredential} from '../../../common/entities/LoginCredential';
import {SessionContext} from '../../model/SessionContext';
import {DirectoryAccessTypes} from '../../model/DirectoryAccess';
import type {
  CloudflareAccessRequestContext,
  CloudflareExternalAuthSession,
} from '../user/CloudflareAccessAuthService';

declare global {
  namespace Express {
    interface Request {
      // sending data between middlewares. Next middleware will expect the output of the previous one in this field.
      resultPipe?: unknown;
      // set by AuthenticationMWs.authoriseDirectory
      directoryAccess?: DirectoryAccessTypes;
      // set by CloudflareAccessMWs.enforce on tunnel requests
      cloudflareAccess?: CloudflareAccessRequestContext;
      body?: {
        loginCredential?: LoginCredential;
      };
      locale?: string;
      // Stored in the session cookie. Travels to the client side
      session: {
        context?: SessionContext;
        rememberMe?: boolean;
        expires?: number;
        csrfSecret?: string;
        // see SessionManager.getSessionStamp
        stamp?: string | null;
        externalAuth?: CloudflareExternalAuthSession;
        oidc?: {
          state: string;
          verifier: string;
        }
      };
      sessionOptions: {
        path?: string;
        httpOnly?: boolean;
        sameSite?: 'lax' | 'strict' | 'none';
        secure?: boolean;
        expires?: Date;
      };
    }

    interface Response {
      tpl?: Record<string, unknown>;
    }

  }
}


