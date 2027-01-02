# PiGallery2.5 dependency and workaround audit

The 2026-12-13 audit compared `64773a1b` from [PR #110](https://github.com/GitchalWoo/pigallery2.5/pull/110) with `e57a2dbf` on master. PR #110 has since merged. These findings describe the audited revisions. See [maintenance priorities](Fork-Packs.md#maintenance-priorities) for sequencing and the [test plan](Deterministic-Checks.md) for reproduction and coverage.

> **Status (2027-01-02):** All four **Fix first** items below shipped in [PR #113](https://github.com/GitchalWoo/pigallery2.5/pull/113), and the subsequent `minimatch` / `glob` / `ws` advisories were resolved in [PR #119](https://github.com/GitchalWoo/pigallery2.5/pull/119). Routine dependency bumps (`adm-zip` 0.7.2, `nodemailer` 11.4.1 with `@types/nodemailer` removed, `@bluehalo/ngx-leaflet` 22.1.0 with `LeafletResizeGuardDirective` retired, Angular 22.3.4/22.3.2, ESLint toolchain, `cypress` 16.7.0, `mysql2` 3.27.0, `image-size` 2.4.0, `fast-xml-parser` 5.12.2, `jsdom` 31.3.0, `knip` 6.59.0, `ngx-bootstrap` 22.1.0, `ng-icons` 36.2.1, `osv-scanner-action` v2.8.1) and pruning of 8 redundant `overrides` (keeping only `glob` and `minimatch`) are applied in the current routine-updates PR. Remaining open items: `better-sqlite3` 13, `leaflet.markercluster` 2 + removing `@bluehalo/ngx-leaflet-markercluster`, `npm` 11.21.3, `ffprobe-static`, and the non-override workarounds below.

## Fix first

### 1. RAW preview failures leave file handles open

In `src/backend/model/fileaccess/PhotoWorker.ts:302–380`, the calls at lines 310 and 363 use `exifr.parse` and `exifr.thumbnail` directly. The global reader patch in `MetadataLoader.ts:92–122` fixes the Node 26 stat call and closes on read errors. Only the metadata path at lines 145–152 also guarantees cleanup after a successful read followed by a parse failure.

The audit compiled the release TypeScript to a temporary directory, loaded MetadataLoader first so the patch was active, and tracked handles from `fs.promises.open` as in `test/backend/unit/model/threading/MetaDataLoader.spec.ts:247`. After `getRawPreview` returned null and a 50 ms wait, **both handles remained open** for each input (an empty CR2 and a one-byte ARW). The probe closed them explicitly without forcing a process crash. [Node DEP0137](https://nodejs.org/api/deprecations.html#dep0137-closing-fsfilehandle-on-garbage-collection) documents the error when garbage collection closes a handle. See also the [upstream leak report](https://github.com/MikeKovarik/exifr/issues/111).

Centralize exifr reader setup and ownership for both metadata and preview operations. Guarantee cleanup on read, parse, thumbnail failure and early return. Preserve bounded preview reads. Add real-file tests to `PhotoWorkerRawPreview.spec.ts` alongside the existing mocked fallback tests. Check valid CR2/ARW orientation and ensure all handles close.

**Library decision** — exifr 7.1.3 dates to August 2021. The audit checked the published source and CommonJS bundle of [@modernized/exifr 8.0.3](https://www.npmjs.com/package/@modernized/exifr/v/8.0.3). Both retain `fh.stat(this.input)` and the source still lacks guaranteed cleanup. Switching forks alone would leave the problem. Evaluate [ExifReader 4.58.0](https://github.com/mattiasw/ExifReader) separately against the existing fixtures, including sidecars, face regions, Apple maker notes, offsets, IPTC and large files. It is a different package from the installed `exif-reader`. Keep the current Sharp fallback and dimension probe until parity and memory use are measured.

### 2. Debian runtime includes build tooling absent from the root lockfile

`scripts/release.mjs:31–45` writes a reduced manifest without a lockfile. `docker/debian-trixie/Dockerfile.build:26` installs `node-gyp` and `node-addon-api` as ordinary dependencies, then copies the entire app into the final stage. The self-contained recipe at line 28 follows the same pattern. Alpine already marks them as development dependencies and prunes them at lines 40–42.

The audit generated the CI release manifest using the flags in `.github/workflows/build.yml:215` and resolved fresh temporary lockfiles with install scripts disabled.

| Manifest tested | Result |
|---|---|
| Release without build tools | 0 npm findings |
| Debian release plus `node-addon-api` 8.9.2 and `node-gyp` 13.1.0 | tar 7.5.24, one high-severity package with multiple advisories |
| Same tools declared dev-only, audit with dev omitted | 0 production findings, builder still affected |
| Same Debian manifest with `node-gyp` 13.2.0 | tar 8.1.8, 0 findings |

Upgrade [`node-gyp` to 13.2.0](https://github.com/nodejs/node-gyp/blob/v13.2.0/package.json) across maintained builds. It requires tar ^8.0.2, covering [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp). Prune build-only packages in Debian too. Generate and audit a release lockfile for the actual manifest and use it in the build. Verify Sharp, HEIC, JPEG XL and RAW diagnostics on both architectures. This is a dependency-resolution finding. The audit did not inspect a published image or establish a runtime path to tar.

### 3. Replace the single-provider geocoder

`src/backend/model/database/LocationManager.ts:17–39` uses `node-geocoder` 4.4.1 for one OpenStreetMap lookup and takes only the first result's coordinates. With the HTTP transport stubbed locally, a dummy search produced an initial **HTTP** request to Nominatim, a generic Firefox 31 user agent and no explicit timeout. No search left the machine. An HTTPS redirect would come after that first request. The 100-entry cache does not limit concurrent misses.

Use Node 26 fetch with a configurable HTTPS endpoint, app identification, a deadline, response and coordinate validation, in-flight deduplication and a shared request queue. Preserve the cache and `LocationLookupException` behavior. Check attribution and observe the [public Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) of at most one request per second across users. Test with a mock endpoint. This removes `node-geocoder` and its type package, and removes that dependency path to Bluebird and `node-fetch` 2.

### 4. The old-browser notice misses the shipped bundles

`src/frontend/browser-compatibility.js:8` matches names starting with main, polyfills or chunk. `scripts/tooling.mjs:66–80` prefixes each with its locale. The probe dispatched synthetic syntax errors through the actual listener. The listener displayed the notice for `main-ABC.js`. For shipped `en.main-*.js` and `en.polyfills-*.js` filenames, the page still showed “Loading…”. Extend the matcher and `src/frontend/browser-compatibility.spec.ts` to cover localized names, hyphenated locales, URL suffixes and unrelated scripts. Keep the script parseable by older browsers.

## Modernization with a concrete benefit

| Area | Recommendation |
|---|---|
| SQLite | Upgrade `better-sqlite3` 12.11.1 to 13.2.0 separately. TypeORM 1.1.4 accepts 13. [Version 13 uses Node-API and removes prebuild-install](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.0). Fresh resolution reduced lock entries by 22 and audited cleanly. The new package has no install-script flag, so the stale `allowScripts` key needs removal. Verify native loading on Debian and Alpine, migrations, accent folding, and both DB suites. |
| Maps | Remove `@bluehalo/ngx-leaflet-markercluster` 22.0.0. Its only source reference is a provider in `gallery.component.spec.ts:22,194`. Its peer requires plugin 1. Keep `@bluehalo/ngx-leaflet`, which the app uses. [Markercluster 2.0.0](https://github.com/Leaflet/Leaflet.markercluster/releases/tag/v2.0.0) supports Leaflet 1.9.4 and ships ESM and types. Use the exported `MarkerClusterGroup` directly, remove the separate cluster typings and global lookup in `MarkerFactory.ts:5–13,49–57`, and review the CommonJS exception. Preserve the default marker icon. Test grouping, zoom, lightbox, CSS and teardown. |
| Video | Local Linux x64 `ffprobe-static` 3.1.0 occupies 336 MiB and ships ffprobe 4.0.2, alongside ffmpeg 7.0.2 from `ffmpeg-static`. `FFmpegFactory.ts:366–401` picks these before PATH. Prefer a matched system pair with explicit path overrides and an opt-in fallback for portable installs. Update CI's direct binary checks at `build.yml:101–113`. Published builds already omit both packages. The self-contained Dockerfile runs create-release without those exclusions. |
| Routine upgrades | Done for `mysql2` 3.27.0, `nodemailer` 11.4.1 (removing `@types/nodemailer`), `adm-zip` 0.7.2, `image-size` 2.4.0, `fast-xml-parser` 5.12.2, `jsdom` 31.3.0, `knip` 6.59.0, `cypress` 16.7.0, Angular 22.3.4/22.3.2, ESLint toolchain, `@bluehalo/ngx-leaflet` 22.1.0, `ngx-bootstrap` 22.1.0, `ng-icons` 36.2.1, and `osv-scanner-action` v2.8.1. Check `npm` 11.21.3 separately because 11.20.0 is pinned across environments. Node 26.15.0 is available within the existing major. |
| TypeScript | Hold 6.0.3. Angular compiler-cli 22.3.4, `@angular/build` 22.3.2, and typescript-eslint 8.79.0 all still exclude 7.x. See [Angular compatibility](https://angular.dev/reference/versions). The build scripts also use the TypeScript compiler API directly. |

## Remove or narrow workarounds

- **Overrides** — **Done.** Pruned 8 redundant overrides (`braces`, `serialize-javascript`, `katex`, `fast-uri`, `undici`, `zod`, `@modelcontextprotocol/server`, `@modelcontextprotocol/core`), keeping only `glob` (`15.0.21`) and `minimatch@>=7 <11.0.1` (`11.0.33`). `katex` now resolves naturally to `0.18.10` (above the `GHSA-238p-pmpm-9mq7` fix in `0.18.2` and within both consumers' `>=0.16 <0.19` peer range), and `@modelcontextprotocol/*` resolves to `2.4.0`. Clean `npm ci` + `npm audit` report 0 vulnerabilities.
- **Markdown** — KaTeX override retired (`0.18.10` now satisfies `ngx-markdown` and `marked-katex-extension` peer ranges with 0 audit findings). Keep `marked-katex-extension` while `ngx-markdown` dynamically imports it. If replacing the wrapper with Marked later, preserve Angular sanitization, inline previews and full articles.
- **Multer** — `UploadMWs.ts:71–77` says the type is missing. Installed `@types/multer` 2.3.0 declares `defParamCharset` at line 223. Drop the intersection and stale comment, retain UTF-8 and Unicode upload tests.
- **Configuration** — Eleven imports under `typeconfig/src` in nine files including one spec have equivalents in `typeconfig/common`, `typeconfig/web` or `typeconfig/node`. Use the public entry points and review angular.json's CommonJS exceptions. Separately test first-run async and sync extension defaults before changing the double load in `ExtensionConfigWrapper.ts:27,54`. Preserve the job-trigger fields needed for save and reload.
- **Browser shims** — Review the MS and Mozilla fullscreen aliases in `fullscreen.service.ts` and WinJS scrollbar assignment in `overlay.service.ts:22`. Retain WebKit paths pending device testing. No consumer of the `NoopAnimations` token was evident in installed `ngx-bootstrap`. Validate modal, dropdown and lightbox behavior before removing the provider.
- **Build tooling** — `scripts/knip.mjs` copies the source tree to avoid adjacent generated JavaScript. Its documented `--fix` example mutates a disposable copy. Correct that example now. A separate backend output directory would simplify this later, but requires coordinated changes to paths, fixtures, development commands and Mocha.
- **Session middleware in PR #110** — `SignedCookieSession` hand-parses and serializes cookies and wraps `writeHead`. `cookie-parser` still serves language selection in PublicRouter. Consider sharing cookie parsing and serialization while preserving one atomic session cookie, existing `Set-Cookie` headers, key rotation and concurrent login tests. Reverting to two cookies would revive the original race.

## Keep for now

`@bluehalo/ngx-leaflet` 22.1.0 fixed the `resizeTimer` teardown leak in `ngOnDestroy()`, so `LeafletResizeGuardDirective` was retired (with `leaflet-resize.spec.ts` kept as a regression test). Keep the localized bundle rewrite and EJS delimiter restoration, the date-picker identity workaround, the Chokidar peer pin, the Sharp codec build and the TypeORM parent metadata columns. The translation CLI still serves the documented add and update commands. The deprecated `dts-resolver` comes through Angular build tooling and should be addressed there.

## Verification scope

Reviewed 84 direct dependencies including optional and development packages on PR #110. Node 26.13.1 and npm 11.20.0. Both branch and master lockfiles returned zero findings for full and production-only `npm audit`. `npm ls --all`, project Knip, install-script checks, all 34 tooling tests and a temporary release TypeScript compile passed. Candidate package resolutions used temporary manifests, no lifecycle scripts and no changes to installed dependencies. The diagnostic run excluded full application suites, image builds and deployment. Package versions and advisory results are a snapshot.
