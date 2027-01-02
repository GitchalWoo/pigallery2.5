import * as http from 'node:http';
import * as crypto from 'node:crypto';

export interface MockCloudflareClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  email?: string;
  type?: string;
  common_name?: string;
  exp?: number;
  nbf?: number;
  iat?: number;
  [key: string]: unknown;
}

interface KeyEntry {
  kid: string;
  privateKey: crypto.KeyObject;
  publicJwk: Record<string, unknown>;
}

/**
 * Local in-process mock of Cloudflare Access's `/cdn-cgi/access/certs` JWKS endpoint
 * and RS256 application-token signer for deterministic unit and integration tests.
 */
export class MockCloudflareAccessServer {
  private server: http.Server | null = null;
  private port = 0;
  private keys: KeyEntry[] = [];
  private activeKeyIndex = 0;
  public jwksFetchCount = 0;
  public outageStatus: number | null = null;

  constructor() {
    this.keys.push(this.generateKey('cf-key-1'));
  }

  private generateKey(kid: string): KeyEntry {
    const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const publicJwk = {
      ...publicKey.export({format: 'jwk'}),
      kid,
      use: 'sig',
      alg: 'RS256',
    };
    return {kid, privateKey, publicJwk};
  }

  public getIssuerUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  public getActiveKid(): string {
    return this.keys[this.activeKeyIndex].kid;
  }

  /**
   * Generates a new RSA signing key and adds it to the published JWKS (simulating Cloudflare key rotation).
   */
  public rotateKey(newKid = `cf-key-${this.keys.length + 1}`): string {
    const entry = this.generateKey(newKid);
    this.keys.push(entry);
    this.activeKeyIndex = this.keys.length - 1;
    return newKid;
  }

  /**
   * Signs a JWT with the active RSA key (or a custom algorithm/kid for negative security tests).
   */
  public signJwt(
    claims: MockCloudflareClaims = {},
    options: {
      alg?: 'RS256' | 'PS256' | 'HS256';
      kid?: string;
      tamperSignature?: boolean;
    } = {}
  ): string {
    const active = this.keys[this.activeKeyIndex];
    const alg = options.alg ?? 'RS256';
    const kid = options.kid ?? active.kid;
    const now = Math.floor(Date.now() / 1000);

    const header = Buffer.from(JSON.stringify({alg, typ: 'JWT', kid})).toString('base64url');
    const payloadObj: Record<string, unknown> = {
      iss: this.getIssuerUrl(),
      aud: ['test-aud-tag'],
      sub: 'cf-sub-default',
      email: 'user@example.com',
      type: 'app',
      iat: now,
      nbf: now - 5,
      exp: now + 3600,
      ...claims,
    };
    // Allow tests to explicitly delete default claims by passing undefined
    for (const [k, v] of Object.entries(claims)) {
      if (v === undefined) {
        delete payloadObj[k];
      }
    }
    const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const signingInput = `${header}.${payload}`;

    let sig: string;
    if (alg === 'HS256') {
      sig = crypto.createHmac('sha256', 'hs256-secret').update(signingInput).digest('base64url');
    } else if (alg === 'PS256') {
      sig = crypto.sign('sha256', Buffer.from(signingInput), {
        key: active.privateKey,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
      }).toString('base64url');
    } else {
      sig = crypto.sign('sha256', Buffer.from(signingInput), active.privateKey).toString('base64url');
    }

    if (options.tamperSignature) {
      sig = sig.slice(0, -4) + (sig.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    }
    return `${signingInput}.${sig}`;
  }

  public async start(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', this.getIssuerUrl());
        if (url.pathname === '/cdn-cgi/access/certs') {
          this.jwksFetchCount++;
          if (this.outageStatus !== null) {
            res.statusCode = this.outageStatus;
            res.end('Service Unavailable');
            return;
          }
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({keys: this.keys.map(k => k.publicJwk)}));
          return;
        }
        res.statusCode = 404;
        res.end('Not Found');
      });

      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (typeof addr === 'object' && addr !== null) {
          this.port = addr.port;
          resolve(this.getIssuerUrl());
        } else {
          reject(new Error('Failed to obtain mock Cloudflare Access port'));
        }
      });
      this.server.on('error', reject);
    });
  }

  public async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server) {
        return resolve();
      }
      this.server.close((err) => {
        if (err) {
          return reject(err);
        }
        this.server = null;
        resolve();
      });
    });
  }
}
