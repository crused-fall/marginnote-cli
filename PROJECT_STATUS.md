# Project Status

Last updated: 2026-05-12

## Current phase
- The standalone `marginnote-cli` package is now scaffolded as its own repository surface.
- CI-safe verification is split from local smoke, so the repo can be validated without a live MarginNote app on every run.
- The current Node test entrypoints are verified with explicit test-file lists, so `npm test`, `npm run check:ci`, `npm run smoke`, and `npm run check` all pass on this toolchain.
- The public command surface remains stable: doctor, overview, capabilities, app, ai, and raw read.

## What is in place
- Public GitHub repository exists at `crused-fall/marginnote-cli`.
- Local `main` tracks `origin/main`.
- `README.md`, `AGENTS.md`, `PROJECT_MEMORY.md`, and `CHANGELOG.md` now document the standalone boundary.
- `check:ci` runs syntax checks plus `node:test` contract coverage.
- `check` adds the local smoke path on top of `check:ci`.
- `npm test` uses an explicit `tests/*.test.js` file list instead of the `node --test tests` shorthand.
- `npm pack --dry-run` is the release sanity check for the private package surface.

## Next work
- Extend contract tests when command shapes change.
- Keep release and CI workflows aligned with the stable command registry.
