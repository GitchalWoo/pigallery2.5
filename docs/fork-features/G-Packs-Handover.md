# Handover: G1–G5 guardrail packs (one PR)

**Done in #82.** Kept for the record; the results and the differences from this plan are in the PR and in Fork-Packs.md.

Written 2026-11-29 for the agent that implements the G packs. The scope and the decisions are in [Fork-Packs.md](Fork-Packs.md), section 8 (packs) and section 1 (decisions, including the ideas that were skipped). Read both, and [AGENTS.md](../../AGENTS.md), before starting. This file only adds the starting state and the order of work.

## Goal

An agent should find its own mistakes locally, before a PR, and should not be able to make a check pass by weakening it without saying so. UX1 and every later pack are written under these checks, so G1–G5 come first.

## State at handover

- `master` at the commit that added this file; S0 (strict TypeScript, type-aware lint) is merged (#81).
- GitHub secret scanning and push protection are **already enabled** on the repository. Do not add Gitleaks.
- Measured on `master` after S0:
  - 80 suppression lines (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`) in `src/` and `test/`. `ban-ts-comment` is already on through `tseslint.configs.recommended`; the 7 `@ts-ignore` in `src/` each carry an explicit disable of it.
  - No `*ngIf` / `*ngFor`. `ngClass` / `ngStyle` are in 6 templates: `filter.gallery`, `query-entry.search.gallery`, `search-field-base.gallery`, `uploader.gallery`, `settings-entry`, `users`.
  - CI (`.github/workflows/build.yml`, `test` job) does not run `tsc -p src/frontend/tsconfig.spec.json`.
  - `.gitignore` ignores neither `.env*` nor `.claude/settings.local.json`; `test/dex.yaml` is ignored.
  - No committed `.claude/settings.json`.
  - `fetch()` without a timeout: `src/backend/model/extension/ExtensionManager.ts` (extension download) and `ExtensionRepository.ts` (repository list). `EmailMessenger.ts` sets no nodemailer timeouts. The OIDC and geocoding requests were not checked.
  - `@eslint-community/eslint-plugin-eslint-comments` is not installed; version 4.8.1 accepts ESLint 9 and 10.
  - `eslint` is 9.32.0; ESLint 10 is current. `typescript-eslint` 8.73.0, `angular-eslint` 22.8.0 and `eslint-plugin-chai-friendly` 1.1.0 already accept ESLint 10.

## How to run it

1. **Impact report first.** Post one impact report for G1–G5 (format in [Upstream-Porting.md](Upstream-Porting.md)) and wait for user approval before changing code.
2. **Branch** `fork/g-guardrails` from `master`. **One commit per pack**, in order G1 → G2 → G3 → G4 → G5 (more commits per pack are fine; keep pack boundaries clear). G4 does not depend on the others, so it can be dropped from the PR if its findings need more work; G5 does not depend on G4.
3. **One PR to `master`** with `--repo GitchalWoo/pigallery2.5` (the `gh` default is upstream). Title it as the G1–G5 guardrails; list each pack's changes and gates in the description.

## Per-pack notes

- **G1** — Give each of the 80 suppression lines a reason (or remove it) in the same commit that turns on `require-description`, or lint fails. Convert the 6 `ngClass`/`ngStyle` templates before turning on `prefer-class-binding`. The `no-restricted-imports` boundary goes in the `src/frontend/**/*.ts` block of `eslint.config.mjs`; frontend specs that legitimately import backend code (if any) need a narrow override, not a weaker rule. Add the spec `tsc` as its own CI step.
- **G2** — Permissions are **ask**, not **deny**, for guardrail files (packs must still be able to edit them). `npm run verify` must stop at the first failure and must not need MariaDB. The `pretest-backend` checks must not break CI: CI builds `dist/en` before the backend tests and uses the `.nvmrc` Node. When shortening AGENTS.md, move content, do not lose it: framework-upgrade history goes to [UPGRADE_PLAN.md](UPGRADE_PLAN.md) or [Techdebt.md](Techdebt.md); keep every current rule and gotcha.
- **G3** — Pick timeouts that work on a Raspberry Pi over a slow link (tens of seconds, not a few). Test with a local server that accepts the connection and never answers.
- **G4** — Audit only; no `knip` config or CI step unless the result is clean. Do not delete dead code in files that came from upstream: list it in the PR.
- **G5** — `eslint` and `@eslint/js` to 10 together. Fix the findings of the rules ESLint 10 adds to `recommended` instead of disabling them; with G1's rules in place, any disable needs a reason anyway. Run `npm ls --all` after the lockfile change.

## Gates (whole PR)

- `ng lint` with 0 errors, `npm run build-en`, `npx tsc -p src/frontend/tsconfig.spec.json --noEmit`, full Vitest.
- Full Mocha on SQLite **and** MariaDB (G3 changes backend behaviour; G4 may remove dependencies). Follow AGENTS.md "Running Tests": the `nvm use` prefix, delete `test/tmp/config.json` before a run, build the frontend before the backend suite.
- Cypress smoke (`bootstrap.cy.ts`, `share.cy.ts`, `gallery.cy.ts`).
- A run of the 8086 test container if G4 removes a runtime dependency.
- CI green on the PR.

## Done when

- The PR is merged with the four pack commits.
- Fork-Packs.md marks G1–G5 done with the PR number; AGENTS.md's ESLint note and "Main Goal" bullet point to UX1 as next.
- No upstream commits are involved, so the ledger is unchanged.
