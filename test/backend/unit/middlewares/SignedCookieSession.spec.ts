import {expect} from 'chai';
import express from 'express';
import {request} from 'chai-http';
import {SignedCookieSession} from '../../../../src/backend/middlewares/SignedCookieSession';

describe('SignedCookieSession', () => {
  const COOKIE_NAME = 'test-session';

  const createApp = (keys: string[]) => {
    const app = express();
    app.use(express.json());
    app.use(SignedCookieSession.middleware({
      name: COOKIE_NAME,
      keys,
      httpOnly: true,
      sameSite: 'lax',
    }));

    app.post('/set', (req, res) => {
      const body = req.body as {user?: string; rememberMe?: boolean};
      (req.session as Record<string, unknown>)['user'] = body.user ?? 'admin';
      if (body.rememberMe) {
        req.sessionOptions.expires = new Date(Date.now() + 60_000);
      }
      res.json({ok: true});
    });

    app.get('/read', (req, res) => {
      res.json({user: (req.session as Record<string, unknown>)['user'] ?? null});
    });

    app.post('/visitor', (req, res) => {
      Object.defineProperty(req.session, 'context', {
        value: {visitor: true},
        configurable: true,
        writable: true,
        enumerable: false,
      });
      res.json({ok: true});
    });

    app.post('/clear-keys', (req, res) => {
      delete (req.session as Record<string, unknown>)['user'];
      res.json({ok: true});
    });

    app.post('/unset', (req, res) => {
      (req as unknown as {session: null}).session = null;
      res.json({ok: true});
    });

    return app;
  };

  const getSetCookies = (res: {headers: Record<string, unknown>}): string[] => {
    const raw = res.headers['set-cookie'];
    if (!raw) {
      return [];
    }
    return Array.isArray(raw) ? raw.map(String) : [String(raw)];
  };

  it('stores payload and HMAC in a single cookie without a .sig companion cookie', async () => {
    const app = createApp(['secret-1']);
    const setRes = await request.execute(app).post('/set').send({user: 'alice', rememberMe: true});
    expect(setRes.status).to.equal(200);
    const cookies = getSetCookies(setRes);
    expect(cookies).to.have.length(1);
    expect(cookies[0]).to.match(/^test-session=[^.;]+\.[^.;]+;/);
    expect(cookies[0]).to.match(/;\s*path=\//i);
    expect(cookies[0]).to.match(/;\s*expires=/i);
    expect(cookies[0]).to.match(/;\s*samesite=lax/i);
    expect(cookies[0]).to.match(/;\s*httponly/i);
    expect(cookies.some(c => c.startsWith(COOKIE_NAME + '.sig='))).to.be.false;

    const cookiePair = cookies[0].split(';')[0];
    const readRes = await request.execute(app).get('/read').set('Cookie', cookiePair);
    expect(readRes.status).to.equal(200);
    expect(readRes.body).to.deep.equal({user: 'alice'});
    // Unchanged session must not emit any Set-Cookie header
    expect(getSetCookies(readRes)).to.deep.equal([]);
  });

  it('rejects tampered cookies without emitting a .sig deletion header', async () => {
    const app = createApp(['secret-1']);
    const setRes = await request.execute(app).post('/set').send({user: 'alice'});
    const cookiePair = getSetCookies(setRes)[0].split(';')[0];
    const [payload, sig] = cookiePair.slice((COOKIE_NAME + '=').length).split('.');

    // Tamper signature
    const badSig = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
    const tamperedSigRes = await request.execute(app).get('/read').set('Cookie', `${COOKIE_NAME}=${payload}.${badSig}`);
    expect(tamperedSigRes.body).to.deep.equal({user: null});
    expect(getSetCookies(tamperedSigRes)).to.deep.equal([]);

    // Tamper payload
    const forgedPayload = Buffer.from(JSON.stringify({user: 'mallory'}), 'utf8').toString('base64url');
    const tamperedPayloadRes = await request.execute(app).get('/read').set('Cookie', `${COOKIE_NAME}=${forgedPayload}.${sig}`);
    expect(tamperedPayloadRes.body).to.deep.equal({user: null});
    expect(getSetCookies(tamperedPayloadRes)).to.deep.equal([]);

    // Legacy split cookie without dot separator
    const legacyRes = await request.execute(app).get('/read').set('Cookie', `${COOKIE_NAME}=${payload}; ${COOKIE_NAME}.sig=old`);
    expect(legacyRes.body).to.deep.equal({user: null});
    expect(getSetCookies(legacyRes)).to.deep.equal([]);
  });

  // Middleware-level cookie re-signing only; SessionManager.getSessionStamp currently derives
  // the app session stamp from all configured sessionSecret keys joined together.
  it('verifies cookies signed with rotated keys and re-signs them with the primary key', async () => {
    const oldApp = createApp(['old-secret']);
    const setRes = await request.execute(oldApp).post('/set').send({user: 'bob'});
    const oldCookiePair = getSetCookies(setRes)[0].split(';')[0];

    const rotatedApp = createApp(['new-secret', 'old-secret']);
    const readRes = await request.execute(rotatedApp).get('/read').set('Cookie', oldCookiePair);
    expect(readRes.body).to.deep.equal({user: 'bob'});
    const reSigned = getSetCookies(readRes);
    expect(reSigned).to.have.length(1);
    expect(reSigned[0].split(';')[0]).to.not.equal(oldCookiePair);

    // Re-signed cookie is now valid with only the new key
    const newOnlyApp = createApp(['new-secret']);
    const verifyRes = await request.execute(newOnlyApp).get('/read').set('Cookie', reSigned[0].split(';')[0]);
    expect(verifyRes.body).to.deep.equal({user: 'bob'});
    expect(getSetCookies(verifyRes)).to.deep.equal([]);
  });

  it('clears the cookie when all keys are deleted or session is set to null', async () => {
    const app = createApp(['secret-1']);
    const setRes = await request.execute(app).post('/set').send({user: 'carol'});
    const cookiePair = getSetCookies(setRes)[0].split(';')[0];

    const clearedRes = await request.execute(app).post('/clear-keys').set('Cookie', cookiePair);
    const clearedCookies = getSetCookies(clearedRes);
    expect(clearedCookies).to.have.length(1);
    expect(clearedCookies[0]).to.match(/^test-session=;\s*path=\/;\s*expires=Thu, 01 Jan 1970 00:00:00 GMT/i);

    const unsetRes = await request.execute(app).post('/unset').set('Cookie', cookiePair);
    const unsetCookies = getSetCookies(unsetRes);
    expect(unsetCookies).to.have.length(1);
    expect(unsetCookies[0]).to.match(/^test-session=;\s*path=\/;\s*expires=Thu, 01 Jan 1970 00:00:00 GMT/i);
  });

  it('does not set a cookie for non-enumerable visitor properties', async () => {
    const app = createApp(['secret-1']);
    const res = await request.execute(app).post('/visitor');
    expect(res.status).to.equal(200);
    expect(getSetCookies(res)).to.deep.equal([]);
  });
});
