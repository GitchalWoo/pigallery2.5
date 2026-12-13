# PiGallery2.5 — detecting regressions and obsolete workarounds

The [dependency audit](Dependency-Audit.md) identified gaps between existing tests and the deployed behavior. This plan records what the offline probes measured and how to add permanent coverage to the [maintenance packs](Fork-Packs.md#maintenance-priorities).

## Observed results

Three standalone diagnostic runs produced the same six failures and three passing controls. The final run used `bd427798` under Node 26. The probes compiled the backend in a temporary directory, used synthetic files, replaced the geocoder transport, ran the actual localization routine and executed the startup listener with a minimal document. The results below are a baseline for new tests. The standalone harness is outside the repository.

| Offline check | Result | Best permanent location |
|---|---|---|
| Empty CR2, one-byte ARW | Two failed tests. Each preview returned null but left both file handles open. Empty JPEG metadata cleanup passed. | Mocha, `PhotoWorkerRawPreview.spec.ts` |
| Actual localized bundle names | All six emitted main, chunk and polyfills names across en and pt-br missed the warning. Legacy name and unrelated-error controls passed. | `scripts/test/tooling.test.mjs` plus `browser-compatibility.spec.ts` |
| Geocoder request | Initial HTTP, no application identifier and no signal or request timeout in transport options. | New LocationManager Mocha unit tests |
| Concurrent identical uncached queries | Two outgoing calls. Query encoding and caching after completion passed. | Same unit tests |
| Simple overrides with no target | `braces` is missing from the entire lockfile. | scripts/test alongside `check-install-scripts.test.mjs` |

## How to integrate the tests

Add each regression test together with its fix so a green build means the behavior works. The current `npm run verify` script and CI already run tooling tests, Vitest and Mocha. Use the existing test runners in the repository. Keep the standalone compiler and temporary project setup out of CI.

1. **Track resource ownership.** Reuse the handle tracking in `test/backend/unit/model/threading/MetaDataLoader.spec.ts`. Record handles only for the test fixture, inspect their descriptors immediately on return, and always restore the original function and close leftovers in finally. Include valid RAW previews, missing thumbnails and parser failure after successful open. Verify the fixture actually exercises the reader. Avoid GC, process-wide descriptor counts and sleeps.
2. **Connect producers to consumers.** Feed emitted names from `localizeBundles` to the actual startup script without copying its regex. Exercise a non-root base URL, query strings, other origins and non-syntax errors. Keep the Vitest browser event tests. The current build test uses a placeholder script and the browser spec uses an unlocalized filename, so both can pass while production fails.
3. **Mock only the network.** `SearchErrors.spec.ts` replaces `geocode` itself. Keep that router coverage and add tests one layer lower. The temporary probe hooks a version-specific adapter. For permanent tests, inject a fake transport and controllable clock. Hold the first response pending, submit the same query twice, assert one request and resolve both callers. Also reject the first request and prove a retry works. For different queries, assert that the second request starts only when the configured interval elapses. Advance virtual time to the deadline and assert the fake transport actually aborts, the caller gets `LocationLookupException` and the next request can run. A signal in the options alone does not prove a timeout works.
4. **Inspect the shipped runtime.** In the existing Alpine/Debian and amd64/arm64 builds, add an assertion after the final COPY. Check installed packages under /app, including nested dependencies, against a release lockfile or approved inventory. Reject unexpected `node-gyp` and bundled ffmpeg-static/ffprobe-static in these images. Do not scan the system npm installation as if it were the application. Check the actual selected ffmpeg and ffprobe binaries with a tiny video fixture and assert known dimensions, stream type and duration tolerance. Require the existing Sharp format diagnostics. Check the builder's tooling versions separately, even when pruned. The image checks still need implementation and validation.
5. **Catch workarounds that expire.** Follow `leaflet-resize-guard.directive.spec.ts`, which reproduces the upstream problem both with and without the guard. Use a minimal isolated upstream test plus an application test for each costly workaround. If both succeed after a dependency bump, flag the workaround for review. For type shims, compile a fixture against the original library type. For example, assign a UTF-8 option to plain `multer.Options`. If the assignment now compiles, remove the extra type declaration and keep the Unicode upload test. For the EXIF reader, run the upstream case in isolation before any global patch and explicitly close observed handles.
6. **Keep dependency checks precise.** A missing override target is observable offline. Include nested and scoped packages, optional platform packages and aliases. The probe covered only simple top-level keys. A matching version does not prove that the override is redundant. Report UI modules imported only in specs for review, accounting for builders, CLI scripts, styles, runtime injection and legitimate test libraries. Knip alone cannot tell whether a test-only provider is still useful.

## Performance ports

For P23, supply a fixed gallery with one, two and many photos per directory, known cached sizes and a missing thumbnail directory. Record directory reads and individual file checks at the filesystem boundary. Compare the returned missing-size lists with the expected lists and check that dense directories incur only one listing each. Simulate a storage quota exception and confirm that unrelated settings and cached content survive an oversized write.

For P24, store small packed fixtures from the old implementation in the test suite. Decode them with the current unpacker and compare with freshly packed and unpacked results. Include explicit assertions for optional fields, zero values and visibility flags. Keep large-gallery benchmarks as separate measurements so CI does not depend on runner speed.

## Checks that need updated external data

Keep new advisories, latest releases, support status and experimental removal of active overrides in the existing OSV and Renovate workflows or a separate scheduled job. Scan the saved release dependency inventory too. Record the registry or advisory snapshot and compare candidate and baseline trees against the same snapshot. Require a reviewed dependency change to pass the offline suite before merging. A frozen lockfile can detect drift, but cannot discover a newly published advisory by itself.
