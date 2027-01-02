# Fork Packs: Hardening and Stack Catch-Up

Plan of 2026-11-28 for the work after the upstream port queue (P01–P17) was emptied. It has two parts:

- **FI packs**: the [Fork-Inclusions](Fork-Inclusions.md) candidates that still need work.
- **S packs**: the parts of the upstream stack PRs (#1220–#1303) that the fork skipped but can still use. S0 (strict TypeScript) was added later the same day with first priority.
- **U packs**: upstream fixes the fork missed because they sat in skipped commits, found by an audit on 2026-11-28 (below). The ledger had marked them **Obsolete / Skipped**; the commits listed here are now **Planned** there.
- **G packs**: guardrails for AI agents and CI, from an assessment on 2026-11-29 of current agent-engineering advice (tooling, lint, agent permissions) against this repository. Only the items that fit a single-package fork that ports from upstream were kept; the rest are recorded as decisions below.

The workflow is the one in [Upstream-Porting.md](Upstream-Porting.md): one branch per pack (`fork/<pack>-<topic>` for FI, G, UX and T packs, `port/upstream-<pack>-<topic>` for S packs), an impact report and user approval before code changes, Mocha on SQLite and MariaDB for backend changes, Vitest for frontend changes, Cypress where the UI changes, `ng lint` with 0 errors, and container verification for runtime or Docker changes. Packs done one after another may go into **one PR to `master`** (CI only runs on PRs to `master`). Upstream commits used in an S pack get `cherry-pick -x` or an `adapted from` trailer, and the ledger row moves to **Ported**.

---

## Maintenance priorities

Updated 2027-01-02 after the upstream `v4.0.0` survey (`0d5bafd2`), combining the [dependency audit](Dependency-Audit.md), [deterministic test plan](Deterministic-Checks.md) and [upstream port queue](Upstream-Port-Packs.md). Each item should ship with regression coverage in its own PR.

**Recently completed:** Fork P0 audit fixes ([PR #113](https://github.com/GitchalWoo/pigallery2.5/pull/113)), **P22** settings protection ([PR #117](https://github.com/GitchalWoo/pigallery2.5/pull/117)), and `minimatch` / `glob` / `ws` security advisories ([PR #119](https://github.com/GitchalWoo/pigallery2.5/pull/119) — 0 open Dependabot alerts, 0 `npm audit` findings).

| Order | Work | Why now |
| --- | --- | --- |
| 1 | P25 · Security & access-control hardening | Fix GPX popup XSS (`GHSA-mm2c-wvwj-2g5g`), folder sharing leak, server-side `.pg2conf` exposure, unsandboxed gallery file serving, OIDC strict verified-email linking, user-create field allowlist, person star-only updates, and login timing. |
| 2 | P26 · Search & allow/block list hardening | Pre-check `SOME_OF` size DoS, handle `*`/`?` and trailing slashes in directory lists, support `SOME_OF` in block queries (with `#1438` media-type search), hide square photos on blocked orientation, fail closed to empty gallery on broken/empty-bracket lists, and notify admins at startup. |
| 3 | P23 · Large listings | Reduce synchronous disk access and preserve the browser cache. |
| 4 | P24 · Listing serialization | Reduce CPU work while preserving compatibility with existing cached responses. |
| 5 | P27 · Performance, reliability & backend follow-ups | Faster folder covers (`#1470`), raise default `maxMediaResult` to 25,000, parallel thumbnail conversion (`#1427`), `TempFolderCleaningJob` `ENOENT` guard, no-auth SMTP transport, log-file whitespace constraint, always-on `smartSubsample`, midnight test fix, and nginx thumbnail rate-limit exemption. |
| 6 | P28 · Media metadata, face thumbnails & indexing folder | Face thumbnail eligibility (`#1483`, schema migration 48 → 49), video UTC offset (`#1268`), videos with GPS on map (`#1346`), and `IndexingJob` folder option (`#1509` via `SafePath`). |
| 7 | P29 · Frontend display polish | High-DPI (`devicePixelRatio`) thumbnails (`#1216`), lightbox photo preloading (`#1512`), and uniform folder tile sizing (`#1517`). |
| 8 | Fork guardrails | Extend deterministic checks across the build, runtime image and dependency tree ([Deterministic-Checks.md](Deterministic-Checks.md)). Keep registry-dependent checks separate. |
| 9 | T11 · Strict config loading in `typeconfig` | Close Techdebt B10/B11 at the source (upstream PR to `bpatrik/typeconfig` or temporary `patch-package` patch) plus the `#1471` `Config.ts` `pre.saveSync` startup guard, without calling private `__*` internals. |
| 10 | Remaining dependency modernization | Evaluate `better-sqlite3` 13, `leaflet.markercluster` 2 and `ffprobe-static` separately, then retire redundant overrides and workarounds with evidence ([Dependency-Audit.md](Dependency-Audit.md)). |

P20, P21 (`#1458`, `ab918f63`, `#1510`), optional UI/locale candidates (`#1474` map, `#1475` local filters, `#1477` Czech), and the extension series remain deferred. Major library changes stay split out so they can be measured and rolled back independently of correctness fixes.

## 1. Decisions already made

| Topic | Decision | Reason |
| --- | --- | --- |
| Album delete check (upstream PR #1173) | **No code change; regression test only** (FI2). | The upstream PR was deleted (GitHub answers 404). `DELETE /albums/:id` is Admin-only and albums have no owner, because the optional album write roles of #1400 were skipped. |
| Request limits | **Already done** (Security-Updates S2). | Login 10/min, share login 15/min, OIDC 20/min, zip 20/min, and 600/min for any visitor who isn't logged in. A per-account lockout is optional and not planned. |
| Content-Security-Policy | **Part of FI1.** | User decision. Start as `Content-Security-Policy-Report-Only`, then enforce in the same pack once the browser checks pass. |
| Node 26 | **Move everything to Node 26** (development, CI and Docker images) once the tests pass on it. | User decision. Node 26 became LTS in October 2026. Upstream supports `^24.15.0 \|\| ^26.12.0` and builds its images on Node 26 (#1295). |
| Strict TypeScript | **Do it first** (S0). | User decision after upstream PR #1433: a validator that compiled in the fork failed upstream's strict build (a signal checked without being called, `null` returned as `ValidationErrors`). The fork skipped upstream's strict commits of #1301 as typing only, so its compiler misses null and `undefined` bugs that upstream's catches, and fork code offered upstream can fail there. |
| Skipped upstream changes with user-visible impact | **Port them as U packs**, one PR each. | Audit of 2026-11-28: the upstream commits up to the watermark that change `src/` and have no port trailer in the fork (148). Most are framework work covered by S1–S4 or came with fork PR #45. P15 swept the runtime hunks of only some stack PRs; #1272, #1275 and #1299 were not swept, and the translation updates were skipped as translation-only although the fork's own files lack those translations. |
| Zoneless | **Do it** (S4). | User decision: upstream has been zoneless since #1272 (`d2a4b3b8`), so future upstream frontend ports conflict less when the fork works the same way. Supersedes the F7 evaluation that kept Zone.js. |
| Grid size menu on the Timeline | **Add it** (UX1), right after the guardrails, reusing the existing components. Done in #84. | User request of 2026-11-29: the Timeline should offer the same grid size menu as the folder and search pages, on the right side. |
| Optional login & gateway identity | **Optional login done (FI5, #78); Lean Cloudflare Access SSO planned (FI7).** | User decision (2026-11-29): `Users.authenticationRequired = false` keeps login available for higher roles while visitors use `unAuthenticatedUserRole`. User decision (2027-01-02): supersede the earlier gateway-auth skip with **Lean FI7** (verified Cloudflare Access RS256 JWT via `jose`, dedicated `tunnelPeerIps` separation, config-based `(subject, userId, username)` mappings, no DB migration, and LAN login preserved). |
| U1 and U2 together, T9 after | **One PR for U1 and U2** (one commit per pack); T9 in its own PR right after. | User decision (2026-11-29). U1 is a few lines and both are upstream ports checked the same way. T9 changes how long browsers cache frontend files (a year, `immutable`), which a revert cannot undo, so it gets its own review and CI run. |
| Strings still English after the upstream import | **Translated in U2 by Claude (AI).** | User request (2026-11-29), replacing the earlier "no machine translation" choice for this PR. |
| Messages missing from the `.xlf` files | **Sync the files with the code in U2.** | User decision (2026-11-29). The fork's `.xlf` files lacked 106 messages of its code (English in every language; upstream has 51 of them translated) and kept 22 unused ones. |
| `inject()` instead of constructor injection | **Skip.** | Style only; `prefer-inject` stays off. |
| Playwright, `@ngx-loading-bar`, Coveralls / `@vitest/coverage-v8` | **Skip.** | Cypress, the fork's `TopLoadingBarComponent` and c8 stay. |
| Same-path thumbnail refresh (upstream issue #1178) | **Not planned.** | User decision: not this deployment's case. |
| `fluent-ffmpeg` replacement (`f9476a3c`) | **Obsolete.** | The fork already runs ffmpeg through its own `spawn` wrapper (`FFmpegFactory`). |
| Agent and CI guardrails | **Do G1–G5 next, together in one PR, before UX1.** | User decision (2026-11-29). UX1 and every later pack are then written under the new lint and spec checks, the agent permissions and `npm run verify`. One commit per pack. G4 does not depend on the others, so it can be dropped from the PR if its results need more work. G5 (ESLint 10) moved out of S1b on the same day: it does not depend on S1a, and right after G1 its new findings are fixed together with the lint changes. Done in #82. |
| Monorepo tooling (pnpm workspaces, Nx, Turborepo), a `packages/contracts` package | **Skip.** | Single-package application. Backend and frontend already share DTOs through `src/common/entities/`. |
| Zod / OpenAPI contracts, `Result` objects, `pino` | **Skip.** | `typeconfig` validates and types the config; `ErrorDTO` / `ErrorCodes` are the failure contract (with `httpStatus` since P06); the zero-dependency `Logger` fits low-memory installs. A second style for each would split the code base and diverge from upstream. Request correlation IDs, PII redaction and idempotency keys do not fit a single-process gallery; the in-memory upload semaphore stays. |
| File and function length limits (400 / 75 lines) | **Skip as a lint gate.** | More than 30 files are over 400 lines (`ClientConfig.ts` 1,947, `SearchManager.ts` 1,509), most of them from upstream. Splitting them conflicts with every later port. |
| Removing dead code found by `knip` | **CI gate with documented exceptions (G6)**, reversing the G4 "audit only" decision. | User decision (2026-11-29). Configuration (`ignoreExportsUsedInFile`, no enum-member check, one comment per ignored dependency or file in `knip.jsonc`) removes the false positives. The six unused upstream files from 2019–2021 are deleted: a later port conflicts only if upstream edits them. `npm run knip` runs on a copy of the sources, since the compiled `.js` next to them hides every import. |
| Faster CI | **Split the `test` job (G6).** | User request (2026-11-29). One serial job took about 9 minutes; checks, Mocha per database engine and two Cypress shards now run in parallel behind a single `ci` gate. |
| `dependency-cruiser` | **Skip; `no-restricted-imports` instead** (G1). | The boundary that matters (frontend code must not import `src/backend` or `src/common/config/private`) needs no new tool. A cycle check would start with a large baseline: TypeORM entities refer to each other by design. |
| `CODEOWNERS` | **Skip.** | With one maintainer it does nothing: the owner cannot approve their own PR. Edits to guardrail files are handled by the agent permissions of G2. |
| Gitleaks / TruffleHog, `lefthook` | **Skip.** | GitHub secret scanning and push protection are already enabled on the repository (checked 2026-11-29); push protection blocks a secret before it is public, which a CI job cannot. A pre-commit hook stays optional for local use. |
| `.dockerignore` hardening | **Skip.** | Both `Dockerfile.build` copy only `pigallery2-release` and `docker/build-libvips.sh`; nothing else in the build context reaches the image. G1 adds `.env*` to `.gitignore`, which is where a leak would happen. |
| Supertest, Vitest for the backend | **Skip.** | Mocha with `chai-http` (740+ tests on SQLite and MariaDB) stays. |
| `@defer` for heavy sub-views | **Not planned yet.** | There are none today (checked 2026-11-29). The map, the lightbox info panel and the settings sections are candidates for a later performance pack; it is not a guardrail. |

---

## 2. Pack overview

| Pack | Topic | Size | Depends on | Security review |
| --- | --- | --- | --- | --- |
| S0 | Strict TypeScript and type-aware lint, as upstream (done, #81) | L | — | — |
| G1 | Lint and CI guardrails (done, #82) | XS | S0 | — |
| G2 | Agent permissions, verify scripts, shorter AGENTS.md (done, #82) | S | G1 | Agent permissions |
| G3 | Timeouts on outbound requests (done, #82) | XS | — | Resource limits |
| G4 | `knip` audit of dependencies and fork-owned code (done, #82) | S | — | — |
| G5 | ESLint 10 (done, #82) | XS | G1 | — |
| G6 | `knip` CI gate, parallel CI jobs (done, #83) | S | G4 | — |
| UX1 | Grid size menu on the Timeline (done, #84) | S–M | S0, G1–G5 | — |
| U1 | Search query builder Add icon; icon names built at runtime (done, #85) | S | — | — |
| U2 | Translations from upstream's `.xlf` files (done, #85) | M | — | — |
| FI1 | HTTP hardening: security headers, CSP, origin check (done, #74) | M | — | **Yes** |
| FI2 | Access regression tests (album delete, covers) (done, #77) | S | — | **Yes** |
| FI3 | Thumbnail processing limits (done, #87) | S–M | — | Resource limits |
| FI4 | MySQL/MariaDB startup readiness (done, #88) | S | — | — |
| FI5 | Optional login (`authenticationRequired = false` keeps login available) (done, #78) | S–M | — | **Yes** |
| FI6 | [Personal access tokens for read-only access and album creation](Personal-Access-Tokens.md) (implemented) | L | FI5 | **Yes** |
| FI7 | Cloudflare Access SSO (Lean, config-mapped, no DB migration) (done, #126, #127) | M | FI5 | **Yes** |
| S1a | Runtime dependency catch-up (done, #89) | S | — | Mail and zip output |
| S1b | Test and lint tooling catch-up (done, #90) | M | S1a | — |
| S2 | Node 26 everywhere (done, #91) | S–M | S1a, S1b | Docker images |
| S3 | Drop `ngx-cookie-service` and `ngx-toastr` (done, #92) | M | — | Cookie handling |
| S4a | Signals for shared state and components (zoneless plan phases 0–5), functional interceptors (done: S4a-1 to S4a-5, #93–#97) | L | S3 | — |
| S4b | Zoneless cutover (phase 6), signal lint rules (done, #100) | M | S4a | — |
| T9 | Language in every lazy chunk name (Techdebt T9) (done, #86) | M | — | — |
| T11 | Strict config loading in `typeconfig` (Techdebt B10, B11) | S | — | Config persistence & secrets |

S0 (#81), G1–G5 (#82), G6 (#83), UX1 (#84), U1–U2 (#85), T9 (#86), FI3 (#87), FI4 (#88), S1a (#89), S1b (#90), S2 (#91), S3 (#92), S4a (#93–#97) and S4b (#100) are done. Suggested order: T9 → FI3 → FI4 → S1a → S1b → S2 → S3 → S4a → S4b. T9 comes right after U1–U2 (user decision, 2026-11-29; its interim fix is already on master). Apart from the dependencies in the table, the FI, G, S, U and T tracks do not depend on each other.

- S0 came first so every later pack compiles under strict TypeScript.
- G1–G5 come right after S0, in one PR with one commit per pack (user decision, 2026-11-29), so UX1 and every later pack are written under the new checks. UX1 came before any other feature work (#84).
- U1 and U2 are small, user-visible fixes, done in one PR with one commit each (user decision, 2026-11-29).
- ESLint 10 moved from S1b to G5 (user decision, 2026-11-29); S1b keeps the test tooling.

---

## 3. FI packs

### FI1 — HTTP hardening (M, security, done, #74)

Branch `fork/fi1-http-hardening`. Source ideas: pigallery2plus `SecurityMWs.ts` (implementation reference only, not a patch).

| Item | Scope | Notes |
| --- | --- | --- |
| Baseline headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options` / CSP `frame-ancestors`, `Cross-Origin-Opener-Policy: same-origin`, a restrictive `Permissions-Policy` | One middleware in `server.ts`, before the routers. Check the shared photo frame page (#1374 frame results): if it must be embeddable, keep it out of the frame rules or make them configurable. |
| HSTS | Only when a new setting turns it on (e.g. `Server.hsts`), and only on HTTPS requests (`req.secure`, which respects `Server.trustProxy`) | Never on by default: plain-HTTP and LAN setups must keep working. |
| Content-Security-Policy | First `Report-Only`, then enforced | Inventory what the build needs: Angular's inline styles, the Leaflet tile servers (configurable map layers), `data:`/`blob:` images, OIDC redirects, Markdown blog content and extension scripts. Document how an admin adds sources. |
| Origin check | On POST/PUT/DELETE, refuse a request whose `Origin` (or `Sec-Fetch-Site: cross-site`) does not match the server's own origin | A request without these headers is allowed and still needs the CSRF token. The host comes from `Host`, and from `X-Forwarded-Host` only when `Server.trustProxy` trusts the proxy. Respect `urlBase`. The OIDC callback is exempt. Answer `NOT_AUTHORISED` (403) without logging the user out on public endpoints. |

Tests: Mocha for each header (on and off), HSTS only on secure requests, origin accepted, refused and missing (behind a trusted and an untrusted proxy). Cypress: login, share login, upload, settings save, map and blog page with the enforced CSP. Update [Security-Updates.md](Security-Updates.md) and close the three rows in Fork-Inclusions.

### FI2 — Access regression tests (S, security, done, #77)

Branch `fork/fi2-access-tests`. Mostly tests; fix only what a test finds.

- A non-admin (User, Guest, sharing session) cannot delete an album: 403, and the album still exists.
- Folder covers respect the session projection, `Users.allowDirectoryList` / `blockDirectoryList` (P03) and folder shares: a cover never comes from a hidden folder or a filtered medium, also for parent folders and through the projection cache (`ProjectedCacheManager`).
- Docs cleanup in [Fork-Inclusions.md](Fork-Inclusions.md).

### FI3 — Thumbnail processing limits (S–M, done, #87)

Branch `fork/fi3-thumbnail-limits`. Source idea: pigallery2plus `PhotoProcessing.ts` (implementation reference only; it could not be retrieved during the review, so FI3 follows this fork's code and Sharp's documented behaviour).

| Item | Scope | Notes |
| --- | --- | --- |
| Animated images | Limit frames and total pixels for animated GIF/WebP before Sharp decodes them | Fall back to a still first frame above the limit. Test with a large generated animation. |
| Failed thumbnails | A thumbnail that failed (unreadable source) is generated again once the source can be read | Check what the frontend and `PhotoWorker` keep today; no endless retry loop. |

Done:

- `ImageRendererFactory.isAnimationWithinLimits` reads the frame count and size from the header (no pixels decoded) and animates a GIF/WebP only within `MAX_ANIMATION_FRAMES` (100) and `MAX_ANIMATION_PIXELS` (32 million: width × frame height × frames); above either, the derivative is the first frame. `sharpOptions.pages` cannot override it.
- `PhotoProcessing.isAnimated` decides both the `animate` flag and the `anim` tag in the derivative name, for `.gif` and `.webp`. Animated WebP sources were already decoded animated but named without the tag, so changing `animateGif` served stale files; their existing derivatives are now regenerated once (the old names fail `isValidConvertedPath`). Other multi-page formats (TIFF) are no longer decoded as an animation.
- `writeAtomically` renders every derivative (photos, SVG icons, video frames, person thumbnails) under a temporary name next to the target and renames it into place only after a successful encode, so a failed or interrupted render leaves no file that later requests would serve as cached.
- The frontend kept a failed thumbnail's error for as long as the tile stayed mounted. `Thumbnail.retry()` requests it once more, at most once per mounted tile, when the tile comes back into view at least 5 s after the failure (`Thumbnail.RETRY_AFTER_MS`: the grid renders lines just below the screen, so a tile can fail there and scroll into view a moment later) (`GalleryPhotoComponent.retryFailedThumbnail`, called on every grid scroll whether or not `enableOnScrollThumbnailPrioritising` is on). A source that stays unreadable shows the warning again; reopening the folder gives it a new chance.

Same-path refresh of changed files (upstream issue #1178) is **not planned**: it does not occur in this deployment (user decision, 2026-11-28).

### FI4 — MySQL/MariaDB startup readiness (S, done, #88)

Branch `fork/fi4-db-startup`.

- `docker/docker-compose/with-mysql/docker-compose.yml`: a MariaDB `healthcheck` (`healthcheck.sh --connect --innodb_initialized`) and `depends_on: condition: service_healthy`; keep `bin/wait-for` as a fallback for older Compose versions.
- Backend: retry the first database connection with backoff (bounded attempts, logged), instead of exiting on `ECONNREFUSED` while the database starts.
- Tests: Mocha for the retry (fails after the limit, succeeds when the database comes up); Compose check in the 8086 test container.

**Done.** Differences from the plan, all approved in the impact report (2026-11-29):

- The example never used MySQL. `bin/wait-for` is in neither image, and the images' exec-form `ENTRYPOINT` (`node … index`) only received `sh -c '…'` as arguments: minimist turned the whole wait command into an unused `-c` option, and the flags also named the old `Server-Database-*` path. Every with-mysql install ran SQLite in the `db-data` volume, which was mounted as both MariaDB's data folder and `/app/data/db`. The `command:` is gone (no `wait-for` fallback); `Database-*` environment variables select MySQL, and `/app/data/db` has its own folder. `version: '3'` is dropped (Compose v2 needs none and supports `service_healthy`).
- Existing users of the old example have their data in SQLite: re-copying the file starts an empty MariaDB gallery (re-index; users and shares stay in SQLite). `docker/README.md` says so.
- The retry is in `ConfigDiagnostics.waitForDatabase`, run only by server startup (`runDiagnostics({waitForDatabase: true})`): MySQL only, only for network codes of a server that is not up yet (`ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, …, also inside Node's `AggregateError` for `localhost`). Delays 1, 2, 4, 8, then 10 s, 9 attempts in about 60 s (constants, no config keys), within the image `HEALTHCHECK` start period. A wrong password, a missing database, SQLite, a settings save and `--run-diagnostics` fail at once, as before.
- The container check ran the fixed example with podman-compose against the branch image (the 8086 script runs SQLite and cannot exercise Compose).
- The MariaDB image stays `mariadb` (pinning an older version than the one that created `db-data` would make it refuse the data). The PiGallery2 image of all three Compose examples stays `bpatrik/pigallery2:latest`; switching them to the fork's image is a separate decision.

### FI5 — Optional login (S–M, security, done, #78)

Branch `fork/fi5-optional-login`. Candidate to offer upstream.

**Done.** Decisions taken during the pack: sharing stays unavailable with optional login (`ConfigDiagnostics.testSharingConfig` still refuses it), the initial `admin` account always gets a random password outside `NODE_ENV=test`, and the CSRF token is rotated after local, share and OIDC sign-in.

- **Backend**: when `Users.authenticationRequired === false`, `AuthenticationMWs.authenticate` and `tryAuthenticate` check `restoreSession(req)` (and sharing) first, falling back to `getUnAuthenticatedUser()` only when no session is active. Keep `POST /user/login`, `POST /user/logout`, OIDC login, and Admin user management available instead of returning `404`. Existing `unAuthenticatedUserRole: Admin` defaults continue to work unchanged.
- **Security**: keep signed `httpOnly` `SameSite=Lax` cookies, `CSRFProtection`, `HTTPSecurity` origin/Fetch-Metadata checks, rate limits, and fail2ban logging active on login and authenticated writes; ensure `CSRFProtection` also covers any mutating requests allowed for the unauthenticated role. No reverse-proxy header or gateway JWT auth.
- **Frontend**: when `authenticationRequired === false` and browsing as the unauthenticated fallback, show a **Log in** entry in the menu and allow `/login`; when signed in as a real user, show the user menu / **Log out** (returning to the unauthenticated role without a login-redirect loop) and enable Users settings for Admins. Guard `ErrorInterceptor` against 401/403 logout loops.
- **Tests & gates**: Mocha (SQLite and MariaDB) for unauthenticated fallback (`Guest` and `Admin`), local login/logout and OIDC login while `authenticationRequired === false`, CSRF/origin checks, and role enforcement; Vitest for `AuthenticationService`, `ErrorInterceptor`, and menu UI; Cypress smoke + browser check; `ng lint` with 0 errors; container verification.

### FI7 — Cloudflare Access SSO (M, security, done, #126, #127)

Branches `fork/fi7-cloudflare-access` (FI7a, [PR #126](https://github.com/GitchalWoo/pigallery2.5/pull/126)) and `fork/fi7b-cloudflare-access-ux` (FI7b, [PR #127](https://github.com/GitchalWoo/pigallery2.5/pull/127)). Supersedes the earlier FI5 decision to skip gateway authentication (user decision, 2027-01-02). Keeps local password login, OIDC, optional login, and PATs intact on LAN while enabling seamless zero-click external sign-in behind Cloudflare Access (GitHub, Microsoft, or any Access IdP) with zero database schema changes (avoiding collision with P28's `48 → 49` migration). Setup guide: [cloudflare-access.md](../setup/advanced/cloudflare-access.md).

**Stage FI7a — Authentication and security**
- **Dependency**: declare existing transitive `jose` (`6.3.1`, already resolved via `openid-client`) directly in `package.json`.
- **Configuration**: `Users.cloudflareAccess` (disabled by default): `enabled`, `teamDomain` (strict HTTPS Cloudflare Access origin), single `audTag`, `externalHostname`, dedicated `tunnelPeerIps` (independent of `Server.trustProxy`), `userMappings` (`{ subject, userId, username }` — validates both ID and username against the live DB user to prevent accidental reassignment after delete/recreate), and `logoutRedirect`.
- **Settings privilege-escalation guard**: in `SettingsMWs.updateSettings`, prevent an `Admin` from adding/modifying `userMappings` targeting a higher role (`Developer`) or altering Cloudflare trust settings while a higher-role mapping exists; invalidate Cloudflare caches on settings save.
- **Ingress & JWT verification (`CloudflareAccessAuthService`, `CloudflareAccessMWs`)**: mounted early in `server.ts` after `SignedCookieSession` and before `ExtensionManager` and `Router.route`.
  - Classifies tunnel vs. LAN using `tunnelPeerIps` (normalizing IPv4-mapped IPv6), independent of `Server.trustProxy`.
  - LAN: preserves normal login/OIDC/PAT/sharing/optional-login; rejects unexpected `Cf-Access-Jwt-Assertion` headers; discards copied external session cookies (even if Cloudflare Access is later disabled).
  - Tunnel: exempts `GET /heartbeat`; requires `externalHostname` match; blocks mixed Bearer/PAT credentials and alternate login endpoints (`POST /user/login`, `/auth/oidc/*`, share login); validates a single `Cf-Access-Jwt-Assertion` via `jose` (RS256, exact issuer, exact `audTag`, `type === 'app'`, non-empty `sub` & `email`, service tokens rejected, JWKS rotation with rate-limited refresh and timeout); fails closed with `401` (missing/invalid/expired), `403` (unmapped/mismatched), or `503` (JWKS outage — LAN unaffected).
- **Session, account-switch & CSRF hardening**: bootstrap or switch external sessions only on safe requests (`GET /` or `GET /pgapi/user/me`), rotate CSRF token on fresh sign-in or switch, persist external binding (`provider`, `issuer`, `subject`) in the signed session and preserve across `refreshSession()`, require a live matching external session + valid CSRF token for all writes, and reject stale requests when `PI-GALLERY2-ACCOUNT` mismatches the resolved user.

**Stage FI7b — User experience and deployment**
- Automatic external login on initial page render (`PublicRouter`) and `/user/me`, exposing only an `externalAuth` boolean to the frontend.
- Self-contained CSP-safe HTML error page for unlinked external accounts (`403`, no local account disclosure).
- Explicit user-initiated Cloudflare logout (`POST /user/logout` + redirect to `/cdn-cgi/access/logout` only on explicit click, never from `ErrorInterceptor` auto-logout).
- External thumbnail and client cache isolation (`Cache-Control: private, no-cache` revalidation for external media + `Clear-Site-Data: "cache"` on explicit logout/account switch).
- Setup documentation and real Cloudflare Tunnel deployment verification.

**Explicitly excluded from v1**: database migrations, external-identity Admin UI, pairing codes, automatic account creation, email-based automatic linking, anonymous external sharing, and generic trusted-header authentication.

**Tests & gates**: Mocha on SQLite and MariaDB (mocked RS256 JWKS, key rotation, JWKS outage `503`, tunnel/LAN separation, mapping validation, `SettingsMWs` privilege guard, CSRF/account-switch/stale-tab/PAT/alternate-login enforcement), Vitest, Cypress, `npm run verify`, and container verification.

---

## 4. S packs (from the upstream stack PRs)

### S0 — Strict TypeScript and type-aware lint (L, done, #81)

Branch `port/upstream-s0-strict` (one PR; split per phase if the review gets too large). Upstream did this for the frontend in F1/F4 (#1249, #1266, merged with #1275) and for the backend, common code and tests in its quality phases Q1–Q4 (#1287, #1292, #1293, #1294, merged with #1301). Upstream's per-area commits are the reference; the fork fixes its own code, it does not copy upstream files.

Baseline compiler diagnostics before S0 (`tsc --noEmit` with one flag added, master `cd6b339f`, 2026-11-28):

| Flag | Backend, common, tests (`tsconfig.json`) | Frontend app | Frontend specs (includes the app) |
| --- | --- | --- | --- |
| `strict` (all below) | 1390 | 721 | 869 |
| `strictNullChecks` | 1114 | 554 | 695 |
| `strictPropertyInitialization` (with `strictNullChecks`) | 1267 | 695 | 838 |
| `useUnknownInCatchVariables` | 77 | 14 | 14 |
| `strictFunctionTypes` | 22 | 2 | 7 |
| `noImplicitThis` / `strictBindCallApply` | 5 / 1 | 0 / 0 | 0 / 0 |
| `noImplicitOverride` | 68 | 19 | 19 |
| `noImplicitReturns` | 2 | 9 | 9 |
| `noPropertyAccessFromIndexSignature` | 92 | 28 | 28 |

Phases, in upstream's order. Each phase turns its flag on in `tsconfig.base.json` (or the frontend configs) so it cannot regress:

1. `noImplicitReturns`, `noImplicitOverride` (upstream Q1, `c0a5dd1f`, whose file count fix the fork already has from P15a). Optional: `node:` imports for Node built-ins with upstream's `no-restricted-imports` rule (`10475fca`).
2. `strictNullChecks` for common, the database managers, file access, middlewares and routes, jobs, then tests (upstream Q2: `8d178692`, `a464166c`, `7f795348`, `026570c6`, `a73b9657`, `a32cac79`; the runtime hunks are already in the fork from P15a).
3. `strictPropertyInitialization`, `useUnknownInCatchVariables`, the rest of `strict`, then `strict: true` (upstream Q3: `e051726f`, `7ab2c443`, `240d31b0`). Remove `strict: false` and the separate `noImplicitAny` from `tsconfig.base.json`.
4. Frontend strict: `strictNullChecks` per area, then the specs (upstream F1: `5496711a` shared code, `c130fa7c` services, `19a6d925` gallery, `22fae144` lightbox and map, `7304b2fc` settings and admin, `dc075edc` settings config state, `9fb6ee41` rest of the UI, `a7de6637`, `50ddc912`), the new-project flags `noImplicitOverride`, `noImplicitReturns`, `noPropertyAccessFromIndexSignature` for the frontend (F4 `98977646`), then full `strict` (`e8b0138f`; its error toasts are already in the fork from P15b). Upstream's F1 commits have no descriptions: list any behaviour fix found in them separately in the PR. Drop the `nullishCoalescingNotNullable` / `optionalChainNotNullable` suppressions in `tsconfig.app.json` if strict makes them useful again.
5. `noPropertyAccessFromIndexSignature` (upstream `57840980`).
6. Type-aware lint: `tseslint.configs.recommendedTypeChecked` with `projectService`, upstream's `only-throw-error` (allow `ErrorDTO`), `unbound-method` off for routers and `no-explicit-any` as an error in application code. Specs and fixtures follow the upstream lint exemption and retain strict compiler checks (upstream Q3/Q4: `41b5be03`, `c001fc8f`, `8431eb7c`, `63ef0332`, `4b463730`, `fe289501`). This closes Techdebt T8's `any` cleanup. Upstream's modernisation guardrails (`prefer-inject`, `prefer-signals`, OnPush) stay out: see the decisions above and S4.

Rules for the pack:

- Fix types, not behaviour. Where a null check reveals a real bug, fix it in its own commit with a test, and list it in the PR.
- Prefer narrowing and explicit `| null` / `| undefined` over non-null assertions (`!`); every remaining `!` needs a reason the reviewer can check.
- Gates: `tsc` for backend, frontend app and specs; `npm run build-en`; `ng lint` with 0 errors; full Mocha on SQLite and MariaDB; full Vitest; Cypress smoke (`bootstrap.cy.ts`, `share.cy.ts`, `gallery.cy.ts`); a run of the 8086 container.
- Update AGENTS.md (the `strict: false` note under "Root `tsconfig.json` vs CommonJS Backend"), [UPGRADE_PLAN.md](UPGRADE_PLAN.md) and [Techdebt.md](Techdebt.md) T8.
- Not taken: `f6401c05` (backend `nodenext`; the fork has used NodeNext since its upgrade Step 3).

### S1a — Runtime dependency catch-up (S, done, #89)

Branch `port/upstream-s1a-runtime-deps`. Adapted from `016763dd` (#1285, inside #1296).

| Package | Fork | Upstream | Check |
| --- | --- | --- | --- |
| archiver | 7.0.1 | 8.0.0 | Zip download: names with accents, a file deleted during the download, client abort (AUD11). |
| ejs | 3.1.10 | 7.0.2 | Every template that uses it (email, `index.html` rendering). |

Compare upstream's tests of `da27bf81` (email, zip and `index.html` before the upgrade) with the fork's and add what is missing.

**Done.** Differences from the plan, all approved in the impact report (2026-11-30):

- archiver 8 is ESM only. The CommonJS backend loads it through Node 24's `require(esm)`, like `openid-client`; TypeScript under NodeNext accepts the named import (`ZipArchive`). `abort()`, `finalize()` and the `error`/`warning` events behave as in 7, so `zipDirectory` changes only its constructor and keeps the AUD11 hardening.
- `scripts/release.mjs` used the same removed `archiver('zip')` factory for `pigallery2.zip`; it moved to `ZipArchive` too (not in the plan).
- ejs is used only for `index.html`, not for email: `EmailMessenger` builds its HTML itself. Upstream's email spec was ported anyway as a check of the nodemailer mail. ejs 7 escapes and parses as 3 did; it copies the template data into a null-prototype object.
- nodemailer (the fork's 10.6.1 is newer) and `@types/nodemailer` (nodemailer ships no types) stay.
- Tests: `GalleryDownload.spec` already covered zip contents, non-ASCII names and a file deleted before the download. Added: upstream's duplicate-name and empty-search zip tests, `index.html` for every locale (plus the CSP nonce), the email spec, a file that vanishes while the zip is written, and a client that leaves during the download. A file that vanishes is skipped without a log line, as before (logging it is a possible follow-up).

### S1b — Test and lint tooling catch-up (M, done, #90)

Branch `port/upstream-s1b-test-tooling`. Adapted from `d08f1559` (#1296) and `5b98e12f` (#1265).

mocha 11 → 12, chai 5 → 6, deep-equal-in-any-order 2.2, jsdom 31 (ESLint 10 moved to G5), xlf-google-translate 2, Cypress 15 → 16. Keep c8, `test/root-hooks.cjs` and the Chokidar 6 pin; run `npm ls --all` after the lockfile changes. The full Mocha suite (both engines), Vitest, Cypress and `ng lint` must pass unchanged.

**Done.** Differences from the plan (impact report approved 2026-11-30; the Cypress browser and the `diff` override were decided during the work, the same day):

- Sources: jsdom 31 comes from `785390f2` (#1277), xlf-google-translate 2 from `396a6eb4` (#1279) and deep-equal-in-any-order 2.2 from `b3cf5d16` (#1281), not from `d08f1559`. c8 had already replaced nyc in the fork; only the `.nyc_output/` ignore line was left to remove.
- Newer patches than upstream: Cypress 16.4.0 (upstream 16.2.1) and jsdom 31.0.1 (upstream 31.0.0), pinned exactly.
- **CI runs Cypress in Chrome, not Electron** (user decision). Under Cypress 16 the headless Electron window renders no frames (cypress-io/cypress#35508, open): screenshots time out, the ngx-bootstrap datepicker stays hidden and an animated `scrollTo` hangs. The plan had kept Electron until S2. In Chromium (Brave 158) the full suite passes without spec changes; Cypress 16's native network interception, faster typing, `checkVisibility()` visibility check and query-style `getCookie()` needed none.
- `allowCypressEnv` left `cypress.config.ts` (Cypress 16 removed it with `Cypress.env()`).
- The `diff: 8.0.3` override was removed (user decision): mocha 12, its only user, asks for `diff` ^9 and now gets 9.0.0, newer than the advisory fix. The `glob` 14.0.6 override stays.
- The `.xlf` files were not regenerated. A merge with xlf-google-translate 2 matches units by source text: three Chinese translations whose stored source still has misplaced placeholders fell back to English, and 41 Chinese targets got a `.` after `。`. Version 1 did the same and also moved every placeholder to the end. AGENTS.md now says not to use `npm run merge-new-translation`.
- Results: Mocha 1972 passing on SQLite and MariaDB 11.4 (as before), Vitest 675/675, Cypress 68 passing and 15 pending in Brave.

### S2 — Node 26 everywhere (S–M, done, #91)

Branch `port/upstream-s2-node26`. Adapted from #1295 (`0879fc39`, `6277afeb`, `5b7a9d8a`).

- First run all suites on Node 26 with the current lockfile: native modules `better-sqlite3`, `bcrypt`, `sharp` (built against libvips 8.18.7), `lmdb`, `msgpackr-extract`.
- If they pass: `.nvmrc` to the Node 26 LTS patch, `engines.node` to `>=26.12.0 <27`, CI on Node 26, Docker images on `node:26-trixie(-slim)` and the matching Alpine base (upstream uses Alpine 3.24). Keep `docker/build-libvips.sh` and the codec checks (JPEG XL, HEIC, RAW).
- Update the Node notes in AGENTS.md (ABI number, minimum version) and the README.
- The experimental ARMv7 image is unaffected; it stays unpublished.

**Done.** Differences from the plan (impact report approved 2026-11-30; the tags and the install-script check were decided during the work, the same day):

- On Node 26.13.1 with the unchanged lockfile, every suite passed before any edit: Mocha 1972 passing on SQLite and MariaDB 11.4 (as on Node 24), Vitest, lint, knip, tooling tests and the 16-locale build. The five native modules load on ABI 147; no code change was needed.
- **Moving Node tags** (user decision): `.nvmrc` holds `26`, and the images use `node:26-trixie`, `node:26-trixie-slim` and `node:26-alpine3.24`, so Node patch releases arrive with each build; CI is what catches a breaking one. The plan had kept exact patches.
- npm moved to 11.20.0, the npm of Node 26 (CI, Docker, `engines`, `packageManager`). It skips every dependency install script that `allowScripts` does not cover. **New check** (user decision): `npm run check-install-scripts` fails when a package with an install script in `package-lock.json` has no `allowScripts` entry or an entry matches nothing (a pinned `name@version` after an update); CI also fails when `npm install-scripts ls` lists a skipped script. `fsevents` (macOS only, ships its binary) is denied explicitly.
- Already in the fork: `better-sqlite3` 12.11.1, `allowScripts`, the exifr `stat()` workaround (#1408), no armv7 image and no `--unsafe-perm`. Upstream's Node 24 + 26 CI matrix was not taken (Node 26 only). `node-addon-api` 8.9.2 and `node-gyp` 13.1.0 build sharp in the images, as upstream.

### S3 — Drop `ngx-cookie-service` and `ngx-toastr` (M, done, #92)

Branch `port/upstream-s3-drop-libraries`. Adapted from `6c976a37` (#1239) and `faf4d5c4` (#1240), both inside #1262.

- `ngx-cookie-service` → a small cookie helper. The CSRF cookie must still be read and sent by `NetworkService`. Upstream's removal of the session-cookie check in `AuthenticationService` applies too (the session cookie is `httpOnly`).
- `ngx-toastr` → a small notification service and component. This removes the Angular peer override in `package.json`. Keep the fork's session-ended toast, the P15b server-notification layout and the P11 error toasts; restyle for the Classic and Prism themes.
- Fork already has its own clipboard and device services (Techdebt R2, R3). Take upstream's hidden-textarea fallback for plain HTTP, where `navigator.clipboard` does not exist; the fork's `ClipboardService` has none.

**Done.** Differences from the plan (impact report approved 2026-12-01, with its four recommended answers):

- **Toasts**: upstream's current toast system (`78ed0401`, `68ca3a26`: cards with an icon, title, text, close button and countdown bar; more than 3 notifications collapse into a summary card) instead of the small first version of `faf4d5c4`. Without its upload parts (progress, cancel, retry, the bottom-right stack): the fork keeps its uploader cards (P02). Moving the uploader into toasts would be a separate UX pack.
- **Everybody sees toasts** (user decision): upstream shows them only to logged-in users. Visitors (optional login) and share guests copy links and see errors too. When a session ends, every toast closes except those with `keepOnLogout` (the "session ended" warning).
- Kept from the fork: server notifications close only with their button (`closeOnClick: false`, as toastr's `tapToDismiss: false`), so a long text can be scrolled or selected; cards are at most `min(18rem, 45vh)` high (upstream: `80vh - 2rem`).
- **Security**: toast texts are bound as text, never HTML (Vitest checks an `<img onerror>` text). The settings cookies get `Secure` on HTTPS (ngx-cookie-service did not set it); names, paths and `SameSite=Lax` are unchanged. The server still checks the CSRF token; the frontend only reads it.
- **Clipboard**: the hidden-textarea fallback went into the fork's `ClipboardService`; upstream's `appCopy` directive was not taken. The share dialog copies by itself only with the clipboard API, since the fallback needs a click.
- Upstream's session-cookie check removal was already in the fork (it reads `ServerInject.user`).

### S4a — Signals for shared state (L)

Branch `port/upstream-s4a-signals` (may be split per phase). Follows [ZONELESS_MIGRATION_PLAN.md](ZONELESS_MIGRATION_PLAN.md) phases 0–5, using upstream #1272 as the reference: E1 auth and user state (`11aee6f0`), E2 gallery content pipeline (`874c5152`), E3 settings and admin (`28994f9b`), E4 remaining services (`6a4b1df0`), E5 template bindings (`516486d8`, `ed93fc37`, `2cacf685`), E8 lightbox decoupled from the grid (`7286b06f`).

- Adapt to the fork's code (continuous Timeline, `GridLayout`/`GridScroller` from PR #45, Prism, the fork's lightbox and gestures); do not copy upstream components.
- `ChangeDetectionStrategy.Eager` stays unless the impact report shows a reason; upstream's OnPush commits (E6) are optional and decided per area.
- Components move to signal APIs as well, so agents stop copying two styles: on master after S0 (2026-11-29) there are 73 `@Input()`, 24 `@Output()`, 30 `@ViewChild()` and 3 `@ViewChildren()` next to about 20 `input()`/`output()`/`viewChild()`. Use `input()`, `output()`, `model()` and `viewChild()`; keep the inputs `readonly`.
- `AccountInterceptor` and `ErrorInterceptor` become functional interceptors in `provideHttpClient(withXhr(), withInterceptors([...]))`, replacing `HTTP_INTERCEPTORS` and `withInterceptorsFromDi()`. Keep their order (account header, then error handling), the 401/403 logout guard and their Vitest specs.
- Each phase must pass its exit requirement from the zoneless plan while Zone.js is still on.

Split into five PRs (impact report approved 2026-12-01), each passing its exit requirement with Zone.js on. All are adapted by hand: every upstream commit conflicts in nearly every file it touches.

| PR | Upstream reference | Scope | Status |
| --- | --- | --- | --- |
| S4a-1 | `11aee6f0` (E1) | Zoneless test harness (phase 0); `AuthenticationService.user`, `ShareService`, `NotificationService` state as signals; functional interceptors; app shell, frame, login, share login, language menu, loading bar | #93 |
| S4a-2 | `874c5152` (E2), gallery hunks of `516486d8`/`ed93fc37` (E5) | Gallery content pipeline, thumbnails (phase 1), grid, navigator, filter, share dialog, Timeline | #94 |
| S4a-3 | `28994f9b` (E3), specs of `2cacf685` (E5) | Settings and admin | #95 |
| S4a-4 | `6a4b1df0` (E4), rest of `516486d8`/`ed93fc37` (E5) | Theme, version, albums, duplicates, faces, map, search, pickers, the small icon and empty-state components; `CssUrlPipe` replaces three `bypassSecurityTrustStyle` calls | #96 |
| S4a-5 | rest of `7286b06f` (E8) | Lightbox controls, media, info panel and gesture directive (the last decorators). The `LightboxGrid` interface itself is already in the fork (`38a16cd8`). | #97 |

- S4a-2: the content pipeline (`ContentLoaderService.content`, `FilterService.filteredContent`, `GallerySortingService.sorting`/`grouping`, `ContentService.sortedFilteredContent`, `GalleryNavigatorService.girdSize`) is signals; the per-folder sorting and grid size are `linkedSignal`s of the loaded content, the blog markdowns a `resource`. Thumbnail state (`ThumbnailBase` `Available`, `Src`, `Error`, `Loading`) is signals, so photo, folder, album, face and duplicate tiles render a generated or failed thumbnail without a notification; the state is complete before `OnLoad` runs. Auto-polling stays an RxJS stream (`toObservable`). E5's gallery hunks (pure pipes and `computed` lookups instead of template method calls) only help OnPush, so they were not taken.
- S4a-3: `SettingsService` (`settings`, `statistic`, `configPriority`, `configStyle`) and `ScheduledJobsService` (`progress`, `availableJobs`, `availableMessengers`, `jobStartingStopping`) state is signals, replaced on every change; `onJobFinish` is a `Subject`. The fork's guard against out-of-order progress polls stays. A settings card's `states` is a `computed` clone of the loaded settings that the form edits in place, so the card's name, icon and nested menu entries are computeds too, and the admin menu reads the cards through `viewChildren` (no `setTimeout`). The job button looks its progress up by the current values of its config, which the workflow form edits in place, so `Progress`/`Running` stay getters that read the `progress` signal. A failed stop request no longer leaves the job's buttons disabled. The users, sharings and extension lists are signals. E5's code (precomputed rows, computeds instead of template calls, `StringifyRolePipe` folded in) only helps OnPush and was skipped (user decision, 2026-12-01); its job progress spec was adapted. Upstream's `[ngModelOptions]="{standalone: true}"` on the pickers and the directory list was not needed: their `ngModel`s do not reach the settings form across the component boundary.
- S4a-4: `ThemeService` (`mode`, `darkMode`), `VersionService` (`version`, `appVersion`), `AlbumsService.albums`, `DuplicateService.duplicates`, `FacesService` (`persons`, `sorting`), `MediaButtonModalService.modalData` and `FullScreenService.fullScreenEnabled` are signals. The dark mode is applied when it is set, not in an effect, so the page has its theme before the app renders. `VersionService.versionChanges` emits synchronously (like `userChanges`): the gallery cache must be cleared before the response that carried the new version is cached, and the Timeline marks its summary stale; upstream instead calls `GalleryCacheService.checkVersion()` from `VersionService`, which would not reach the Timeline (user decision, 2026-12-01). `AutoCompleteService.autoComplete()` returns the items it has at once and a promise of the server's (`null` when the user changed meanwhile, the fork's cache generation check); the search field shows the server results of its latest request only and keeps the shown items when the request fails. The faces lists are computeds over a sorted copy; the duplicates are grouped in a computed and rendered a pair at a time into a signal. The Leaflet layers follow the dark mode through an effect; the map lightbox's view state is signals and it reads the map's size through a function input only when it opens or closes (from E5), so the page layout is not measured on every change detection. The pickers are `model()`s that still hand ngx-bootstrap one `Date` changed in place (a getter), and emit only the user's changes, not a value the parent set. The 35 decorators of these areas and the 5 of `icon`, `grid-size-icon`, `sorting-method-icon` and `empty-state` are gone (moved here from S4a-5, user decision, 2026-12-01). `CssUrlPipe` (E5) builds the album, face and folder covers' `url()`; Angular does not sanitize style bindings, so the three `bypassSecurityTrustStyle` calls are gone (the lightbox's transform stays for S4a-5). The rest of E5 here (`DirectoryPathPipe`, `queryService.params()`, `NavigationService.url`, `MatchingTypeDescriptionPipe`, the faces navigator's `isDefaultSorting` field, `ed93fc37`'s computeds) only helps OnPush and was skipped. The unused `OverlayService.OnOverlayChange` and `FullScreenService.OnFullScreenChange` events are gone.
- S4a-5: `LightboxService` state (slideshow speed, playback, faces and captions always on, loops, dimmed controls, the four title lists) is read-only signals that follow the URL, written through `setX()` methods (from E8); the unused title and dimmed-controls setters are gone. Zoom and drag are `model()`s of the controls, bound two-way to the lightbox's signals, so the lightbox no longer writes into the controls. The controls' dimming and face state are signals (a single touch tap arrives from the gesture directive's timer), their titles and face box `computed`s, and the slideshow timer an effect that runs while the slideshow is on and the photo is not zoomed: pausing now stops it (before, nothing stopped the timer, so the slideshow went on after Pause). The media component keeps the fork's loader (preview, full-size image on zoom, loading bar, `preventDownload`, error badge) with its state as signals instead of `markForCheck()`; `Paused`, `Muted` and `VideoVolume` still read the video element, and the element's events tell the views to read them again. Upstream's `linkedSignal` rewrite of the media component, its `GestureDirective` and `RouterLink` face links were not taken (user decision, 2026-12-01). The photo transform is a style string: the last `bypassSecurityTrustStyle` is gone. The info panel's keywords, map centre and layers are `computed`s: it showed the first photo's keywords while the lightbox moved on, and its tiles now follow the dark mode (through `leafletLayers`, no effect). The gesture directive and the controls listen through `host` instead of `@HostListener`. No component decorator (`@Input`, `@Output`, `@ViewChild`, `@ViewChildren`) is left in `src/frontend/app`.
- Decisions (2026-12-01): `ChangeDetectionStrategy.Eager` stays in every area (no OnPush in S4a). Where RxJS orchestrates, the streams stay, with signal adapters. `AuthenticationService` keeps a synchronous `userChanges` stream next to the `user` signal for the services that must react before the next request or to every session transition; an `effect` would run later and merge several changes.

### S4b — Zoneless cutover (M, done, #100)

Branch `port/upstream-s4b-zoneless`. Adapted from `d2a4b3b8` (#1248).

- `provideZonelessChangeDetection()`, remove `zone.js` from the polyfills and dependencies.
- `provideBrowserGlobalErrorListeners()` (adapted from `0724813b`, #1266 via #1275): without Zone.js, Angular no longer sees errors thrown outside its own callbacks unless these listeners are provided.
- Gates: full Vitest suite, `npm run build-en`, full Cypress suite (including `bootstrap.cy.ts` for the date and time pickers), and browser checks of thumbnail loading, Timeline scrolling and Back restore, lightbox navigation and slideshow, uploads, map and settings.
- Lint: turn on angular-eslint's `prefer-signals`, `prefer-output-emitter-ref`, `prefer-signal-model` and `prefer-output-readonly` as errors, so new code cannot bring the decorators back. The OnPush rule follows only for the areas where S4a chose OnPush (see the decisions above); it stays off otherwise.
- Update AGENTS.md (Angular 22 notes), [Upstream-Porting.md](Upstream-Porting.md) (frontend component row), [Techdebt.md](Techdebt.md) F7 and the zoneless plan's status.

**Done.** Differences from the plan (impact report approved 2026-12-01, with its three recommended answers):

- Angular 22 is zoneless by default, so the cutover removes `provideZoneChangeDetection()` instead of adding `provideZonelessChangeDetection()` (as upstream). Without the zone polyfill, the unit-test builder no longer adds `zone.js/testing`: every Vitest spec runs zoneless, not only those that ask for it.
- The unused `src/frontend/polyfills.ts` imported `zone.js` and is deleted; `tsconfig.app.json` types `$localize` through `"types": ["@angular/localize"]`, like the spec config (user decision).
- The audit found three places that only Zone.js rendered, now signals with zoneless specs: the settings SVG icon import (`FileReader`), the search box on Back and Forward, and the share dialog (which updated only through incidental notifications). An ngx-bootstrap modal opened from a template is a root view of its own, which `markForCheck()` of the opening component does not reach; a navigation does not notify Angular by itself. The full Cypress run found two more: the Timeline stayed empty (its template reads the store's plain state, and only the lightbox read the store's signal; it now marks itself for check on every store change), and ngx-leaflet 22.0.0 throws from a resize timer it does not clear when its map is destroyed, an error Zone.js used to swallow (`LeafletResizeGuardDirective` clears it). The users edit dialog marks its view instead of relying on the users list signal. The settings forms and `ControlValueAccessor`s needed no change: `NgModel` marks its view after a write. The impact report's claim that any signal refreshes the whole `Eager` tree was wrong (a signal refreshes only the views that read it; `markForCheck()` and template events refresh more), and is corrected in AGENTS.md.
- Two specs that waited the zone way were adapted without changing their checks: collection states (`vi.waitFor()` instead of `whenStable()` + `detectChanges()`) and the controls' download item (clicks the menu toggle instead of calling `BsDropdownDirective.show()` from outside Angular).
- **Review fixes** (after the PR opened): a late 401 of a request sent before the login (the login page's anonymous `/user/me`) set the user back to the visitor and sent a signed-in user to `/login`; the error interceptor would also have logged out on a late 401 of another anonymous request. `SessionEpoch` marks such errors stale, and neither acts on them (unchanged from master, but the likely cause of the lost sessions of two local Cypress runs). The map lightbox's 500 ms close timer and `show()`'s delayed resize ran after the page was left and threw on the removed map; they stop when the component is destroyed, and the close zooms without animation. Regression tests: Cypress (a held-back `/user/me`; closing the map and leaving at once, both failed before), Vitest (stale errors in the interceptor and the global handler; the users edit dialog rendered).
- `shell-polish.cy.ts` focused the admin version link before the settings arrived (it has no `href` until then); it waits for `a.version[href]` now, its checks unchanged.
- Lint: the four rules apply to specs too (user decision; 38 spec stub signals became `readonly`). `GridSizeMenuComponent`'s size is a `model()`. `ChangeDetectionStrategy.Eager` stays explicit on every component (user decision).

---

## 5. U packs (upstream fixes missed by skip decisions)

### U1 — Search query builder Add icon (S, done, #85)

Branch `port/upstream-u1-u2` (with U2). Adapted from `2372ee00` (#1272, not swept in P15).

- `query-entry.search.gallery.component.html` binds `[name]="'ionAddOutline'+id"`, a name that is never registered, so the query builder's **Add** button has no icon. Use `name="ionAddOutline"`. Upstream added a Vitest spec for it; adapt it to the fork's setup.
- Extend `test/common/unit/TemplateIcons.spec.ts` so it fails on an icon name built from a string and another value (`'ion…' +`). Today it only checks whole literals, which is why it missed this one. It is the only such binding in the fork (checked 2026-11-28).
- Gates: Vitest, Mocha `Frontend icons`, `ng lint`, `npm run build-en`; check the Add button in the search query builder in a browser.

**Done.** `name="ionAddOutline"`; upstream's spec is a second `describe` in the fork's query entry spec, with the two icons the entry renders registered (the fork has no `appIcons`). `Frontend icons` also fails on `'ion…' +`, `+ 'ion…'`, `` `ion…${} `` and `ion…{{}}`.

### U2 — Translations from upstream (M, done, #85)

Branch `port/upstream-u1-u2` (with U1). Replaces the earlier skip of upstream's translation-only commits (ledger, **Obsolete / Skipped**).

The fork's `.xlf` files show English for many strings that upstream has translated (measured 2026-11-28 on the fork's master and upstream `9cf64ad0`; "English" means target equals source):

| Locale | English in the fork | Translation in upstream (same ID and same English source) | English in upstream |
| --- | --- | --- | --- |
| pl | 640 of 895 | 597 | 18 |
| de | 570 | 520 | 28 |
| fr | 613 | 553 | 39 |
| es | 646 | 606 | 16 |
| it | 662 | 601 | 37 |
| ru | 727 | 682 | 16 |
| pt-br | 765 | 711 | 26 |
| ro | 718 | 661 | 29 |
| sv | 650 | 599 | 26 |
| id | 618 | 564 | 30 |
| nl | 335 | 281 | 34 |
| da | 293 | 240 | 32 |
| sk | 271 | 229 | 19 |
| cn | 272 | 238 | 12 |
| hu | 228 | 195 | 16 |

- Add a script under `scripts/` that copies the upstream `<target>` for every trans-unit whose ID **and** English source match the fork's, and whose fork target is still the English source. It never overwrites a fork translation and never touches fork-only units. Keep the placeholders (`<x id=…/>`) as upstream has them, and check that every copied target has the same placeholders as its source.
- The rest (fork-only strings and strings the fork reworded) stay English; machine-translating them with the fork's `xlf-google-translate` setup is optional and goes in a separate commit.
- Gates: `npm run build` (all 16 locales), a Vitest/Mocha check that each locale keeps its placeholders, and a browser look at the Polish settings and gallery pages.
- Record the source (upstream commit of the `.xlf` files) in the PR and in the ledger.

**Done.** Source: upstream `e5e9f4cf` (2026-11-29). `scripts/import-upstream-translations.mjs <ref>` copied 207–752 translations per locale (Polish 628, German 548). Two sources count as the same when their words and placeholders match: whitespace, where a placeholder sits and its `equiv-text` hint are ignored, because the fork's files kept three sources with every `<code>` tag moved to the end and others name `count` where upstream's code names `count()`. Placeholders are checked against the fork's source; none was refused.

The fork's files also lacked 106 messages of its own code, and kept 22 unused ones (user decision: sync in U2). `npm run extract-locale`, then `node scripts/import-upstream-translations.mjs <ref> --sync locale.source.xlf` adds each missing message to every file, English included, at the end, with the upstream translation where it can be used (51) and the English source otherwise, and removes the unused ones. The build reports no missing translation any more. To add new strings without machine translation, run it again; `npm run merge-new-translation` machine-translates them. Mocha `Translations` checks that each locale keeps its source's placeholders and has the messages of `messages.en.xlf`.

The strings still in English after that (fork-only, reworded, or left in English upstream) were translated by Claude (AI) on the user's request (2026-11-29), superseding the earlier "no machine translation" choice: 1,131 targets in 15 locales, in each file's existing terms and form of address. Technical names and words a language uses unchanged stay as in English. Native speakers' corrections are welcome. Known limit: a word pasted after a count (`files`, `active share(s)`) has one form, so Polish, Slovak and Russian are wrong for some counts; an ICU plural in the template would fix it.

## 6. UX packs (fork features)

### UX1 — Grid size menu on the Timeline (S–M, done, #84)

Branch `fork/ux1-timeline-grid-size`. User request of 2026-11-29: the Timeline gets the grid size menu of the folder and search pages, on the right side. **Reuse the existing components and styles; add only what the Timeline lacks.**

Today the menu is written inline in the gallery navigator ([navigator.gallery.component.html](../../src/frontend/app/ui/gallery/navigator/navigator.gallery.component.html), the `Grid size` dropdown). The size lives in the root `GalleryNavigatorService.girdSize`, which the shared `GalleryGridComponent` already follows on the Timeline too. `setGridSize()` saves the size for the current folder or search (`GalleryCacheService`, `GRID_SIZE:` keys). On the Timeline that content is still the last opened folder, so reusing the menu unchanged would save the Timeline's choice for that folder.

| Item | Reuse | Add or change |
| --- | --- | --- |
| Menu | The dropdown markup, `GridSizeIconComponent`, the `stringifyGridSize` pipe, the `btn-navigator` / `sorting-grouping-item` classes and the active/default highlighting | Move the dropdown into one standalone grid size menu component (current size, default flag, size change output). The gallery navigator uses it with no visible change; its Vitest spec keeps passing. Move only the CSS the menu needs into the new component. |
| Timeline bar | The frame's `navbar-appendix` slot and the shared `collection-navbar` class, as on the Albums page (`albums.component.html`): it already has the Classic and Prism styles and the frame's auto-hide/sticky behavior | `<div navbar-appendix class="collection-navbar">` in `timeline.component.html`, with the "Timeline" title on the left and the menu on the right (`ms-auto`, like the Faces bar). Keep it clear of the scrubber rail on the right edge. |
| Saved size | `GalleryNavigatorService` and `GalleryCacheService` | A Timeline key next to the folder and search keys (e.g. `GRID_SIZE:timeline`) and a way for the Timeline to read and set its size through the service, without writing the last folder's key. Returning to a folder or search must show that view's own size again; if the content stream does not emit again on return, restore the size when the gallery route is entered. |
| Grid | `GalleryGridComponent.keepFirstVisibleMedia()` and the Timeline's `keepContentAnchor` | Check that a size change keeps the same photo on screen, also next to grey placeholder days and while the scrubber is in use. |
| Labels | The existing `EnumTranslations` strings | None. U2 brings upstream's Polish (and other) translations of "Grid size" and the five sizes; check them in the Polish build. |

**Done.** `GridSizeMenuComponent` (`app/ui/utils/grid-size-menu/`) is the dropdown of both bars; its `aria-labelledby` now names its own button (it named the sorting button). `GalleryNavigatorService.showTimeline()` (Timeline constructor) and `showContent()` (gallery page constructor) pick which saved size applies, and content updates are ignored while the Timeline is shown. `GalleryCacheService` builds every grid size key in one place, with `GRID_SIZE:timeline` for the Timeline. The Timeline bar ends where the photos end, left of the scrubber (`timeline-navbar-rail`); the Prism button size rule covers `.collection-navbar`. A size change over grey tiles, where no photo can be kept in place, keeps the same part of the same day (`GalleryGridComponent.groupPartAt()`): before, the page kept its scroll offset and showed another month. Checked with headless Cypress screenshots: Classic and Prism, 1280 and 390 px wide.

Tests: Vitest for the menu component (render, active item, output), for the navigator still using it, and for the Timeline's saved size (default, saved, not written to a folder key). Cypress: change the size on the Timeline, open a folder and come back; each view keeps its own size, also after a reload. Gates: `ng lint` (template accessibility: the items stay buttons), `npm run build-en`, the Classic and Prism themes at phone and desktop width.

## 7. T packs (fork tech debt)

### T9 — Language in every lazy chunk name (M)

Branch `fork/t9-locale-chunk-names`. From [Techdebt T9](Techdebt.md). Each language build has its own `<locale>.main-*.js` (`scripts/tooling.mjs` `localizeBundles`), but the lazy `chunk-*.js` files keep one name across languages, although each imports its own language's `main`. On 2026-11-29 a language switch reused the other language's cached chunk (same name, size and modification time, so the same ETag), its `main` import failed and the page reloaded into a blank page or the login screen. The interim fix (`PublicRouter.localeETag`, no `Last-Modified` on frontend files) stops the wrong 304; this pack removes the cause.

| Item | Change |
| --- | --- |
| Build | Give each emitted JavaScript bundle a name with the language and a hash of its localized bundle graph (e.g. `pl.chunk-<hash>.js`). Rewrite module imports and the script and preload URLs in `index.html`. |
| Caching | Serve hashed JavaScript bundles, generated CSS and hashed CSS assets with `max-age=31536000, immutable`. Keep `no-cache` for copied assets and `private, no-store` for rendered HTML. Serve localized JavaScript by the locale in its filename so it works even if another tab switched languages. |
| Upgrades | A replacement container serves the new release immediately. A request for a removed chunk returns `404` and an already-open tab can recover through the existing reload handler in `model/lazy-loading.ts`. |
| Validators | Keep the language in the ETag and disable `Last-Modified` for static frontend files. |

Tests cover a translation-only change to a build with cyclic imports, cache headers and locale routing in `PublicRouter.spec.ts`, and switching Polish → English → Polish on `/admin` and in a gallery folder in `locale-bundles.cy.ts` (requires both locales). Upstream already localizes all bundles in its Gulp build (`5d86ad47` and `eedeba49`).

### T11 — Strict config loading in typeconfig (S)

Branch `fork/t11-typeconfig-strict-load`. From [Techdebt B10 and B11](Techdebt.md#backend), noted during P22 (#117).

`typeconfig` 2.5.0's public `load()` API silently swallows numeric range `Error`s, `ConstraintError`s, invalid values inside `__defaults`, and transient filesystem read errors, and has no way to load from an already-read string or tell `onLoadedSync` not to persist a read-only load. Working around those gaps inside PiGallery2 requires calling `typeconfig`'s undocumented private `__*` methods.

| Item | Plan |
| --- | --- |
| Upstream fix | Propose a strict load option in `bpatrik/typeconfig` (maintained by the upstream PiGallery2 author) that reads the config file once, propagates every parse, read, type, range, constraint and `__defaults` error, and never writes to disk while loading (including surfacing read-only/strict mode to `onLoadedSync`). |
| Interim fork patch | Until upstream publishes a release with strict mode, carry the same minimal patch in the fork via `patch-package` (checked into `patches/`) and drop the patch once upgrading to the upstream `typeconfig` release. |
| App wiring | Pass the new strict option from `ExtensionConfigWrapper.original(..., true)` (covers both `SettingsMWs.updateSettings` and `ExtensionManager.deleteExtension`), suppress `pre.saveSync` during startup pre-load in `src/common/config/private/Config.ts` (adapted from upstream [#1471](https://github.com/bpatrik/pigallery2/pull/1471) `a952f6e5`), and skip `config.saveSync()` in `PrivateConfigClass` `onLoadedSync` when loading in read-only/strict mode. |
| Verification | Mocha tests on SQLite and MariaDB for out-of-range numeric values, `ConstraintError`s, invalid `__defaults`, a transient read error on `config.json`, and a plaintext enforced-user password combined with an invalid value in the same file. |

## 8. G packs (guardrails for agents and CI)

From the assessment of 2026-11-29 (decisions in section 1). The aim is that an agent finds its mistakes locally, before a PR, and cannot make a check pass by weakening it without saying so.

### G1 — Lint and CI guardrails (XS, done, #82)

**Done (#82).** Differences from the plan, all recorded in the PR:
- The boundary forbids only `common/config/private/Config` (the loader) and `typeconfig/node`. `PrivateConfig`/`WebConfig` stay allowed for the settings pages.
- `prefer-style-binding` was added for `ngStyle`.
- `rm -rf` is an **ask** rule: a deny cannot exempt the scratchpad.
- G3 uses a 60 s **idle** timeout for extension downloads, so a slow but steady download is not cut off.
- G4 removed `@types/adm-zip` and found no fork-owned dead code; the upstream dead code is listed in #82.
- G5 is adapted from `3a1b7258` (#1277, see the G5 section).

Branch `fork/g-guardrails` (one PR for G1–G5, one commit per pack), right after S0.

| Item | Change | Why |
| --- | --- | --- |
| Spec type check in CI | Add `npx tsc -p src/frontend/tsconfig.spec.json --noEmit` to the `test` job in `build.yml` | Vitest compiles with esbuild and does not type-check. Today a spec with type errors passes CI. |
| Disable comments need a reason | `@eslint-community/eslint-plugin-eslint-comments`: `require-description` and `no-unlimited-disable` as errors; `linterOptions.reportUnusedDisableDirectives: "error"` (ESLint 9 only warns) | `ban-ts-comment` is already on through `tseslint.configs.recommended`, but any rule can still be switched off by a one-line comment without a reason. After S0, 80 suppression lines remain in `src/` and `test/`; give each a description in this pack (or remove it). |
| Template rules | `@angular-eslint/template/prefer-control-flow` and `@angular-eslint/template/prefer-class-binding` as errors | No `*ngIf`/`*ngFor` are left, and `ngClass`/`ngStyle` are in 6 templates only (filter, search query entry, search field, uploader, settings entry, users): convert those, then the rules keep it so. |
| Frontend boundary | `no-restricted-imports` in the `src/frontend/**/*.ts` block: no imports from `src/backend/**` or `src/common/config/private/**` | Today only the `fileReplacements` in `angular.json` stop backend config loading from being bundled. |
| `.gitignore` | Add `.env`, `.env.*` (keep a `!.env.example` exception if one is added) | Nothing ignores them today; push protection only catches known secret formats. |

Gates: `ng lint` with 0 errors, `npm run build-en`, the spec `tsc`, Vitest, and a CI run on the PR. Update the ESLint note in AGENTS.md.

### G2 — Agent permissions, verify scripts, shorter AGENTS.md (S, done, #82)

Same branch, after G1.

| Item | Change | Why |
| --- | --- | --- |
| Agent permissions | A committed `.claude/settings.json`: **ask** before editing `eslint.config.mjs`, `tsconfig*.json`, `.github/workflows/**`, `package.json` and `angular.json`; **deny** reading `.env*` and `test/dex.yaml`, `git push --force` and `rm -rf` outside the scratchpad. Personal settings go in `.claude/settings.local.json`; add it to `.gitignore` (it is not ignored today). | Agents must not loosen their own checks without asking. Ask, not deny: packs like S0 and G1 have to change these files. |
| One verify command | `npm run verify`: `ng lint`, the spec `tsc`, `npm run test-tooling`, Vitest and the SQLite Mocha suite, stopping at the first failure | One command an agent runs before every push, instead of the commands spread over AGENTS.md. |
| Test setup in scripts | `pretest-backend` also deletes `test/tmp/config.json` and fails with a clear message when `dist/en/index.html` is missing or Node is not the `.nvmrc` major version | These are gotchas in AGENTS.md today that every agent has to remember; a script checks them every time. |
| Shorter AGENTS.md | Keep the rules and current gotchas; move the history of the framework upgrades to [UPGRADE_PLAN.md](UPGRADE_PLAN.md) or [Techdebt.md](Techdebt.md); drop instructions that are not in the repo's tool set (`exec_command` / `sandbox_permissions`) or say which agent they are for. Add: do not change an existing test assertion without saying so in the PR. | AGENTS.md is about 4,200 words and is read in every session. |

Gates: `npm run verify` passes on a clean checkout; the scripts are covered by `scripts/test/` where they contain logic.

### G3 — Timeouts on outbound requests (XS, resource limits, done, #82)

Same branch, after G2.

- `ExtensionManager` (extension download) and `ExtensionRepository` (repository list) call `fetch()` without a timeout: add `signal: AbortSignal.timeout(...)` and answer a clear error when it fires.
- `EmailMessenger`: set the nodemailer `connectionTimeout`, `greetingTimeout` and `socketTimeout`.
- Check the OIDC discovery and token requests (`openid-client` 6) and the map/geocoding requests, if any; set a timeout where none applies.
- Tests: Mocha with a local server that never answers (the request fails after the timeout, the server keeps working).

### G4 — `knip` audit (S, done, #82)

Same branch, after G3. It does not depend on the other packs, so it can be dropped from the PR. A one-off audit, not a CI gate (decision in section 1).

- Run `knip` with the real entry points (`src/backend/index.ts`, `src/frontend/main.ts`, `scripts/**`, `extension/**`, `test/**`, the lazy `loadComponent` routes).
- Remove unused `package.json` dependencies and unused fork-owned files and exports. Files that came from upstream keep their dead code unless upstream removes it too; list it in the PR instead.
- Do not commit a `knip` config unless the result is clean enough to run in CI without exceptions.

### G5 — ESLint 10 (XS, done, #82)

Same branch, last commit. Moved here from S1b (decision in section 1). Adapted from upstream `3a1b7258` (#1277, merged with #1278), which also fixes duplicate extension names in `ExtensionManager`. This section first named `d08f1559` (#1296), which has no ESLint part; it stays wholly in S1b (corrected 2026-11-29).

- `eslint` 9.32 → 10 and `@eslint/js` to the same major. The other lint packages already accept ESLint 10 (checked 2026-11-29): `typescript-eslint` 8.73.0, `angular-eslint` 22.8.0 (plugin, template plugin and builder), `eslint-plugin-chai-friendly` 1.1.0 and `@eslint-community/eslint-plugin-eslint-comments` 4.8.1 from G1.
- The repo already uses flat config, the only format ESLint 10 reads. Read the ESLint 10 migration guide: fix the findings of rules newly added to `eslint:recommended` in the same commit (no new disable comments to silence them), and check any changed defaults against `eslint.config.mjs`.
- Run `npm ls --all` after the lockfile change (keep the Chokidar 6 pin).
- Gates: `ng lint` with 0 errors, `npm run build-en`, `npm run verify` from G2, CI on the PR.

### G6 — `knip` CI gate, parallel CI jobs (S, done, #83)

Outside the planned order, after G1–G5 and before UX1 (decisions in section 1). Branch `fork/g6-knip-ci`, one PR, two commits: knip, then CI.

**Why.** G4 left knip as a one-off audit, so new dead code and stray dependencies come back unnoticed. CI ran everything in one serial `test` job: on #82 it took 9 min 17 s (Mocha on both engines 3 min 50 s, Cypress 3 min 10 s, MariaDB start, install and build about 1 min 50 s), while the Docker builds finished after 2 min 30 s. GitHub's graph also drew `test` and `create-release` as if both fed the Docker builds.

**Commit 1 — knip gate**

- `knip` 6.45.1 as an exact dev dependency (no install script). `knip.jsonc` with a comment per exception:
  - `ignoreExportsUsedInFile` (parts of exported shapes: Ffprobe types, `ScrubberTick`) and no enum-member check (config values such as `LogLevel.error`).
  - `ignoreDependencies`: `chokidar` (pin), `xlf-google-translate` (run by path), `@angular/language-service` (editors), `@angular-eslint/builder` (named in `angular.json`), `express-serve-static-core` and `superagent` (type-only imports; their `@types` are listed).
  - `ignoreIssues`: upstream's unused `@FunctionTime` decorator, and the extension API types in `IExtension.ts`.
  - `src/frontend/polyfills.ts` as an entry: the tsconfigs list it, and its import types `$localize`.
- `npm run knip` (`scripts/knip.mjs`) copies the files git knows about (tracked and new, not ignored; without `demo/`, `docs/` and the test media) to a temporary folder, links `node_modules`, and runs knip there. In the working tree the compiled `.js` next to each `.ts` hide every import (335 false "unused files").
- Delete the six unused upstream files from G4: `PasswordChangeRequest`, `UserModificationRequest`, `settings/IndexingDTO`, `Event2Args`, `EventLimit`, `FileDTOToPathPipe`. Upstream last changed `EventLimit` (`8d178692`, ported in S0) and `FileDTOToPathPipe` (`b45b8e56`, Angular stack, skipped); a later upstream edit to them is a modify/delete conflict, resolved by keeping the deletion.
- `npm run verify` runs knip after the spec type check. Tooling test for the file list.

**Commit 2 — parallel CI**

| Job | Runs | Needs |
| --- | --- | --- |
| `checks` | lint, spec types, knip, tooling tests, Vitest (no build) | — |
| `backend (sqlite)`, `backend (mysql)` | `build-en`, Mocha under c8 with `TEST_SQLITE` / `TEST_MYSQL`; MariaDB only in the `mysql` job | — |
| `coverage` | Coveralls `parallel-finished` for the two backend uploads | `backend` |
| `e2e (1/2)`, `e2e (2/2)` | `build-en`, Cypress on the specs from `scripts/cypress-shard.mjs` | — |
| `create-release` → `build-verify-docker-image` | unchanged | — |
| `ci` | fails unless every job above succeeded | all test jobs, Docker matrix |
| `publish-ghcr`, `push-docker` | unchanged | `ci` |

- `scripts/cypress-shard.mjs <shard> <total>` balances the specs by file size (greedy); every spec lands in exactly one shard, so a new spec needs no workflow change. Today: 79 s and 74 s of specs.
- The `build-verify-docker` gate is replaced by `ci`; there is no branch protection that names the old checks (checked 2026-11-29). `Container-Images.md` names `ci`.
- Tests that use no database run in both backend jobs (about 700: 1,313 tests on SQLite alone, 1,923 on both engines); that duplication is cheaper than another job.
- Target: about 4–5 minutes, set by the MariaDB backend job.

**Upstream (#1254, checked 2026-11-29 up to `e5e9f4cf`)**

| Upstream | Decision |
| --- | --- |
| `10977e7a` job and step timeouts | **Adapted** (user approval 2026-11-29): the `timeout-minutes` part, 45 min per test job and 20 min per test step; a hung run otherwise holds the runner for 6 hours. Its known-failure summaries, `expectToFail()`, OpenHandles and Playwright type check stay skipped. |
| `b68d9106` ffmpeg-static check | **Adapted** (user approval 2026-11-29) into both backend jobs: `npm ci` succeeds when the `ffmpeg-static` download fails, and the video tests then fail with `spawn ffmpeg ENOENT`. |
| `52fa08aa` Cypress in its own job | **Covered by G6**: Cypress runs in its own sharded jobs. Its "build Docker only after e2e passes" is not taken: the fork builds Docker in parallel and gates publishing on `ci`. |
| `9b2cb664` Coveralls may fail | **Covered**: already in the fork (`fail-on-error: false`), kept in both backend jobs and `coverage`. |
| `dd648c65` remove `@types/adm-zip` | **Covered**: the same change was made in G4 (#82). |

`e5e9f4cf` (#1436, lightbox loop-back) is not part of G6; it goes to the next upstream survey.

**Gates.** `npm run verify`; `npm run knip` reports a new unused file (probe); the tooling tests; the PR's CI run shows the new graph and the two shards together run all 15 specs; Coveralls shows one combined report. No application code changes besides the deleted files, so no Cypress or container run beyond CI.

**Done when.** The PR is merged; this section and section 2 mark G6 done with the PR number; the ledger rows above are updated; AGENTS.md describes `npm run knip` and the CI jobs.

## 9. Done when

- Every FI row in [Fork-Inclusions.md](Fork-Inclusions.md) is closed or has a recorded decision.
- Every S and U commit in the ledger's **Planned** section is **Ported** or moved back to **Obsolete / Skipped** with a reason.
- `node scripts/upstream-status.mjs --fetch --check` passes.
