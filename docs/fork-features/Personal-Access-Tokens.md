# Personal Access Tokens (FI6)

Personal access tokens let an automation client or AI agent authenticate with PiGallery 2.5 using an expiring, scoped HTTP Bearer credential instead of a browser password or session cookie.

## Managing tokens

- **My profile → Personal access tokens** (`/profile`, linked above **Logout** in the gallery menu for signed-in local and OIDC accounts):
  - Create a token with a name, preset (**Read only** by default, or **Album curator** when the account can create albums) and required expiry (1 hour, 24 hours, 7, 30, 60 or 90 days; default 30 days). Each account can hold up to 50 active tokens.
  - Copy the secret once immediately after creation or rotation. The server stores only its SHA-256 digest and returns the secret with `Cache-Control: no-store`.
  - Inspect effective permissions, expiry and last-use timestamps, rotate tokens (immediate invalidation by default, or an optional handover of up to 24 hours capped at the original expiry; rotation keeps the original expiry), and revoke tokens.
- **Administration → Users → Personal access tokens** (`/admin`):
  - Lists owner, token name and expiration date for active tokens, with confirmation-gated revocation.

## Presets and scopes

| Scope | Read only | Album curator | Allowed operations |
| --- | --- | --- | --- |
| `gallery:read` | Yes | Yes | Directory listings, search and autocomplete |
| `gallery:preview` | Yes | Yes | Photo/video thumbnails, resized previews and icons |
| `albums:read` | If permitted | Yes | List albums and their saved search queries |
| `albums:create` | No | Yes | Create a saved search with `PUT /pgapi/albums/saved-searches` |

Every other endpoint (original photos/videos, best-fit videos/GPX, ZIP downloads, random image, uploads, album deletion, sharing, jobs, extensions, user/token management and administration) is denied (`403`) for Bearer tokens.

Effective scopes, role checks, media allow/block lists and directory restrictions are re-evaluated on every request. Demoting an account permanently prunes lost scopes from its existing tokens so a later promotion does not silently restore them. Revoking a token ends both its active secret and any handover secret immediately. Changing an account's password or deleting the account revokes all of its tokens.

> **OIDC accounts:** Disabling a user in an external OIDC provider does not automatically revoke their existing personal access tokens. Revoke them in **Administration → Users → Personal access tokens** or wait for them to expire.
>
> **Session security & audit logging:** Token creation and rotation require an active signed-in browser session protected by CSRF and Origin checks (step-up re-authentication / recent-login checks are not currently required; revoke compromised tokens from **My profile** or **Administration**, or change your password to revoke all of your tokens). Token creation, rotation, revocation, admin revocation, and role-change scope pruning are logged via `Logger.info` with actor, owner, token ID, name, and preset, without ever logging secrets.

## Deployment requirements

- **HTTPS and reverse proxies:** Bearer authentication requires HTTPS (`req.secure` or `X-Forwarded-Proto: https`) for all non-loopback clients; local loopback (`127.0.0.1` / `::1`) is accepted over HTTP for local development and testing. When TLS terminates at a reverse proxy (nginx, Traefik, Caddy), configure `Server.trustProxy` (for example `"uniquelocal"` or the proxy hop count) so PiGallery 2.5 trusts `X-Forwarded-Proto` and client IP headers; otherwise Bearer requests will be rejected with `401 HTTPS is required`.
- **Rate limiting:** Bearer requests share the general per-IP rate limiter (`600` requests per minute, even when optional login is enabled). Agents should honor the `Retry-After` response header on `429` responses, and `Server.trustProxy` should be set behind a reverse proxy so clients are not grouped under the proxy's IP.

## Example agent workflow (Album curator)

The example below assumes PiGallery 2.5 is reachable over HTTPS at `https://gallery.example.com` with the default API prefix `/pgapi`, and that an Admin created an **Album curator** token stored in `$PAT`.

### 1. Inspect token identity and effective scopes

```bash
curl -fsS \
  -H "Authorization: Bearer $PAT" \
  https://gallery.example.com/pgapi/token/me
```

Returns the token's `id`, `name`, current effective `scopes` and `expiresAt` timestamp.

### 2. Search photos and inspect candidates

Build a JSON search query (for example, `AND` (`1`) of `date` (`10`) in 2025 and `rating` (`12`) of 4 stars or higher) and URL-encode it:

```bash
QUERY='{"type":1,"list":[{"type":10,"min":1735689600000,"max":1767139200000},{"type":12,"min":4}]}'
ENCODED=$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "$QUERY")

curl -fsS \
  -H "Authorization: Bearer $PAT" \
  "https://gallery.example.com/pgapi/search/${ENCODED}"
```

### 3. Fetch a resized preview (never originals)

```bash
curl -fsS \
  -H "Authorization: Bearer $PAT" \
  -o preview.jpg \
  "https://gallery.example.com/pgapi/gallery/content/2025/photo.jpg/240"
```

### 4. Check existing albums for duplicates

```bash
curl -fsS \
  -H "Authorization: Bearer $PAT" \
  https://gallery.example.com/pgapi/albums
```

### 5. Save the dynamic album (idempotent on retry)

```bash
curl -fsS -X PUT \
  -H "Authorization: Bearer $PAT" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Favourites of 2025\",\"searchQuery\":${QUERY}}" \
  https://gallery.example.com/pgapi/albums/saved-searches
```

- Retrying the same `name` and `searchQuery` (including concurrent retries or case-only name differences) succeeds without creating a duplicate album.
- Sending the same `name` with a different `searchQuery` returns `409 Conflict` without modifying the existing album.
- Albums are shared with other album readers, while each viewer's existing media and directory restrictions still apply.
- Revoking the token leaves the saved album intact and causes subsequent Bearer requests to return `401`.
