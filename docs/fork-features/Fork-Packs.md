# Fork Packs: Hardening and Stack Catch-Up

Plan of 2026-11-28 for the work after the upstream port queue (P01–P17) was emptied. It has two parts:

- **FI packs**: the [Fork-Inclusions](Fork-Inclusions.md) candidates that still need work.
- **S packs**: the parts of the upstream stack PRs (#1220–#1303) that the fork skipped but can still use. S0 (strict TypeScript) was added later the same day with first priority. The ledger had marked them **Obsolete / Skipped**; the commits listed here are now **Planned** there.

The workflow is the one in [Upstream-Porting.md](Upstream-Porting.md): one branch per pack (`fork/<pack>-<topic>` for FI packs, `port/upstream-<pack>-<topic>` for S packs), an impact report and user approval before code changes, Mocha on SQLite and MariaDB for backend changes, Vitest for frontend changes, Cypress where the UI changes, `ng lint` with 0 errors, and container verification for runtime or Docker changes. Packs done one after another may go into **one PR to `master`** (CI only runs on PRs to `master`). Upstream commits used in an S pack get `cherry-pick -x` or an `adapted from` trailer, and the ledger row moves to **Ported**.

---

## 1. Decisions already made

| Topic | Decision | Reason |
| --- | --- | --- |
| Album delete check (upstream PR #1173) | **No code change; regression test only** (FI2). | The upstream PR was deleted (GitHub answers 404). `DELETE /albums/:id` is Admin-only and albums have no owner, because the optional album write roles of #1400 were skipped. |
| Request limits | **Already done** (Security-Updates S2). | Login 10/min, share login 15/min, OIDC 20/min, zip 20/min, and 600/min for any visitor who isn't logged in. A per-account lockout is optional and not planned. |
| Content-Security-Policy | **Part of FI1.** | User decision. Start as `Content-Security-Policy-Report-Only`, then enforce in the same pack once the browser checks pass. |
| Node 26 | **Move everything to Node 26** (development, CI and Docker images) once the tests pass on it. | User decision. Node 26 became LTS in October 2026. Upstream supports `^24.15.0 \|\| ^26.12.0` and builds its images on Node 26 (#1295). |
| Strict TypeScript | **Do it first** (S0). | User decision after upstream PR #1433: a validator that compiled in the fork failed upstream's strict build (a signal checked without being called, `null` returned as `ValidationErrors`). The fork skipped upstream's strict commits of #1301 as typing only, so its compiler misses null and `undefined` bugs that upstream's catches, and fork code offered upstream can fail there. |
| Zoneless | **Do it** (S4). | User decision: upstream has been zoneless since #1272 (`d2a4b3b8`), so future upstream frontend ports conflict less when the fork works the same way. Supersedes the F7 evaluation that kept Zone.js. |
| `inject()` instead of constructor injection | **Skip.** | Style only; `prefer-inject` stays off. |
| Playwright, `@ngx-loading-bar`, Coveralls / `@vitest/coverage-v8` | **Skip.** | Cypress, the fork's `TopLoadingBarComponent` and c8 stay. |
| Same-path thumbnail refresh (upstream issue #1178) | **Not planned.** | User decision: not this deployment's case. The [Derivative Cache Freshness plan](Derivative-Cache-Freshness-and-Regeneration-Plan.md) stays a proposal. |
| `fluent-ffmpeg` replacement (`f9476a3c`) | **Obsolete.** | The fork already runs ffmpeg through its own `spawn` wrapper (`FFmpegFactory`). |

---

## 2. Pack overview

| Pack | Topic | Size | Depends on | Security review |
| --- | --- | --- | --- | --- |
| S0 | Strict TypeScript and type-aware lint, as upstream | L | — | — |
| FI1 | HTTP hardening: security headers, CSP, origin check (done, #74) | M | — | **Yes** |
| FI2 | Access regression tests (album delete, covers) | S | — | **Yes** |
| FI3 | Thumbnail processing limits | S–M | — | Resource limits |
| FI4 | MySQL/MariaDB startup readiness | S | — | — |
| S1a | Runtime dependency catch-up | S | — | Mail and zip output |
| S1b | Test and lint tooling catch-up | M | S1a | — |
| S2 | Node 26 everywhere | S–M | S1a, S1b | Docker images |
| S3 | Drop `ngx-cookie-service` and `ngx-toastr` | M | — | Cookie handling |
| S4a | Signals for shared state (zoneless plan phases 0–5) | L | S3 | — |
| S4b | Zoneless cutover (phase 6) | M | S4a | — |

Suggested order: **S0 first**, then FI2 → FI3 → FI4 → S1a → S1b → S2 → S3 → S4a → S4b. The FI and S tracks do not depend on each other. S0 goes first because every later pack adds code that would otherwise need fixing again under strict.

---

## 3. FI packs

### FI1 — HTTP hardening (M, security)

Branch `fork/fi1-http-hardening`. Source ideas: pigallery2plus `SecurityMWs.ts` (implementation reference only, not a patch).

| Item | Scope | Notes |
| --- | --- | --- |
| Baseline headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options` / CSP `frame-ancestors`, `Cross-Origin-Opener-Policy: same-origin`, a restrictive `Permissions-Policy` | One middleware in `server.ts`, before the routers. Check the shared photo frame page (#1374 frame results): if it must be embeddable, keep it out of the frame rules or make them configurable. |
| HSTS | Only when a new setting turns it on (e.g. `Server.hsts`), and only on HTTPS requests (`req.secure`, which respects `Server.trustProxy`) | Never on by default: plain-HTTP and LAN setups must keep working. |
| Content-Security-Policy | First `Report-Only`, then enforced | Inventory what the build needs: Angular's inline styles, the Leaflet tile servers (configurable map layers), `data:`/`blob:` images, OIDC redirects, Markdown blog content and extension scripts. Document how an admin adds sources. |
| Origin check | On POST/PUT/DELETE, refuse a request whose `Origin` (or `Sec-Fetch-Site: cross-site`) does not match the server's own origin | A request without these headers is allowed and still needs the CSRF token. The host comes from `Host`, and from `X-Forwarded-Host` only when `Server.trustProxy` trusts the proxy. Respect `urlBase`. The OIDC callback is exempt. Answer `NOT_AUTHORISED` (403) without logging the user out on public endpoints. |

Tests: Mocha for each header (on and off), HSTS only on secure requests, origin accepted, refused and missing (behind a trusted and an untrusted proxy). Cypress: login, share login, upload, settings save, map and blog page with the enforced CSP. Update [Security-Updates.md](Security-Updates.md) and close the three rows in Fork-Inclusions.

### FI2 — Access regression tests (S, security)

Branch `fork/fi2-access-tests`. Mostly tests; fix only what a test finds.

- A non-admin (User, Guest, sharing session) cannot delete an album: 403, and the album still exists.
- Folder covers respect the session projection, `Users.allowDirectoryList` / `blockDirectoryList` (P03) and folder shares: a cover never comes from a hidden folder or a filtered medium, also for parent folders and through the projection cache (`ProjectedCacheManager`).
- Docs cleanup in [Fork-Inclusions.md](Fork-Inclusions.md).

### FI3 — Thumbnail processing limits (S–M)

Branch `fork/fi3-thumbnail-limits`. Source idea: pigallery2plus `PhotoProcessing.ts` (implementation reference only).

| Item | Scope | Notes |
| --- | --- | --- |
| Animated images | Limit frames and total pixels for animated GIF/WebP before Sharp decodes them | Fall back to a still first frame above the limit. Test with a large generated animation. |
| Failed thumbnails | A thumbnail that failed (unreadable source) is generated again once the source can be read | Check what the frontend and `PhotoWorker` keep today; no endless retry loop. |

Same-path refresh of changed files (upstream issue #1178) is **not planned**: it does not occur in this deployment (user decision, 2026-11-28).

### FI4 — MySQL/MariaDB startup readiness (S)

Branch `fork/fi4-db-startup`.

- `docker/docker-compose/with-mysql/docker-compose.yml`: a MariaDB `healthcheck` (`healthcheck.sh --connect --innodb_initialized`) and `depends_on: condition: service_healthy`; keep `bin/wait-for` as a fallback for older Compose versions.
- Backend: retry the first database connection with backoff (bounded attempts, logged), instead of exiting on `ECONNREFUSED` while the database starts.
- Tests: Mocha for the retry (fails after the limit, succeeds when the database comes up); Compose check in the 8086 test container.

---

## 4. S packs (from the upstream stack PRs)

### S0 — Strict TypeScript and type-aware lint (L, first priority)

Branch `port/upstream-s0-strict` (one PR; split per phase if the review gets too large). Upstream did this for the frontend in F1/F4 (#1249, #1266, merged with #1275) and for the backend, common code and tests in its quality phases Q1–Q4 (#1287, #1292, #1293, #1294, merged with #1301). Upstream's per-area commits are the reference; the fork fixes its own code, it does not copy upstream files.

Errors the fork has today (`tsc --noEmit` with one flag added, master `cd6b339f`, 2026-11-28):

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
6. Type-aware lint: `tseslint.configs.recommendedTypeChecked` with `projectService`, upstream's `only-throw-error` (allow `ErrorDTO`), `unbound-method` off for routers, then `no-explicit-any` as an error once the explicit `any` are replaced (upstream Q3/Q4: `41b5be03`, `c001fc8f`, `8431eb7c`, `63ef0332`, `4b463730`, `fe289501`). This closes Techdebt T8's `any` cleanup. Upstream's modernisation guardrails (`prefer-inject`, `prefer-signals`, OnPush) stay out: see the decisions above and S4.

Rules for the pack:

- Fix types, not behaviour. Where a null check reveals a real bug, fix it in its own commit with a test, and list it in the PR.
- Prefer narrowing and explicit `| null` / `| undefined` over non-null assertions (`!`); every remaining `!` needs a reason the reviewer can check.
- Gates: `tsc` for backend, frontend app and specs; `npm run build-en`; `ng lint` with 0 errors; full Mocha on SQLite and MariaDB; full Vitest; Cypress smoke (`bootstrap.cy.ts`, `share.cy.ts`, `gallery.cy.ts`); a run of the 8086 container.
- Update AGENTS.md (the `strict: false` note under "Root `tsconfig.json` vs CommonJS Backend"), [UPGRADE_PLAN.md](UPGRADE_PLAN.md) and [Techdebt.md](Techdebt.md) T8.
- Not taken: `f6401c05` (backend `nodenext`; the fork has used NodeNext since its upgrade Step 3).

### S1a — Runtime dependency catch-up (S)

Branch `port/upstream-s1a-runtime-deps`. Adapted from `016763dd` (#1285, inside #1296).

| Package | Fork | Upstream | Check |
| --- | --- | --- | --- |
| archiver | 7.0.1 | 8.0.0 | Zip download: names with accents, a file deleted during the download, client abort (AUD11). |
| ejs | 3.1.10 | 7.0.2 | Every template that uses it (email, `index.html` rendering). |

Compare upstream's tests of `da27bf81` (email, zip and `index.html` before the upgrade) with the fork's and add what is missing.

### S1b — Test and lint tooling catch-up (M)

Branch `port/upstream-s1b-test-tooling`. Adapted from `d08f1559` (#1296) and `5b98e12f` (#1265).

mocha 11 → 12, chai 5 → 6, deep-equal-in-any-order 2.2, jsdom 31, eslint 9 → 10 (with `@eslint/js` and plugins that support it; check angular-eslint and typescript-eslint), xlf-google-translate 2, Cypress 15 → 16. Keep c8, `test/root-hooks.cjs` and the Chokidar 6 pin; run `npm ls --all` after the lockfile changes. The full Mocha suite (both engines), Vitest, Cypress and `ng lint` must pass unchanged.

### S2 — Node 26 everywhere (S–M)

Branch `port/upstream-s2-node26`. Adapted from #1295 (`0879fc39`, `6277afeb`, `5b7a9d8a`).

- First run all suites on Node 26 with the current lockfile: native modules `better-sqlite3`, `bcrypt`, `sharp` (built against libvips 8.18.7), `lmdb`, `msgpackr-extract`.
- If they pass: `.nvmrc` to the Node 26 LTS patch, `engines.node` to `>=26.12.0 <27`, CI on Node 26, Docker images on `node:26-trixie(-slim)` and the matching Alpine base (upstream uses Alpine 3.24). Keep `docker/build-libvips.sh` and the codec checks (JPEG XL, HEIC, RAW).
- Update the Node notes in AGENTS.md (ABI number, minimum version) and the README.
- The experimental ARMv7 image is unaffected; it stays unpublished.

### S3 — Drop `ngx-cookie-service` and `ngx-toastr` (M)

Branch `port/upstream-s3-drop-libraries`. Adapted from `6c976a37` (#1239) and `faf4d5c4` (#1240), both inside #1262.

- `ngx-cookie-service` → a small cookie helper. The CSRF cookie must still be read and sent by `NetworkService`. Upstream's removal of the session-cookie check in `AuthenticationService` applies too (the session cookie is `httpOnly`).
- `ngx-toastr` → a small notification service and component. This removes the Angular peer override in `package.json`. Keep the fork's session-ended toast, the P15b server-notification layout and the P11 error toasts; restyle for the Classic and Prism themes.
- Fork already has its own clipboard and device services (Techdebt R2, R3). Take upstream's hidden-textarea fallback for plain HTTP, where `navigator.clipboard` does not exist; the fork's `ClipboardService` has none.

### S4a — Signals for shared state (L)

Branch `port/upstream-s4a-signals` (may be split per phase). Follows [ZONELESS_MIGRATION_PLAN.md](ZONELESS_MIGRATION_PLAN.md) phases 0–5, using upstream #1272 as the reference: E1 auth and user state (`11aee6f0`), E2 gallery content pipeline (`874c5152`), E3 settings and admin (`28994f9b`), E4 remaining services (`6a4b1df0`), E5 template bindings (`516486d8`, `ed93fc37`, `2cacf685`), E8 lightbox decoupled from the grid (`7286b06f`).

- Adapt to the fork's code (continuous Timeline, `GridLayout`/`GridScroller` from PR #45, Prism, the fork's lightbox and gestures); do not copy upstream components.
- `ChangeDetectionStrategy.Eager` stays unless the impact report shows a reason; upstream's OnPush commits (E6) are optional and decided per area.
- Each phase must pass its exit requirement from the zoneless plan while Zone.js is still on.

### S4b — Zoneless cutover (M)

Branch `port/upstream-s4b-zoneless`. Adapted from `d2a4b3b8` (#1248).

- `provideZonelessChangeDetection()`, remove `zone.js` from the polyfills and dependencies.
- Gates: full Vitest suite, `npm run build-en`, full Cypress suite (including `bootstrap.cy.ts` for the date and time pickers), and browser checks of thumbnail loading, Timeline scrolling and Back restore, lightbox navigation and slideshow, uploads, map and settings.
- Update AGENTS.md (Angular 22 notes), [Upstream-Porting.md](Upstream-Porting.md) (frontend component row), [Techdebt.md](Techdebt.md) F7 and the zoneless plan's status.

---

## 5. Done when

- Every FI row in [Fork-Inclusions.md](Fork-Inclusions.md) is closed or has a recorded decision.
- Every S commit in the ledger's **Planned** section is **Ported** or moved back to **Obsolete / Skipped** with a reason.
- `node scripts/upstream-status.mjs --fetch --check` passes.
