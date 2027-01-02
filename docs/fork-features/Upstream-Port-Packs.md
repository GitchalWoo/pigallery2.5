# Upstream Port Packs

Execution plan for porting every remaining upstream change from [bpatrik/pigallery2](https://github.com/bpatrik/pigallery2) up to watermark `c36b1fdc` (2026-11-21), extended by later surveys up to `0d5bafd2` (surveyed 2027-01-02). The plan is meant for an agent working **one pack at a time, one PR per pack**.

- How to port (workflow, impact report, conflict rules, tests, PR process): [Upstream-Porting.md](Upstream-Porting.md).
- Status of every upstream PR and commit: [Upstream-Ledger.md](Upstream-Ledger.md).
- This file only says **what goes into which PR, in which order, and which decisions are already made**.

---

## 1. How the work is split

The workflow for every pack — presence check, impact report and approval, porting, tests, ledger, PR — is in [Upstream-Porting.md](Upstream-Porting.md). This section only covers how the plan is laid out.

1. **One pack = one branch = one PR**, named `port/upstream-p<NN>-<topic>`. A pack may be split into smaller PRs (rule 5). Packs are merged together only by a user decision recorded in section 2 (P07 went into P08).
2. **Packs run in the numbered order.** Start a pack only after the packs it depends on (section 3) are merged to `master`. A `C<N>` card is fork CI work inserted between packs; it runs where section 4 places it (C1 runs after P09, before P10).
3. **Order follows upstream chronology where packs share files.** Upstream merged #1205 (directory access) before #1212, #1372, #1380 and #1383, and merged #1198 before its virtual grid. The fork already ported some later changes without those earlier ones (PR #42, PR #45). Porting the remaining base changes first, and their followers after them, keeps each conflict in one PR.
4. **Security-sensitive work is isolated.** Uploads (P02), directory access (P03), sharing (P04), OIDC (P05) and session handling (P06) each have their own pack, so a reviewer can read them with the fork's hardening rules in mind.
5. **Split a pack when it grows too large.** If a pack exceeds about 60 changed source files (excluding `.xlf`) or mixes backend and UI review, split it into `p<NN>a`/`p<NN>b` along the line given in the pack. The first part must leave `master` working and must fail closed.
6. **Only P03 and P04 may change the database schema.** P03a added the version 45 `DatabaseMigrations` step. P04 may add one additive step for `SharingEntity.preventDownload` (#1392), tested like P03a on populated SQLite and MariaDB databases. Any other pack that seems to need a schema change or a `DataStructureVersion` bump stops and asks the user.
7. **Pack tables list the expected scope and fork-specific notes.** A "Notes" entry is a requirement for that commit; a "verify" note means the commit is likely already in the fork.

---

## 2. Decisions already made

| Topic | Decision | Reason |
| --- | --- | --- |
| Pack boundaries | **One PR per pack.** P07 was merged into P08 by decision (see below). | Small PRs keep individual ports reviewable and bisectable. |
| P07 + P08 | **One pack, P08** (branch `port/upstream-p08-search`). | User decision before P08: both rework the LIKE conditions of `SearchManager`; one branch resolves them once and tests the final code on SQLite and MariaDB. The automated tests are the gate, not the diff size. |
| #1380 accent-insensitive SQLite search | **Port as upstream**, default off (P08). No extra folding of `ł`/`ø`/`ß`. | Keeps SQLite results identical to MariaDB `utf8mb4_general_ci`, which does not fold those letters either. Document that `ł` → `l` does not match. |
| #1198 sort/group by directory | **Port** (P09), after the search packs. | Wanted feature. It must be re-implemented inside the fork's `GridLayout`/`GridScroller` from PR #45, not cherry-picked into the old grid. |
| #1378 upload move into the gallery | **Never `rename()` over a target.** | Upstream `fs.promises.rename()` silently replaces an existing file and breaks the fork's `wx` no-overwrite guarantee. Use `fs.promises.link()` + `unlink()` (fallback `copyFile(..., COPYFILE_EXCL)` + `unlink()` on `EXDEV`/`EPERM`). The target path comes from `SafePath.resolveForWrite`. |
| #1414 log file location | **Contained.** `Server.Log.file` resolves inside the configured data folder via `SafePath`; paths outside it are rejected and logged. | Upstream `ProjectPath.getAbsolutePath(file)` lets an admin setting create files anywhere the process can write. |
| #1205 schema | **`DatabaseMigrations` step**, no drop-and-rebuild. | New nullable columns: `UserEntity.allowDirectoryList` / `blockDirectoryList`, `SharingEntity.directoryQuery`. `SharingEntity.searchQuery` becomes nullable, which needs a table rebuild on SQLite. Test the migration on populated SQLite and MariaDB databases. |
| #1205 SQLite LIKE escaping (in `0583c8c8`) | **Skip that hunk.** | The fork has its own escaping (`ESCAPE '\\'`). Keep the user-cache fix from the same commit. |
| #1205 split | **P03a** backend, migration and tests (PR [#48](https://github.com/GitchalWoo/pigallery2.5/pull/48)); **P03b** UI (PR [#49](https://github.com/GitchalWoo/pigallery2.5/pull/49)). | P03 changed 59 `src/` files upstream and mixed backend and UI review. |
| `39ce8072` media lists | **Port as upstream.** A `directory:` search in `Users.allowQuery` / `blockQuery` only filters media; folders are hidden by the directory lists. | User decision during P03a. `ConfigDiagnostics` warns at startup when the global media lists contain a directory search; `user-rights.md` explains the upgrade. |
| `e25f3fda` `NOT_AUTHENTICATED_SHARING` | **Only for requests that carry a sharing key.** Other unauthenticated requests keep `NOT_AUTHENTICATED`. | The fork client clears the user on `NOT_AUTHENTICATED`; upstream answers every unauthenticated request with the sharing code. |
| #1370 `c76f1daf` "Log out on NOT_AUTHORISED for every request" | **Adapt.** | Keep the fork guard: log out only when `isAuthenticated()` is true and the URL is not `/user/me`, `/login` or `/logout`. Otherwise the 401 loop returns. |
| `#1372` deep link and session banner | **Moved from "small fixes" to P06**, after #1205. | They touch `navigation.service.ts` and `authentication.service.ts`, which #1205 also changes. Upstream applied them after #1205. |
| `12bccc5a` mysql2 upgrade | **Skip the dependency part**, compare the escaping part. | The fork manages its own database driver versions. |
| `f6b22cdd` "keep users on scheme updates" | **Skip that hunk**, compare the OIDC strict mode. | `DatabaseMigrations` already keeps users. Strict mode must not weaken `AUD2`. |
| #1387 publish extension kit, #1388 enum move for the kit | **Skip.** | The fork does not publish an extension kit. The #1388 enum move churns 35 files for no runtime gain. Reopen if the fork starts publishing the kit. |
| Stack PRs (#1220, #1221, #1255, #1259, #1262, #1265, #1296, #1301) | **Sweep runtime hunks once** (P15); framework migration stays skipped. | Upstream mixed a few bug fixes into the framework PRs. |
| #1259 GitHub Actions versions (`824b9f32`) & HEALTHCHECK exec form (`cfe33e6e`) | **Adapt/port in C1**, not P15. | `824b9f32` adapts all four workflow files (`build.yml`, `codeql-analysis.yml`, `dockerfile-hadolint.yml`, `docs.yml`) because `build.yml` overlaps the Docker job lines that C1 rewrites. `hadolint/hadolint-action@v3.5.0` fails on `DL3025`, so `cfe33e6e` (exec-form `HEALTHCHECK` in all three Dockerfiles) is cherry-picked in C1 as well; only `5a91bb72` (Coveralls frontend coverage) stays skipped. |
| Template accessibility (PR [#55](https://github.com/GitchalWoo/pigallery2.5/pull/55), upstream `23eb43d7`) | **Ported templates must pass the accessibility lint errors.** | Since PR #55 the six `templateAccessibility` rules are errors. Upstream templates written before `23eb43d7` (e.g. clickable `div`s in P09–P12) are adapted to buttons, or to a role, `tabindex` and Enter/Space handlers, while porting. |
| `c7564ca8` lazy column collation | **No schema version change** (P14). | User decision during P14. Production loads the config before the entities are imported, so existing MySQL/MariaDB columns already have `utf8mb4_bin`; only test processes that switch engines were affected. Upstream did not bump the version either. A metadata test checks the per-engine charset and collation. |
| P15 split | **P15a** backend, **P15b** frontend, then **P16**: three stacked PRs merged in order. | User decision before P15: the sweep found about 13 backend and 8 frontend fixes, mixing backend and UI review (rule 5). |
| Frontend file caching (`df5e7e6f`) | **Every frontend file `no-cache`** (ETag revalidation); no 365-day `immutable`. | User decision before P15: the fork's lazy chunks have the same names in every language and keep their hashes in a translation-only release. Tracked as Techdebt T9. |
| `/search/<text>` links (`13270618`) | **Frontend links only** fall back to a text search; the API keeps answering `INPUT_ERROR` to a query that is not JSON. | User decision before P15. |
| P15 optional items | **Port** the toast layout (`78ed0401`), the timestamp pickers (`b025d5bc`, reverted in P16: it made the date picker loop) and the backend hardening of #1301. **Skip** preloading Albums and Faces (`b625c8a4`, performance only). | User decision before P15. |
| Upstream Playwright, e2e fixtures, translations, release tooling | **Skip** (unchanged). | See the ledger. Behavior is covered by Vitest, Mocha and Cypress instead. |

---

## 3. Pack overview and dependencies

| Pack | Topic | Effort | Depends on | Security review |
| --- | --- | --- | --- | --- |
| P01 | Small independent fixes | S | — | Log file containment |
| P02 | Streaming uploads | M–L | — (independent of P01) | **Yes** |
| P03 | Directory access & folder sharing core (#1205) | L | P01 | **Yes** |
| P04 | Sharing follow-ups (#1374, #1392) | M | P03 | **Yes** |
| P05 | OIDC & `urlBase` follow-ups | M | P03 | **Yes** |
| P06 | Session UX & API error statuses | M | P03, P05 | **Yes** |
| P07 | Merged into P08 | — | — | — |
| P08 | Search fixes & accent-insensitive search (#1380, #1383, #1214) | M–L | P03, P06 | Escaping, directory lists |
| P09 | Sort/group by directory & navigator | M | P08 | — |
| C1 | Faster Docker verification in CI (fork work) | S–M | — | Workflow permissions and cache writes |
| P10 | Grid & lightbox parity | M | P09 | — |
| P11 | Loading, empty & error states | M | P03, P06 | — |
| P12 | Prism shell, admin & PWA polish | M | P11 | — |
| P13 | Indexing, extensions & config | M | — | Extension reload |
| P14 | Test infrastructure, regressions & cache correctness | M | P03–P08 | Projection cache invalidation |
| P15a | Stack-PR sweep, backend | S–M | P14 | Cache headers, language redirect |
| P15b | Stack-PR sweep, frontend | S–M | P15a | — |
| P16 | JPEG XL support | S | P15a (`SupportedFormats` fix), P15b (queue order) | — |
| P17 | Search too large for the database (#1431) | S | P06 (error statuses), P11 (search error state) | — |
| P18 | Lightbox loop-back, stale person counts (#1436, #1437; ported in [PR #104](https://github.com/GitchalWoo/pigallery2.5/pull/104)) | S | — | — |
| P19 | Indexing, metadata and backend fixes (#1446, #1448, #1449, #1450, #1460, #1463) | S–M | — | Schema step 47 → 48; config save on extension delete |
| P20 | Search bar and query builder (#1444, #1445, #1447) — **deferred** | L | P19 (queue order) | — |
| P21 | Grid scrolling: timeline rail, phone handle, drag navbar hiding (#1458, `ab918f63`, #1510) — **deferred** | M | — | — |
| P22 | Protect settings when config loading fails (#1465, selective; ported in [PR #117](https://github.com/GitchalWoo/pigallery2.5/pull/117)) | S | P19 | Preserve saved secrets and role checks |
| P25 | Security & access-control hardening (#1513, #1478, #1487, #1488, #1484, #1496, #1486, #1499, #1501; ported in [PR #121](https://github.com/GitchalWoo/pigallery2.5/pull/121)) | M | P22 | **Yes** (XSS, sharing isolation, sandbox, OIDC, timing) |
| P26 | Search & allow/block list hardening + media-type search (#1438, #1485, #1489–#1495, #1497, #1498; ported in [PR #122](https://github.com/GitchalWoo/pigallery2.5/pull/122)) | M | P25 (queue order) | **Yes** (DoS, fail-closed projections, query validation) |
| P23 | Large listings, client cache and server timing (#1466; ported in [PR #123](https://github.com/GitchalWoo/pigallery2.5/pull/123)) | M | P22 (queue order) | Preserve cache ownership and response headers |
| P24 | Faster listing serialization (#1467; ported in [PR #125](https://github.com/GitchalWoo/pigallery2.5/pull/125)) | M | P23 (measure separately) | Preserve visibility and packed data |
| P27 | Performance, reliability & backend follow-ups (#1470, #1473, #1427, selective #1506/#1433/#1503, #1507, `4853fe59`, `7307125f`) | M | P23, P24 | Keep FI3 atomic writes, SMTP timeouts, log containment |
| P28 | Media metadata, face thumbnails & indexing folder (#1483, `b3455649`, #1346, #1509) | M–L | P27 (queue order) | **Schema step 48 → 49** (`PersonJunctionTable.hasThumbnail`); `SafePath` on `IndexingJob` |
| P29 | Frontend display polish: DPR thumbnails, lightbox preload, folder tiles (#1216, #1512, #1517) | S–M | — | Preserve Prism styling & fork lightbox |

P02 and P13 do not depend on other packs and can be done whenever convenient.

---

## 4. Packs

For PRs listed without hashes, enumerate commits with step 3 of [Upstream-Porting.md](Upstream-Porting.md):

```bash
m=$(git log --merges --format=%H --grep="Merge pull request #<PR> " dc456950..upstream/master | head -1)
git log --no-merges --reverse --format='%h %s' $(git merge-base $m^1 $m^2)..$m^2
```

### P01 — Small independent fixes (S)

Branch `port/upstream-p01-small-fixes`. PR title topic: `small independent fixes (#1418, #1414, #1379, #1381, #1371)`.

| Commit | Change | Notes |
| --- | --- | --- |
| `4b416523` (#1418) | Styled pin on the info panel map before the folder map loads | No conflicts in a dry run. The CSS moves into global `styles.css`; it must not break Prism. |
| `0b72047c` (#1418) | Info panel map recenters when switching photos | Conflicts in `info-panel.lightbox.gallery.component.{html,ts}`. Vitest spec for pin and recentering. |
| `d80050bb` (#1414) | `Server.Log.file`, rotated at 10 MB | Conflicts in `Logger.ts`, `PrivateConfig.ts`, config snapshot. Apply the containment decision (section 2): a rejected path is logged, file logging stays off, the server keeps running. Add a `ConfigDiagnostics` warning for a rejected or unwritable path. Update the Fail2Ban guide. Port `Logger.spec.ts` and add tests for rotation (`.1` file) and rejected traversal/outside paths. |
| `23e9b9b2` (#1379) | Confirm before deleting an album | Conflicts in `album.component.{html,ts}`. Vitest spec. |
| `13b54a9b` (#1381) | Folder zip named after the folder (`res.attachment`) | Not in fork yet. Conflicts only in tests; port the Mocha tests. |
| `01790a52` (#1381) | Toast when downloading a deleted file from the lightbox | Vitest spec. |
| `053ea9f7` (#1371) | Map marker at latitude 0; short GPX track stats | Vitest spec. |
| `7b5b6e51` (#1371) | Join query params of the zip download link | Vitest spec. |
| `85edb8da` (#1371) | Wrap long face names on phones | CSS only. Prism styling wins. |

Ledger selective rows to update: #1371, #1379, #1381.

Browser checks:
- the info panel map shows a pin and recenters on the next photo;
- album delete asks for confirmation;
- a folder zip downloads with the folder's name;
- `Server.Log.file` creates and rotates the file inside the data folder.

The 8086 container check is not needed: no auth, session or upload changes.

### P02 — Streaming uploads (M–L, security)

Branch `port/upstream-p02-uploads`. Commits in this order:

| Commit | Change | Notes |
| --- | --- | --- |
| `c98c2151` | Harden upload filenames; block `pg2conf` and `svg` uploads | Upstream base for #1378's `blockedExtensions`. Keep `SafePath`. |
| `1e65ca19` (#1274) | Keep accented letters of uploaded file names | Keep the fork's filename sanitizing. |
| `4ebb11e5` (#1378) | Stream to `TempFolder/upload`; `Upload.maxFileSizeMB` | Default `maxFileSizeMB` = **50**. Keep `MAX_CONCURRENT_UPLOADS = 5` and the 10-file limit. Apply the move-without-overwrite decision. Remove stale temp files at startup. |
| `b22d438a` (#1378) | Uploader names rejected files, explains unwritable folders, offers retry | Keep PR #41 `DirectoryNotFound` handling. The fork has no upstream toast system: apply it to the uploader's progress cards; Vitest for `uploader.service` and the uploader component. |
| `6d52e24d` (#1378) | nginx examples allow 500 MB + `proxy_request_buffering off` | **Not applied** (decided during P02): keep `55m` with request buffering on, so slow clients cannot hold the 5 upload slots; only the comments in the docker-compose and NPM guides change. |
| `9c3e7e2b` (#1378) | Remove temp files before answering | Also on error paths. |

Required tests (Mocha):
- an existing target file is never replaced;
- concurrent uploads of the same name: exactly one succeeds;
- oversized file rejected while the others in the request succeed;
- no temp file is left after success, rejection or a client abort;
- traversal names stay rejected.

Container check: upload through the 8086 instance.

### P03 — Directory access & folder sharing core (L, security, schema)

Split into **P03a** (backend, migration, tests; branch `port/upstream-p03a-directory-access`, PR [#48](https://github.com/GitchalWoo/pigallery2.5/pull/48)) and **P03b** (branch `port/upstream-p03b-directory-access-ui`, PR [#49](https://github.com/GitchalWoo/pigallery2.5/pull/49)).

**P03b scope** (what P03a left out): the frontend hunks of `2615d2a5` (share dialog with folder sharing and "Include subfolders", users settings lists, `ContentLoaderService` folder-not-found navigation, navigator breadcrumb parents, `ShareService.getDefaultRoute` / `getPublicSharing` / `dropSharing`, logout of a sharing without password), of `39ce8072` (sharing lists, share popup copy button, `directory-search-list` editor, settings entry, `TextSearchMatchingTypes`), of `0583c8c8` (gallery cache dropped on user change, Cypress `share.cy.ts` scenarios), and the `ShareService` default-view hunk of `d12e0936`. Prism styling, fork component style, Vitest for each adapted behavior.

| Commit | Change | Notes |
| --- | --- | --- |
| `e25f3fda`, `a041087a`, `d12e0936` | Password-protected share logout loop, auth follow-up, default share view options | Upstream base of #1205 (Oct 18). Fork already has default view options (`a6f7f6bd`); port the fixes only. |
| `2615d2a5` (#1205) | `DirectoryAccess`, allow/block lists, folder sharing, `DIRECTORY_NOT_FOUND`, `req.directoryAccess`, `authoriseDirectory` | Core. Keep `SafePath`, signed/CSRF cookies, SHA-256 projection keys. |
| `4d5a77ba` (#1205) | ignore files | `.gitignore` only; merge with the fork's entries. |
| `39ce8072` (#1205) | Sharing lists, 404 for media, list editor fixes | |
| `0583c8c8` (#1205) | Sharing tests, user cache fix | Skip the LIKE-escaping hunk. Convert the e2e tests to Mocha and Cypress (`test/cypress/e2e/share.cy.ts`). |
| #1212 omitted hunks of `22088d3a`, `c363b088` | `DirectoryAccess` parts of session revocation left out by PR #42 | Re-read both commits and port only the `DirectoryAccess` / `SessionContext` hunks. |
| `32d5d33f` | `GalleryMWs.listDirectory` stops calling `AuthenticationMWs` | Was Deferred. |
| `db893d56` route check (#1385) | `authoriseDirectory` on upload routes | Was Deferred. |
| #1367 | Test that a sharing guest sees nothing outside the shared folder | Port as Mocha. This is the main regression test of the pack. |

Migration: write the next `DatabaseMigrations` step and bump `DataStructureVersion` once. Test an upgrade from current `master` on SQLite and MariaDB with users and shares present.

Required tests:
- block list beats allow list;
- search, random, zip, thumbnail and projected-cache paths all honor directory access;
- shared folder with password and expiry;
- unknown folder returns `DIRECTORY_NOT_FOUND` without leaking existence.

### P04 — Sharing follow-ups (M, security)

Branch `port/upstream-p04-sharing`.

| Commit | Change | Notes |
| --- | --- | --- |
| `b41608d6` (#1374) | Admin can update another user's sharing | Was Deferred. Check the fork's role rules from PR #44. |
| `c0bc7229` (#1374) | Random link matching nothing → plain-text 404 | |
| `a369c245` (#1374) | One page for invalid or expired sharing links | Was Deferred. |
| `78e24893` (#1374) | Invalid-link page when a sharing ends while open | Touches `error.interceptor.ts`; keep the 401 guard. |
| `ec95c780` (#1374) | Keep the sharing link in a guest's address bar | |
| `d90170bb` (#1374) | Full-screen message for a photo frame that matches nothing | |
| `251d002f` (#1392) | "Prevent downloading" option on shares | Server-side enforcement on zip, original-file and download routes is required, not only hidden buttons. |
| #1351 | Backend sharing tests | Reuse the applicable scenarios. |

`fa70a527` stays skipped (translations).

### P05 — OIDC & urlBase follow-ups (M, security)

Branch `port/upstream-p05-oidc-urlbase`.

| Commit | Change | Notes |
| --- | --- | --- |
| #1170 | Share links honor a non-root `urlBase` | |
| `52ebed29` | `Config.Server` URL helpers for all app links | Compare with the fork's OIDC `urlBase` redirect; keep one helper. |
| `e007799f` | OIDC with non-RS256 IdPs, userinfo-only claims | Extend the `MockOIDCServer` tests. |
| `f6b22cdd` | OIDC strict security mode | Skip the "keep users on scheme updates" hunk. Strict mode must stay at least as strict as `AUD2`. |
| `fe16aead` (#1303) | Settings warning for an `http://` issuer | Rest of #1303 stays skipped. |
| #1349 | Backend tests: users, no login, fresh install, `urlBase` | Reuse the scenarios that fit. Keep `admin-bootstrap.txt` behavior. |

Verify interactively with the Dex container (see AGENTS.md).

### P06 — Session UX & API error statuses (M, security)

Branch `port/upstream-p06-session-ux`.

| Commit | Change | Notes |
| --- | --- | --- |
| `207eef3f` | Error message formatting | |
| `6abd72d6`, `ba061baf` (#1370) | Every API error carries its HTTP status | Update fork Mocha expectations. Check CSRF and `RateLimiter` responses keep their codes. |
| `c76f1daf` (#1370) | Log out on NOT_AUTHORISED | **Adapt** (see decisions). Add Vitest cases for the 401 loop. |
| `14122e83` (#1372) | Return to the deep link after login | Validate the return URL as same-origin app path (no open redirect). |
| `7de24347` (#1372) | "Session ended" toast | |
| `93cfd4b5` (#1372) | Clear the password after a wrong login | |
| `527c8abc` (#1379) | Admin cannot lower their own role | Compare with PR #44's checks first; may already be covered. |
| `09baecd1` (#1379) | Normal user sent from admin page to the gallery with a warning | |
| `6c74f3e1` (#1379) | Show setting limits; refuse out-of-range values | |
| #1348 | Backend API error tests | Reuse scenarios. |

`4cfcebfc`, `8c624135` (#1370), `f31ddcc4`, `451bd3a8` (#1372) stay skipped (e2e markers, AGENTS.md, lockfile).

#1423 (`8b5f2bae`, OIDC login errors on the login page and no server paths in error messages) joined P06: with real HTTP statuses a failed OIDC callback would otherwise show a raw JSON 401/403 in the browser.

### P07 — merged into P08

P07 (search correctness) was merged into P08 by a user decision; its commits are listed there.

### P08 — Search fixes & accent-insensitive search (M–L)

Branch `port/upstream-p08-search`. Depends on P06: the HTTP status of `LocationLookUp_ERROR` comes from its error mapping.

| Commit | Change | Notes |
| --- | --- | --- |
| `12bccc5a`, `eb9b96b4` | SQL escaping fixes | Already in the fork (`ESCAPE '\\'` only on SQLite, `mysql2`). Record only. |
| `0d262ff3` | Report an invalid search query instead of crashing on a missing value | The throw is in the fork; port the album warning and the test. |
| `dea51c73` | Saved-search albums by date range | Vitest for query builder and albums. |
| `a9066201` (#1274) | Search fields are valid when they have no errors | |
| #1214 (`777914e7`, `4bce12ab`) | Phone Enter key launches search, also in the search dialog | Vitest + Cypress instead of Playwright. |
| #1214 (`dc3aa0a0`) | Every button gets a `type` | Re-done on fork templates with the `button-has-type` lint rule, not cherry-picked. |
| `e0d265c6` (#1380) | `Database.sqlite.accentInsensitiveSearch` (default off) | Keep `ESCAPE '\\'` handling. |
| `38fc861f` (#1380) | Text cache; skip empty columns | |
| `74473bc5` (#1380) | Bold typed text in autocomplete across accents | Vitest (`AutoCompleteRenderItem`). |
| `3a8428de` (#1380) | Performance warning in settings and docs | |
| `3f7f68ff` (#1380) | `fold()` once per keyword; Greek final sigma | |
| `7177c0e1` (#1380) | `LocationLookUp_ERROR` on geocoding failure | Brings `SearchErrors.spec` deferred from P06. |
| `8bb42c88`, `f70ed4bc` (#1383) | Accent-aware directory allow/block lists | Security: MariaDB already ignores accents in SQL, so the JS check must too. |

Document the `ł`/`ø`/`ß` limitation in `docs/user-guide/configuration.md`. `e8dd72cb` stays skipped.

### P09 — Sort/group by directory & navigator (M)

Branch `port/upstream-p09-directory-sort`. **Ported** in PR [#56](https://github.com/GitchalWoo/pigallery2.5/pull/56). The PR #45 grid needed no layout change: its segments carry the whole `MediaGroup`, so only the header and scroll-label cases and the sorting logic were added.

| Commit | Change | Notes |
| --- | --- | --- |
| `8f06e072`, `68f0f0fb`, `19f02757` (#1198) | Sort/group by directory path, search only, tree order | Re-implement grouping in `GridLayout`/`GridScroller`. Check the Timeline still groups by date. Skip translation commit `75299af5`. |
| `97dfe73a` (#1371) | Group by name, accent-aware | Uses P08 helpers. |
| `91e374dc` (#1371) | Flatten only the folder and its subfolders | |
| #1343 (`e60006ac`) | Breadcrumb Home links to `/gallery` | |
| `9fe9eaaf` | Sort/group menu stays on screen on phones | Check against Prism. Since PR #55 the menu items are `<button>`s (with `span` labels), not `div`s: adapt the upstream CSS selectors to that markup and keep the keyboard Cypress spec (`accessibility.cy.ts`) passing. |

### C1 — Faster Docker verification in CI (S–M)

Branch `ci/docker-verify-speed`. **Done** in PR [#57](https://github.com/GitchalWoo/pigallery2.5/pull/57). Fork CI work, not an upstream port; it runs after P09 and before P10. Upstream's `ci.yml` (at `3b61ddc9`) builds Docker the same way as the fork (QEMU, one shared cache scope, Docker after the tests), so no upstream change speeds this up or conflicts with it.

Baseline from PR #55 (run `45896904201`): no Docker layer came from the cache. Tests took 8 min, then Debian 24 min and Alpine 7 min. Debian arm64 under QEMU spent 897 s compiling libvips (106 s on amd64), 194 s building Sharp (35 s) and 345 s installing runtime packages (54 s). The Actions cache held 10.9 GB against the 10 GB limit, so the least recently used entries were being evicted.

| Step | Change | Notes |
| --- | --- | --- |
| 1 | `build-verify-docker-image` needs only `create-release`; `push-docker` needs `[test, build-verify-docker]` | Docker runs alongside the tests, saving about 8 min. Publishing still waits for both. |
| 2 | Verify each distro and architecture in its own job (`build-verify-docker-image`): amd64 on `ubuntu-latest`, arm64 on `ubuntu-24.04-arm` (free for public repositories), no QEMU. One aggregate `build-verify-docker` job (`if: ${{ !cancelled() }}`) passes only when all four pass. | Same Dockerfiles and build-time diagnostics, which now run on real arm64. `master` currently has no branch protection ruleset; the aggregate `build-verify-docker` job gives a single stable check name ready for branch protection if enabled later. `push-docker` keeps its multi-arch QEMU build on tags. |
| 3 | One cache scope per distro and architecture (`scope=<container>-<arch>`, `mode=max`). Only `master` writes the cache; PRs read it. Add a `push` trigger for `master` (with `paths-ignore` matching `pull_request`) so the cache is seeded, and set top-level `permissions: { contents: read }`. | A PR cache cannot be read by other PRs and pushes the master cache out. `mode=max` keeps the libvips layer, which lives in the builder stage. `push-docker` reads both `<container>-amd64` and `<container>-arm64` scopes and stays limited to tags. |
| 4 | Adapted from `824b9f32` (#1259) across `build.yml`, `codeql-analysis.yml`, `dockerfile-hadolint.yml`, and `docs.yml`: `actions/checkout`, `actions/setup-node`, and `actions/setup-python` v7; `actions/cache` v6; `docker/setup-qemu-action`, `docker/setup-buildx-action`, and `docker/login-action` v4; `hadolint/hadolint-action` v3.5.0. Cherry-picked `cfe33e6e` (#1259) for exec-form `HEALTHCHECK` in all three Dockerfiles. | Covers all four workflows changed by `824b9f32` (`build.yml` overlaps steps 1–3) plus `cfe33e6e`, which `hadolint/hadolint-action@v3.5.0`'s `DL3025` check requires. |

Verification: the PR verifies the cold native run (and confirms PRs do not write cache), the post-merge `master` push seeds the four scoped caches, and the next run/PR verifies warm cache hits. Job times are recorded in the PR description. Out of scope: a separate cacheable stage for the Sharp build.

### P10 — Grid & lightbox parity (M)

Implemented on `port/upstream-p10-grid-lightbox` in PR [#59](https://github.com/GitchalWoo/pigallery2.5/pull/59). The presence check found most of the virtual-grid work in PR #45. P10 adapts the remaining behavior to the fork's grid, lightbox and themes.

| Commit | Change | Notes |
| --- | --- | --- |
| `aa1a5fea`, `e4476463`, `420bdbe4`, `15eacc82`, `2379cd7f`, `74d8ce3c` (#1376) | Back/Forward scroll restoration, keyboard opening, face taps and thumbnail fades | PR #45 supplied scroll restoration, keyboard opening and face-search teardown. P10 initializes history tracking before the first load, adapts face taps in `LightboxGesturesDirective`, and applies the existing fade state to the opacity transition. |
| `2a83005f`, `1ade9d14` (#1394) | Full-height grid, touch scroll handle and relayout when content above the grid moves | Already in PR #45. |
| `c214d5c5`, `a41d5577` | Equal-height grouped rows and line breaks between distant date groups | PR #45 supplied the row layout. P10 adds the missing date-group flag when the gap exceeds 30 days. |
| `8b5b6419`, `947f95d7` (#1410) | Open partially visible photos and anchor the info bar to the photo bottom | PR #45 supplied partially visible tile opening. P10 gives Classic and Prism the same bottom anchor on hover and keyboard focus. |
| #1416 (`42224f20`) | Full-width row for a day with an inline blog | Already in PR #45. |
| #1391 (`d6585159`), `9ae9151b`, `2cb691c4` | Smaller, centered slideshow restart icon | PR #45 supplied the icon and single-photo guard. P10 applies the sizing inside the progress ring. |
| `bdc57a25` | Stop lightbox animations on destroy | Already in PR #45 with the Web Animations API. |
| `1d17b220` | Give video buttons and sliders room on phones | P10 adapts the layout with native buttons, labeled sliders and safe-area spacing. |
| `5f0bd5e8` | Round the video and Live Photo badge corners | P10 clips the badges to the existing theme radius. |

### P11 — Loading, empty & error states (M)

Branch `port/upstream-p11-states`.

| Commit | Change | Notes |
| --- | --- | --- |
| `990af75e`, `7dab232d`, `3aec0c9e`, `182f0912` (#1373) | Spinners, empty states, folder load errors, and a dedicated 404 page | Shared states for Classic and Prism. Folder errors use P03’s `DIRECTORY_NOT_FOUND` and share-aware fallback. The app shell serves unknown pages with HTTP 404. P06’s `ErrorRouter` already handles API 404s. |
| `68ca3a26` | Long toasts scroll inside their card | Uses the fork’s `ngx-toastr` set-up. |
| `7eafcd1e` (#1371) | Notification badge appears once notifications arrive | Both badges observe the same RxJS count. |
| `be5da765`, `f01bf7e5` (#1371) | Duplicates page loading state and translated summary | Ported one translation entry per locale. |
| `94e26454` | Show feedback when an older browser cannot parse the app | Startup message only. |
| `222d67b6` (#1421) | Offer upload in eligible empty folders and ignore `*.pg2conf` files when checking visible content | The directory response confirms access to the folder’s content. Navigation-only folders offer no upload. |
| `2a9d28f4` | A fresh gallery can list an existing empty media root | The indexing guard still protects media and metadata-only indexes if the drive is unmounted. |

### P12 — Prism shell, admin & PWA polish (M)

Branch `port/upstream-p12-shell-polish`. Adapted for the fork's Classic and Prism designs.

| Commit | Change | Notes |
| --- | --- | --- |
| `8ba350db` | Close navbar menu on outside click | Composed event paths cover the Tools submenu. Escape restores focus to the toggle. |
| `36fc6635` (#1274) | Remove unused navbar collapse hidden from assistive tech | The navbar keeps its responsive Bootstrap classes. |
| `bcad49e0` | Underline lightbox directory links on hover and focus | Photo-grid hover styling already shipped in PR #45. |
| `d5fd716b` | Loop lightbox slideshow by default | Explicit settings still take precedence. New photo-frame links record the chosen value. |
| `c4f66156` | Log client version, build time and commit to the console | The Node build scripts pass the existing fork metadata into the frontend bundle. |
| `9b6911b1`, `5c161414` (#1274) | Job completion and settings-card progress | Cards share polling even with the Jobs card hidden. |
| #1390 (`0a1e9664`) | Installed app metadata on phones | Origin-relative manifest URLs honor `urlBase`; PNG icons and theme color follow the active app. |
| #1393 (`fa95545a`) | Clickable Git commit in the admin version popover | The link targets the fork and supports keyboard focus. |
| #1352 | Backend admin and job tests | Adapted job, schedule, settings rejection, and notification visibility scenarios. |
| #1430 (`64d7d6b5`) | Login forms use the `username` and `current-password` autocomplete tokens | Classic, Prism and share login are covered by Vitest and Cypress. Release-note commit `f6f41186` is skipped. |

### P13 — Indexing, extensions & config (M)

Branch `port/upstream-p13-indexing-extensions`. Implemented in [PR #62](https://github.com/GitchalWoo/pigallery2.5/pull/62).

| Commit | Decision | Notes |
| --- | --- | --- |
| #1168 (`0e1ae75f`), `de4c72a4`, `33b99240`, `eebd645f` | Basename globs were already in the fork. Adapted the setting labels and descriptions. | Keep case-insensitive basename matching and exact path matching. `DiskManagerWorker` covers existing literal and path entries. |
| #1200 (`80ca4628`, `c705dcb6`), `36caf087` | Adapted `contains` and `!contains` and metadata refresh. | Folder and search refreshes detect removed metadata and use the existing virtual grid to update changed tiles. |
| #1386 (`ecec0216`) | Adapted extension reload. | Validated extension paths, a single startup mount, and per-extension route and event cleanup. |
| `bf6b8bc9` (#1394) | Skipped config removal. | Duplicates still uses `enableOnScrollRendering` to decide when to display more groups. |
| #1428 (`c3e257e7`) | Adapted indexing diagnostics and vanished-file handling. | Unreadable media retains fallback metadata. Vanished files are skipped and logged. Existing admin notifications for failed photo loads remain available. |

### P14 — Test infrastructure, regressions & cache correctness (M)

Branch `port/upstream-p14-tests`. Implemented in [PR #63](https://github.com/GitchalWoo/pigallery2.5/pull/63). Outcome: the commits below are adapted (no schema change, see section 2). Ported from the regression PRs: #1353 (`8048a8a7`, `442ae254`, `b04c442d`), the bestFit seek case of `0630b7f9`, cookie lifetimes and the first bootstrap login of `4428284c`, expired-sharing and removed-folder cases of `cc4ed754`. Skipped: `707346a8`, `2910aae7`, `cb7d99fd`, `b4d48cf8`, `a305d156`, `1e8a78ea`, `965e364b`, `067ad946`; #1352 was covered in P12. Fork fixes in the same PR: the zip download no longer logs a server error after the zip (upstream has the same bug), and the upload spec no longer leaks its media folder into later suites.

| Commit | Change | Notes |
| --- | --- | --- |
| `a82bec8b`, `3a43889a`, `1084031d`, `10165e9c` | DB test races, `clearDB`, teardown, faster MySQL reset | Compare with `test/root-hooks.cjs` and `DBTestHelper`; keep fork isolation. |
| `c7564ca8` | Deterministic album covers; lazy column collation | **Runtime change** in `CoverManager` and entities. Test on MariaDB; collation must match existing columns. |
| #1417 (`154c9c24`, `9c5025bb`, `7e776787`) | Refresh date-relative projection and saved-search album caches at the day boundary | Compare the final upstream behavior with the fork's existing `SessionManager.isTimeDependent()` and Timeline cache bypass. Preserve the SHA-256 projection key, stable keys for fixed queries, and the cache isolation between users and shares. Avoid re-entering session creation during cleanup. Cover nested relative dates, UTC and server-local midnight, and concurrent first requests on SQLite and MariaDB. |
| `8d8a22c2` | Benchmark runner fix | |
| #1353 and leftovers of #1348, #1349, #1351, #1352 | Backend regression scenarios not already used in P02–P12 | Keep the fork's upload-limit coverage. |

### P15 — Stack-PR runtime-hunk sweep (S–M)

Split by user decision (section 2). Per-commit decisions for every stack PR are in the ledger's selective PR table.

**P15a** (branch `port/upstream-p15a-stack-sweep-backend`, [PR #64](https://github.com/GitchalWoo/pigallery2.5/pull/64)): formats removed at startup (`23a88567`, `37f293b7`), image folder and ffmpeg checks (`c001fc8f`, `7979a267`), cache headers (`df5e7e6f`, `5d86ad47`, `4d883217`), language redirects (`c8c1ea84`, `5ad837c9`), search lists (`c7f84192`, `78e19a83`) with a fork `INPUT_ERROR` check, crash fixes (`7f795348`, `a73b9657`, `7ab2c443`), hardening (`026570c6`, `4b463730`, `c0a5dd1f`, `a464166c`), date-pattern tests (`6cf5bf20`, `a546d5c4`, `e3d46dd4`).

**P15b** (branch `port/upstream-p15b-stack-sweep-frontend`, [PR #65](https://github.com/GitchalWoo/pigallery2.5/pull/65)): blog comments (`bb951471`), stable list keys (`30a6b417`, `6bb877a2`, `2b34e430`, `38d4f884`), unregistered icons (`04ccd74d`), double theme init (`aacf95cb`), timestamp pickers (`b025d5bc`, reverted in P16), `/search/<text>` links (`13270618`), language menu link (`c8c1ea84`), stale chunk reload (`b625c8a4`, `5d86ad47`), guest share 404 (`5c09394f`), toast layout (`78ed0401`), error toasts (`e8b0138f`).

### P16 — JPEG XL support (S)

Branch `port/upstream-p16-jpeg-xl`, [PR #67](https://github.com/GitchalWoo/pigallery2.5/pull/67). Run after P15b. Needs the P15a `SupportedFormats` fix so a removed `.jxl` is not indexed.

| Commit | Change | Notes |
| --- | --- | --- |
| `03a6f7c7`, `4d12010d` | Add `.jxl` to supported photos and include a decoder probe fixture; docs | The upstream fixture decoded to PNG in the Debian 8086 test container (libvips 8.18.7). Before enabling the format by default, verify the fork's startup probe, indexing and metadata, thumbnails, and lightbox display in a browser. Verify codec detection in the supported Debian and Alpine images and confirm startup removes `.jxl` when a decoder is unavailable. Document the format requirements. |


### P17 — Search too large for the database (S)

Branch `port/upstream-p17-search-too-large`, [PR #72](https://github.com/GitchalWoo/pigallery2.5/pull/72). Survey of 2026-11-28.

| Commit | Change | Notes |
| --- | --- | --- |
| `1d8227db` (#1431) | `SearchQueryTooLargeException` turns SQLite/MySQL size-limit errors of a search into `SEARCH_QUERY_TOO_LARGE` (HTTP 400) with advice; the gallery and the saved-search album notification explain it | Keep the fork's P06 `RenderingMWs.httpStatus()` mapping (add the code to the 400 group). Adapt the frontend hunk to the P11 `ContentLoaderService` error states. Skip `RELEASE_NOTES.md` and `.xlf`. |
| `8ce20533`, `ee81f370` (#1431) | Error status table test; the Mocha test runs on SQLite only | MariaDB has no parameter limit here (client-side interpolation). |

### P19 — Indexing, metadata and backend fixes (S–M, schema)

Branch `port/upstream-p19-backend-fixes`, [PR #108](https://github.com/GitchalWoo/pigallery2.5/pull/108). Survey of 2026-12-13 (watermark `a84bd377`). Section 1, rule 6 reserves schema changes for P03 and P04: the user approved this pack's schema step (2026-12-13).

| Commit | Change | Notes |
| --- | --- | --- |
| `61ba1dc4` (#1448, fps and `TopPickSendJob` parts) | Video `fps` is saved (photos and videos share the media table, which only gets the columns of `MediaMetadataEntity`); Top Pick sending lists the settings of messengers registered after start | Move `fps` to `MediaMetadataEntity` and drop the dead `VideoMetadataEntity` overrides. Skip the extension docs hunks (deferred extension series). Upstream's `TopPickSendJob` spec uses `TestHelper.resetConfig`, which the fork lacks: restore the config by hand. |
| `297dbf4e` (#1449, backend part) | Reindexing writes `null` for metadata removed from the file (caption, title, keywords, rating, faces, persons, camera, GPS, place, time-zone offset); unchanged media are not saved again | Skip the extension action-modal hunks (the fork has no action modal). |
| `59ee9936` (#1449) | GPS and camera numbers (`fStop`, `exposure`, `focalLength`, `latitude`, `longitude`) as `double` | **Not** upstream's `DataStructureVersion` bump (drop and rebuild): a `DatabaseMigrations` step 47 → 48 adds the `fps` column and changes the five MySQL/MariaDB columns to `double`. SQLite stores both as `REAL`: only the column is added there. Already rounded values stay until the next reindex. Test on populated SQLite and MariaDB databases, as P03a. |
| `b0e7a209` (#1450) | Comments on the single-table entity inheritance; removes commented-out dead code | Goes with the entity changes above. |
| `8342db84` (#1446) | The search parser no longer strips the outer brackets of `(a or b) and (c or d)` | Applies cleanly. |
| `b7b70a78` (#1460) | `keepAliveTimeout` 65 s, above the reverse proxies' 60 s, against ECONNRESET and 502s | The fork has no `FreshInstall.spec.ts`: put the test in a fork spec that starts the `Server`. |
| `61d4cefa` (#1463) | Deleting an extension does not save the defaults over a config file that could not be read | Adapt into the fork's `ExtensionManager.deleteExtension()` and `ExtensionConfigWrapper.original()` (upstream moved both files). |

### P20 — Search bar and query builder (L, deferred)

Deferred by default (2026-12-13); move to **Planned** in the ledger when the user wants it.

| Commit | Change | Notes |
| --- | --- | --- |
| `84257c7e` (#1444) | A wider search field while typing, suggestions mid-text and after `(`, Samsung keyboard support, keyboard and dark-mode fixes | Hand adaptation: the fork's search folder differs by about 1,000 lines (S4a signals, fork changes). Classic and Prism. |
| `50c19a5b` (#1445) | Each query-builder row suggests values of its own type, through a shared autocomplete-list component | |
| `eb2204d4` (#1447) | Visual redesign of the query builder (groups as boxes, shared grid, container queries) | A matter of taste: check against Prism before taking it. Replace upstream's Playwright tests with Vitest and Cypress. |

### P21 — Grid scrolling (M, deferred)

Deferred by default (2026-12-13); move to **Planned** in the ledger when the user wants it.

| Commit | Change | Notes |
| --- | --- | --- |
| `267e774b`, `2314ea51` (#1458) | A timeline rail beside the scrollbar while seeking (dots for years, months, letters and other group starts); a thumb-sized drag handle on phones | Check against the continuous Timeline (placeholder groups, `keepContentAnchor`) and the Timeline scrubber from PR #45. |
| `ab918f63` (#1460) | Back restores the position inside the grid rather than the page | Optional: made for extension sections above the grid. `scroll-restoration.service.ts` is still identical to upstream's. |
| `1d991b6a` (#1510) | Keep the navbar hidden while dragging the scroll handle; fix timeline rail year ticks | `ScrollTimeline` comes from `#1458`; `GridScroller.shiftPage` navbar-jitter suppression can be split out later if desired. |

---

### P22 — Protect saved settings (S)

Branch `port/upstream-p22-protect-saved-settings`, [PR #117](https://github.com/GitchalWoo/pigallery2.5/pull/117).

Adapt only the settings save and regression tests in [#1465](https://github.com/bpatrik/pigallery2/pull/1465) (`f579ae5e`). A failed read can leave defaults in memory. Saving another section could then overwrite valid values on disk.

Use the strict read mode of `ExtensionConfigWrapper.original(false, true)` in the settings save path. P19 already uses it for extension deletion. Keep the existing protected-account and role checks. Defer the reload and installer changes with the extension series, including `655fb695`.

Test malformed JSON and a bad value before a valid setting. Expect `SETTINGS_ERROR`, identical file bytes and unchanged live settings. Cover first startup without a file and an ordinary successful save.

### P23 — Large listings, client cache and server timing (M)

Adapt [#1466](https://github.com/bpatrik/pigallery2/pull/1466) (`aed7f394` and the JSON content-type follow-up `3f3d77e2`).

- Group photos by directory for thumbnail checks. Read each thumbnail folder once for groups of at least three. Keep direct lookups for one or two results. Preserve the fork’s GIF and WebP animation naming, size and quality rules, cover handling and safe paths.
- Skip oversized cache writes without clearing unrelated folders, theme or grid preferences. Retain the fork’s user-switch and version invalidation behavior.
- Keep extra timing metrics behind `Server.Log.logServerTiming`. Preserve JSON content type, status codes, cache headers and streamed responses.

Assert filesystem call counts and identical missing-thumbnail lists for mixed directories, absent caches and covers. Exercise quota errors in Vitest and check headers with timing both on and off. Upstream measured about 35 seconds down to 0.5–0.8 seconds for thumbnail lookup on 80,000 synthetic photos across 800 folders. Measure the fork separately. Keep elapsed time out of pass/fail criteria.

### P24 — Faster listing serialization (M)

Adapt [#1467](https://github.com/bpatrik/pigallery2/pull/1467) (`ac6270f0`) in `ContentWrapper.ts`. Build compact objects directly to avoid repeated deletion and cleanup. Upstream measured a 3.2–3.6× improvement in packing on its synthetic gallery. Measure packing and JSON encoding separately from P23.

Capture directory and search fixtures before changing the implementation. Check the packed representation and verify that old cached fixtures and new responses unpack to equivalent data. Cover Live Photos, missing thumbnails, parent visibility, zero and empty values, dates and offsets, GPS, faces and shared directory references. Review changes in empty text fields and map entry reuse explicitly. Exercise Timeline, flattened folders and shared views.

### P25 — Security & access-control hardening (M, security — [PR #121](https://github.com/GitchalWoo/pigallery2.5/pull/121))

Branch `port/upstream-p25-security-hardening`. Survey of 2027-01-02 (`a7e725aa..0d5bafd2`). Nine security fixes missing or partially missing on `master`, with no database schema changes.

| Commit | Change | Notes |
| --- | --- | --- |
| `fb1f5f05` ([#1513](https://github.com/bpatrik/pigallery2/pull/1513)) | GPX map popup XSS (`GHSA-mm2c-wvwj-2g5g`): render GPX name, author and description as DOM text nodes instead of HTML | Apply in `lightbox.map.gallery.component.ts` (`getGpxPopup`). Add Vitest spec with `<img onerror>` GPX fields. |
| `a9298aee` ([#1478](https://github.com/bpatrik/pigallery2/pull/1478)) | Fix folder sharing leaking same-named folders (`./` full-path anchor in `SearchQueryUtils.directoryListToQuery` and `SearchManager`) | Preserve fork `ESCAPE '\\'` and accent-folding helpers. Test on SQLite and MariaDB. |
| `fbe77ca4` ([#1487](https://github.com/bpatrik/pigallery2/pull/1487)) | Block serving server-side `ServerPG2ConfMap` files in `GalleryManager.authoriseMetaFile` | Add `ProjectionLeak.spec.ts` & `GalleryManager.spec.ts` tests (including case variations). |
| `b0170f09` ([#1488](https://github.com/bpatrik/pigallery2/pull/1488)) | Add `Content-Security-Policy: sandbox allow-same-origin` (+ `X-Content-Type-Options: nosniff`) on `RenderingMWs.sendFile` | Keep FI1 `res.hasHeader('Cache-Control')` handling so `GalleryMWs.noStore` still wins; verify direct video playback and SVG sandboxing. |
| `02fb6e35` ([#1484](https://github.com/bpatrik/pigallery2/pull/1484)), `e4967e18` ([#1496](https://github.com/bpatrik/pigallery2/pull/1496)) | OIDC strict mode links existing users only by verified full email (never mutable `preferred_username`); require `email_verified === true` with `allowedDomains`; match by email prefix before `@` only when `allowedDomains` is configured | Adapt to fork's AUD2 `(oidcIssuer, oidcSubject)` binding and Admin/Developer auto-linking ban in `OIDCAuthService.ts`. Extend `OIDCAuthService.spec.ts`. |
| `a693c40f` ([#1486](https://github.com/bpatrik/pigallery2/pull/1486)) | Allowlist fields in `UserMWs.createUser` (prevents mass-assigning `oidcIssuer`/`oidcSubject`) and strip `id: undefined` in `UserManager.createUser` | Keep fork's `grantableRole` and `user.id != null` validation. |
| `2a3116e5` ([#1499](https://github.com/bpatrik/pigallery2/pull/1499)) | Restrict `PersonMWs.updatePerson` to boolean `isFavourite` only (`PersonManager.setFavourite`) | Prevents `Faces.writeAccessMinRole` users from renaming persons. |
| `910cf6e9` ([#1501](https://github.com/bpatrik/pigallery2/pull/1501)) | Constant-time dummy bcrypt check for unknown users at login | Adapt to fork's async `PasswordHelper.comparePasswordAsync` (AUD12). |

### P26 — Search & allow/block list hardening (M, security)

Branch `port/upstream-p26-search-access-hardening`. Survey of 2027-01-02. Hardens search DoS boundaries and fail-closed permission projections; includes `#1438` (media-type search) because `#1493` uses `SearchQueryTypes.media_type` for its `min < 1` match-all fallback.

| Commit | Change | Notes |
| --- | --- | --- |
| `fb2b3edd` ([#1438](https://github.com/bpatrik/pigallery2/pull/1438)) | Search by media type (`photo` / `video`) | Adapt frontend query-entry and autocomplete hunks to fork's signal components + Vitest. |
| `fef851d7` ([#1485](https://github.com/bpatrik/pigallery2/pull/1485)) | Pre-check `SOME_OF` flattened size (`MAX_FLATTENED_SIZE = 32766`) before SQL expansion; unify `toSearchError` on search, zip and random routes | Prevents CPU/memory DoS on large `SOME_OF` queries. |
| `845dc164` ([#1489](https://github.com/bpatrik/pigallery2/pull/1489)), `d4e79356` ([#1490](https://github.com/bpatrik/pigallery2/pull/1490)) | Handle literal `*` and `?` in folder names and strip trailing slashes in directory lists | Keep fork `ESCAPE '\\'` and accent-folding tests. |
| `20d91139` ([#1491](https://github.com/bpatrik/pigallery2/pull/1491)), `5094b434` ([#1492](https://github.com/bpatrik/pigallery2/pull/1492)), `bb591daf` ([#1493](https://github.com/bpatrik/pigallery2/pull/1493)) | `SOME_OF` with `min > list.length` matches nothing (`FALSE`); blocking an orientation hides square photos (`OrientationSearch.negate`); support `SOME_OF` in block queries | Test on SQLite and MariaDB. |
| `871849f7` ([#1494](https://github.com/bpatrik/pigallery2/pull/1494)), `fc6029d1` ([#1495](https://github.com/bpatrik/pigallery2/pull/1495)), `fa87f408` ([#1497](https://github.com/bpatrik/pigallery2/pull/1497)), `8c990934` ([#1498](https://github.com/bpatrik/pigallery2/pull/1498)) | Fail closed to empty gallery (`NOTHING_PROJECTION_KEY`, `DirectoryAccess.nothing`) when allow/block lists fail or contain empty groups; strip empty brackets in UI/parser and reject saving them; notify admins at startup on broken global lists | Preserve fork's SHA-256 projection keys and `SessionManager` day-key handling. Adapt frontend `query-builder` / `search-field` hunks to fork's components + Vitest. |

### P27 — Performance, reliability & backend follow-ups (M)

Branch `port/upstream-p27-perf-reliability`. Runs after P23 and P24 (`#1470` builds on P23's `ServerTimingMWs`; `#1473` follows P23/P24 speed-ups).

| Commit | Change | Notes |
| --- | --- | --- |
| `9b7d243e` ([#1470](https://github.com/bpatrik/pigallery2/pull/1470)) | Faster first-time folder covers, `AlbumCoverFillingJob` fix, `ServerTimingMWs.addDuration` | Verify cover projection isolation (`ProjectionLeak.spec.ts`) on SQLite and MariaDB. |
| `6021375a` ([#1473](https://github.com/bpatrik/pigallery2/pull/1473)) | Raise default `Search.maxMediaResult` from `10000` to `25000` | Update `docs/user-guide/configuration.md`. |
| `801a7315` ([#1427](https://github.com/bpatrik/pigallery2/pull/1427)) | Parallel thumbnail conversion in `PhotoConvertingJob` / `FileJob` | Cooperative worker pool sized to `concurrentThumbnailGenerations`; stops cleanly when cancelled. |
| `16d0ded8` ([#1506](https://github.com/bpatrik/pigallery2/pull/1506), selective) | `TempFolderCleaningJob` ignores `ENOENT` when a concurrent temp file disappears before `stat()` | Skip `PhotoWorker.ts` hunk (atomic `writeAtomically` is already in fork via FI3 `#87`). |
| `c7427ced` (#1433, selective) | `EmailMessenger.ts` omits `auth` when `smtp.user` is empty (no-login relay) | Keep fork's SMTP timeouts (G3 `#82`). `uiOptional` is already in fork via PR `#75`. |
| `bc91f7e0` ([#1503](https://github.com/bpatrik/pigallery2/pull/1503), selective) | `PrivateConfig.ts` constraint rejecting whitespace-only `Server.Log.file` | Keep fork's `SafePath` log containment; skip release bump and `.xlf`. |
| `fa05fd97` ([#1507](https://github.com/bpatrik/pigallery2/pull/1507)) | Remove `smartSubsample` config setting and always enable WebP `smartSubsample: true` | Confirm setting removal in the impact report before applying. |
| `4853fe59`, `7307125f` (#1302) | Fix midnight flake in `SearchManager.spec.ts`; exempt thumbnails from nginx rate limits in example configs | Keep fork's `55m` buffered upload config in nginx examples (P02 decision). |

### P28 — Media metadata, face thumbnails & indexing folder (M–L, schema)

Branch `port/upstream-p28-media-metadata`. **Schema change:** `#1483` adds `PersonJunctionTable.hasThumbnail` (`boolean`, default `false`). Implement as an in-place `DatabaseMigrations` step `48 → 49` (never drop user databases; test on populated SQLite and MariaDB fixtures as in P03a/P19). Ask for user approval of the schema step in the impact report (rule 6).

| Commit | Change | Notes |
| --- | --- | --- |
| `1be24d11` ([#1483](https://github.com/bpatrik/pigallery2/pull/1483)) | Fix face thumbnails for people on videos or without a face region (`hasThumbnail` column, `noThumbnail` DTO flag, 404 when no sample face) | Requires `DatabaseMigrations` 48 → 49. Skip upstream `DataStructureVersion` drop behavior. |
| `b3455649` (#1268 / #1267) | Read UTC offset of videos; unified `MetadataTimeZone` for photos, videos and sidecars | No schema change (upstream bumped `DataStructureVersion` only to trigger reindex). Preserve fork's `MetadataLoader.ts` exifr handle cleanup (PR `#113`). |
| `3c41f196` ([#1346](https://github.com/bpatrik/pigallery2/pull/1346)) | Show videos with GPS on the map (`MetadataGPS`) | No schema change. Adapt frontend map/gallery hunks to fork's components + Vitest. |
| `71bc622d` ([#1509](https://github.com/bpatrik/pigallery2/pull/1509)) | Add optional `folder` parameter to `IndexingJob` | Adapt upstream's `ProjectPath.resolveInImageFolder` to fork's `SafePath` containment. |

### P29 — Frontend display polish (S–M)

Branch `port/upstream-p29-frontend-polish`. Independent of P23–P28.

| Commit | Change | Notes |
| --- | --- | --- |
| `4012354e` ([#1216](https://github.com/bpatrik/pigallery2/pull/1216)) | Pick thumbnail size in device pixels (`devicePixelRatio`) for sharp high-DPI displays | Verify interaction with fork's ceiling-match thumbnail selection (`PR #1165` in `Fork-Inclusions.md`). |
| `6b6d6f7d` ([#1512](https://github.com/bpatrik/pigallery2/pull/1512)) | Preload the photo that the lightbox will show | Hand-adapt to fork's custom `media.lightbox.gallery.component.ts` (preview + zoom full-size loader, `preventDownload`). |
| `a0029438` ([#1517](https://github.com/bpatrik/pigallery2/pull/1517)) | Make folder tiles the same size on every screen | Check against Classic and Prism themes on desktop and phone widths. |

---

## 5. Finishing

As of 2027-01-02, P19, P22 ([PR #117](https://github.com/GitchalWoo/pigallery2.5/pull/117)), P25 ([PR #121](https://github.com/GitchalWoo/pigallery2.5/pull/121)), P26 ([PR #122](https://github.com/GitchalWoo/pigallery2.5/pull/122)), P23 ([PR #123](https://github.com/GitchalWoo/pigallery2.5/pull/123)), P24 ([PR #125](https://github.com/GitchalWoo/pigallery2.5/pull/125)), and P27 ([PR #129](https://github.com/GitchalWoo/pigallery2.5/pull/129)) are done. The queued order is **P28** (media metadata & face thumbnails) and **P29** (frontend display polish). P20, P21 (`#1458`, `ab918f63`, `#1510`), optional UI/locale candidates (`#1474`, `#1475`, `#1477`), and the extension series remain deferred. See the [combined priority order](Fork-Packs.md#maintenance-priorities) for the fork work around these ports.

After the final queued pack:
- The ledger's **Planned** queue is empty, and **Deferred** contains only items the user deferred.
- `node scripts/upstream-status.mjs --fetch --check` passes.
- Assign new upstream commits found after the ledger watermark to a pack during the next survey.

Follow-up work (Fork-Inclusions candidates and the stack commits reopened on 2026-11-28) is planned in [Fork-Packs.md](Fork-Packs.md).
