# Personal Access Tokens Plan

**2026-12-12 · FI6 · Implemented**

Fork feature based on `fe3690f9`. See [Personal-Access-Tokens.md](Personal-Access-Tokens.md) for usage and the complete agent workflow.

## Objective

Give an agent its own expiring credential. The first use case is an **album curator**. It tries several searches, inspects the results, checks existing albums for duplicates and saves the best query as a dynamic album.

For example, the agent could start with photos taken in 2025, narrow the search to those rated four stars or higher, then save **Favourites of 2025**. Newly indexed matches join the album automatically. Revoking the token leaves the album intact.

## Where to manage tokens

| Screen | Available actions |
| --- | --- |
| **My profile → Personal access tokens** | Name a token, select a preset and expiry, copy the secret once, see permissions, expiry and last use, rotate or revoke your own tokens. |
| **Administration → Personal access tokens** | List owner, token name and expiration date. Revoke a token after confirmation. |

Add **My profile** above **Logout** in the gallery menu for signed-in local and OIDC accounts. Visitors and share guests have no token controls. Administrators create their own tokens through the same profile. The administration screen has no policy settings, secret display, editing or issuance on someone else's behalf.

## First release

Default to **Read only**. Offer **Album curator** only when the owner can create albums. Enforce the same checks on the server.

| Scope | Read only | Album curator | Allowed operation |
| --- | --- | --- | --- |
| `gallery:read` | Yes | Yes | Browse directories and metadata, search and autocomplete |
| `gallery:preview` | Yes | Yes | Read thumbnails and resized previews |
| `albums:read` | If permitted | Yes | List albums and their saved queries |
| `albums:create` | No | Yes | Create a saved search with `PUT /albums/saved-searches` |

**The token is personal. Albums are shared.** [AlbumRouter](../../src/backend/routes/AlbumRouter.ts) requires Admin or higher for creation. Keep that rule. Explain before issuance that album names and queries are visible to other album readers. Each viewer's existing media restrictions still apply. Warn that search results may include GPS coordinates and face names.

Validate the saved query using the same rules as search. For agent requests, a retry with the same name and query should succeed without creating a duplicate. Reject a conflicting name without changing the existing album. Keep the existing browser workflow unchanged.

## Authentication and lifecycle

- Accept [HTTP Bearer authentication](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1) over HTTPS. Expose `GET /token/me` under the configured API prefix for the token's name, effective scopes and expiry. Never accept secrets in URLs or log them.
- Generate 32 random bytes per secret and store only a SHA-256 digest alongside the owner, token ID, name, scopes and lifecycle timestamps. Return the secret once with `Cache-Control: no-store`. Keep it out of browser storage.
- Require expiry. Proposed choices are 1 hour, 24 hours, 7, 30, 60 or 90 days, with **30 days** selected by default. Usage never extends expiry.
- Rotate to a new secret with the same permissions. Invalidate the old secret immediately by default. Allow an optional handover of up to 24 hours, capped at its original expiry. Revocation ends both credentials immediately. Revoke on password change or account deletion.
- Recheck the token and owner's current permissions, media filters and directory restrictions on every request. Apply rate limits. Return `401` for invalid, expired or revoked tokens and `403` for denied operations. Never fall back to a cookie, share or visitor identity.
- Require a signed-in browser session for token management and preserve CSRF and origin checks on writes. Bearer requests must never establish a browser session or manage tokens.

## Implementation order

1. **Storage and authentication.** Register the entity in `SQLConnection`. Extend [DatabaseMigrations](../../src/backend/model/database/DatabaseMigrations.ts) from schema 46 and chain earlier upgrades through it. Build a request-only context through `SessionManager`. Deny every operation until explicitly allowed.
2. **Search and album creation.** Apply scopes to individual handlers in [GalleryRouter](../../src/backend/routes/GalleryRouter.ts) and `AlbumRouter`. Directory listings and originals share a URL prefix. Exclude originals, ZIP, random and best-fit routes, uploads, album deletion, sharing, jobs, extensions and administration.
3. **Profile and administration.** Add a lazy profile route in `app.routing.ts` and `PublicRouter`, link it from `FrameComponent`, and add the admin list. Use signals for async state and sync all locales. Document one complete agent workflow.

## Exit checks

- **Mocha on SQLite and MariaDB** — test fresh installs and upgrades preserving users, shares and albums. Cover expiry and rotation boundaries, cross-user access, role changes, optional login, mixed credentials, CSRF, log redaction and denied routes. Extend [ProjectionLeak](../../test/backend/integration/routers/ProjectionLeak.spec.ts) coverage for search, previews and album covers.
- **Vitest and Cypress in Chrome** — verify profile visibility, one-time secret display, both presets, rotation and the limited admin controls. Confirm a second user cannot manage the owner's tokens.
- **Container** — on `pigallery25-test` with read-only media, search, preview and save an album, retry once, verify another viewer's filtered results, revoke from administration and confirm the next request returns `401`.
- **Before pushing** — run `npm run verify`.
