# Cloudflare Access SSO Setup

PiGallery2.5 can authenticate external requests arriving through a Cloudflare Tunnel using signed Cloudflare Access JWT assertions (`Cf-Access-Jwt-Assertion`) while keeping local LAN authentication (username/password, OIDC, Personal Access Tokens, and optional login) completely independent.

## How It Works

- **LAN requests** (socket peer IP outside `Users.cloudflareAccess.tunnelPeerIps`) use normal PiGallery authentication even when Cloudflare or the internet is unreachable. Unexpected `Cf-Access-Jwt-Assertion` headers on LAN are rejected (`403`), and copied external session cookies are discarded.
- **Tunnel requests** (socket peer IP inside `Users.cloudflareAccess.tunnelPeerIps`) must match `Users.cloudflareAccess.externalHostname` and carry a single valid `RS256` `Cf-Access-Jwt-Assertion` JWT signed by your Cloudflare Access team keys (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`).
- **Identity mapping**: each Cloudflare Access JWT `sub` claim is mapped explicitly in server configuration (`Users.cloudflareAccess.userMappings`) to both a local `userId` and `username`. Multiple subjects (for example, your GitHub login and your Microsoft login) can map to the same local PiGallery account.
- **Fail-closed behavior**:
  - Missing, malformed, expired, wrong-issuer, wrong-audience, duplicate, or service-token JWTs answer `401`.
  - Valid JWTs with no matching `(subject -> userId, username)` mapping answer `403` without disclosing local accounts.
  - Temporary JWKS outages answer `503` on the tunnel route while LAN continues working.

## 1. Configure Cloudflare Zero Trust

1. Create a **Cloudflare Tunnel** (`cloudflared`) pointing your public hostname (e.g. `https://photos.example.com`) to PiGallery (e.g. `http://pigallery:8080`).
2. Enable **Protect with Access** (`originRequest.access.required: true`) on the tunnel ingress rule with your team name and application AUD tag for defense-in-depth.
3. In Cloudflare Zero Trust -> **Access -> Applications**, create a **Self-hosted** application for `photos.example.com`:
   - Attach your Identity Providers (e.g. GitHub and/or Microsoft).
   - Add an Access policy allowing the intended users.
   - Note the **Application Audience (AUD) Tag** and your **Team Domain** (`https://<team>.cloudflareaccess.com`).

## 2. Separate Tunnel Traffic from LAN Traffic

PiGallery classifies tunnel traffic using **`req.socket.remoteAddress`** matched against `Users.cloudflareAccess.tunnelPeerIps` — completely independent of `Server.trustProxy` and `X-Forwarded-For`:

- Give `cloudflared` a distinct peer IP (for example, a dedicated Docker container IP like `10.89.0.15` on your bridge network, distinct from any LAN reverse proxy).
- Also set `Server.trustProxy` to trust `cloudflared` (and any LAN reverse proxy you use) so `X-Forwarded-Proto: https` and `HTTPSecurity` origin checks work properly for HTTPS traffic.
- If you use split-horizon DNS (`photos.example.com` resolving locally on LAN), keep `tunnelPeerIps` restricted to `cloudflared`'s IP so LAN clients hitting `photos.example.com` directly are still classified as LAN and receive normal local login.

## 3. Find Your Cloudflare Subject (`sub`)

Sign in through Cloudflare Access on your public hostname and open:

```text
https://<team>.cloudflareaccess.com/cdn-cgi/access/get-identity
```

Record the `user_uuid` (this matches the JWT `sub` claim). If you use multiple providers with different emails (for example, GitHub and Microsoft), sign in with each provider and record each `sub` value you want to map.

## 4. Configure PiGallery (`config.json` or Admin Settings)

```json
{
  "Server": {
    "trustProxy": "10.89.0.15"
  },
  "Users": {
    "authenticationRequired": true,
    "cloudflareAccess": {
      "enabled": true,
      "logoutRedirect": true,
      "teamDomain": "https://myteam.cloudflareaccess.com",
      "audTag": "your-application-audience-tag",
      "externalHostname": "photos.example.com",
      "tunnelPeerIps": [
        "10.89.0.15"
      ],
      "userMappings": [
        {
          "subject": "cloudflare-uuid-github",
          "userId": 1,
          "username": "admin"
        },
        {
          "subject": "cloudflare-uuid-microsoft",
          "userId": 1,
          "username": "admin"
        }
      ]
    }
  }
}
```

### Configuration Notes

- **`userId` and `username` are both verified**: if a mapped user is deleted and another account is later created with the same name or ID, access is denied until the mapping is updated.
- **Privilege protection**: an `Admin` cannot add or edit mappings targeting a `Developer` user, nor alter Cloudflare trust settings (`enabled`, `teamDomain`, `audTag`, `externalHostname`, `tunnelPeerIps`) while a `Developer` user is mapped.
- **Health checks**: `GET /heartbeat` stays reachable on both LAN and tunnel routes without a JWT.
- **Alternate auth on tunnel**: password login (`POST /pgapi/user/login`), OIDC (`/pgapi/auth/oidc/*`), share login (`POST /pgapi/share/login`), and Bearer Personal Access Tokens are blocked on the Cloudflare Access tunnel route and remain available on LAN.

## 5. Logout and Cache Isolation

- **Explicit logout**: clicking **Sign out of Cloudflare Access** clears the PiGallery session (`POST /pgapi/user/logout` with `Clear-Site-Data: "cache"`) and then redirects to `/cdn-cgi/access/logout`. Because Cloudflare's logout endpoint ends your Access session across all applications in that Access organization, automatic error handling never triggers this redirect.
- **Account switching & thumbnails**: external media/thumbnails served under a Cloudflare Access session use `Cache-Control: private, no-cache` (ETag revalidation), and identity switches emit `Clear-Site-Data: "cache"` and rotate the CSRF token.
- **Recovery**: because password login is disabled on the public Cloudflare route, keep LAN or VPN access available to update `config.json` or Admin settings if your Cloudflare `sub` changes (for example, if a user is deleted and recreated in Cloudflare Zero Trust).
