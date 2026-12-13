import * as crypto from 'node:crypto';
import {NextFunction, Request, RequestHandler, Response} from 'express';

export interface SignedCookieSessionOptions {
  name: string;
  keys: string[];
  path?: string;
  httpOnly?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  secure?: boolean;
  expires?: Date;
}

/**
 * Single-cookie HMAC-SHA256 signed session middleware.
 *
 * Unlike `cookie-session` (which splits payload and `.sig` across two separate
 * cookies that browsers and CDP tools can update non-atomically under concurrent
 * requests), this stores `<base64url(json)>.<base64url(hmac)>` in a single cookie
 * so every Set-Cookie update is atomic.
 */
export class SignedCookieSession {
  public static middleware(options: SignedCookieSessionOptions): RequestHandler {
    if (!options.keys || options.keys.length === 0) {
      throw new Error('SignedCookieSession requires at least one signing key');
    }

    const name = options.name;
    const baseOptions: Omit<SignedCookieSessionOptions, 'name' | 'keys'> = {
      path: options.path ?? '/',
      httpOnly: options.httpOnly ?? true,
      sameSite: options.sameSite ?? 'lax',
      secure: options.secure,
    };

    return function signedCookieSession(req: Request, res: Response, next: NextFunction): void {
      let sess: Record<string, unknown> | false | undefined;
      let isNew = true;
      let initialEncoded: string | undefined;
      let needsResign = false;

      req.sessionOptions = {...baseOptions};

      const loadSession = (): Record<string, unknown> | null => {
        if (sess !== undefined) {
          return sess === false ? null : sess;
        }
        const raw = SignedCookieSession.readCookie(req.headers.cookie, name);
        if (raw) {
          const verified = SignedCookieSession.verifyAndDecode(name, raw, options.keys);
          if (verified) {
            isNew = false;
            initialEncoded = verified.encoded;
            needsResign = verified.keyIndex > 0;
            sess = verified.data;
            return sess;
          }
        }
        isNew = true;
        initialEncoded = undefined;
        needsResign = false;
        sess = {};
        return sess;
      };

      Object.defineProperty(req, 'session', {
        configurable: true,
        enumerable: true,
        get: loadSession,
        set(val: Record<string, unknown> | null | undefined) {
          if (val == null) {
            sess = false;
            return;
          }
          if (typeof val === 'object') {
            isNew = true;
            initialEncoded = undefined;
            needsResign = false;
            sess = {...val};
            return;
          }
          throw new Error('req.session can only be set as null or an object.');
        },
      });

      let saved = false;
      const saveSession = (): void => {
        if (saved || sess === undefined) {
          return;
        }
        saved = true;

        const isSecure = req.sessionOptions.secure !== undefined
          ? req.sessionOptions.secure
          : (req.secure || req.protocol === 'https');

        if (sess === false) {
          SignedCookieSession.writeCookie(res, name, '', {
            ...req.sessionOptions,
            secure: isSecure,
            expires: new Date(0),
          });
          return;
        }

        const isPopulated = Object.keys(sess).length > 0;
        const encoded = SignedCookieSession.encode(sess);
        const isChanged = isNew || needsResign || encoded !== initialEncoded;

        if ((!isNew || isPopulated) && isChanged) {
          if (!isPopulated) {
            SignedCookieSession.writeCookie(res, name, '', {
              ...req.sessionOptions,
              secure: isSecure,
              expires: new Date(0),
            });
          } else {
            const signedValue = SignedCookieSession.signValue(name, encoded, options.keys[0]);
            SignedCookieSession.writeCookie(res, name, signedValue, {
              ...req.sessionOptions,
              secure: isSecure,
            });
          }
        }
      };

      const origWriteHead = res.writeHead.bind(res);
      res.writeHead = ((...args: Parameters<Response['writeHead']>): ReturnType<Response['writeHead']> => {
        saveSession();
        return origWriteHead(...args);
      }) as Response['writeHead'];

      next();
    };
  }

  public static signValue(name: string, encodedPayload: string, key: string): string {
    const sig = SignedCookieSession.computeHmac(name + '=' + encodedPayload, key);
    return encodedPayload + '.' + sig;
  }

  public static verifyAndDecode(
    name: string,
    rawValue: string,
    keys: string[]
  ): { data: Record<string, unknown>; encoded: string; keyIndex: number } | null {
    const dotIndex = rawValue.indexOf('.');
    if (dotIndex <= 0 || dotIndex !== rawValue.lastIndexOf('.')) {
      return null;
    }
    const encoded = rawValue.slice(0, dotIndex);
    const providedSig = rawValue.slice(dotIndex + 1);
    if (!providedSig) {
      return null;
    }
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const dataToSign = name + '=' + encoded;

    let keyIndex = -1;
    for (let i = 0; i < keys.length; i++) {
      const expectedSig = SignedCookieSession.computeHmac(dataToSign, keys[i]);
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      if (expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        keyIndex = i;
        break;
      }
    }
    if (keyIndex < 0) {
      return null;
    }

    try {
      const json = Buffer.from(encoded, 'base64url').toString('utf8');
      const parsed: unknown = JSON.parse(json);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null;
      }
      return {data: parsed as Record<string, unknown>, encoded, keyIndex};
    } catch {
      return null;
    }
  }

  private static computeHmac(data: string, key: string): string {
    return crypto.createHmac('sha256', key).update(data).digest('base64url');
  }

  private static encode(data: Record<string, unknown>): string {
    return Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  }

  private static readCookie(cookieHeader: string | undefined, name: string): string | null {
    if (!cookieHeader) {
      return null;
    }
    const prefix = name + '=';
    for (const part of cookieHeader.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        let value = trimmed.slice(prefix.length);
        if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
          value = value.slice(1, -1);
        }
        return value;
      }
    }
    return null;
  }

  private static writeCookie(
    res: Response,
    name: string,
    value: string,
    opts: Omit<SignedCookieSessionOptions, 'name' | 'keys'>
  ): void {
    let header = name + '=' + value;
    header += '; path=' + (opts.path ?? '/');
    if (opts.expires) {
      header += '; expires=' + opts.expires.toUTCString();
    }
    if (opts.sameSite) {
      header += '; samesite=' + opts.sameSite;
    }
    if (opts.secure) {
      header += '; secure';
    }
    if (opts.httpOnly !== false) {
      header += '; httponly';
    }

    const existing = res.getHeader('Set-Cookie');
    const headers: string[] = Array.isArray(existing)
      ? existing.map(String)
      : existing
        ? [String(existing)]
        : [];
    const prefix = name + '=';
    const filtered = headers.filter((h) => !h.startsWith(prefix));
    filtered.push(header);
    res.setHeader('Set-Cookie', filtered);
  }
}
