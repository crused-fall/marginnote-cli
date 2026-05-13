# Project Memory

Canonical long-term memory for `marginnote-cli`.

## Purpose
- This file stores durable product decisions and boundary rules for the standalone MarginNote native CLI.

## Durable decisions
- `marginnote-cli` is the standalone read-write CLI for MarginNote native capabilities.
- `mnaipro` remains the plugin / agent workflow CLI, and `mn-obsidian-bridge` remains the separate bridge CLI.
- The canonical GitHub repository for this package is `crused-fall/marginnote-cli`; keep package metadata and GitHub workflows aligned with that standalone boundary.
- CI-safe verification is `npm run check:ci`.
- Local end-to-end verification is `npm run check` or `npm run smoke`.
- `npm pack --dry-run` is the release artifact sanity check.
- `npm test` should enumerate explicit `tests/*.test.js` files; avoid the `node --test tests` shorthand on this toolchain because it is resolved as a module path.
- When a slice is complete, commit it immediately without asking for confirmation.
- Update the relevant memory/status/log files in the same change before moving on to the next slice.
- Preview-first behavior stays the default for supported writes.
- Machine-specific app paths should come from environment variables such as `MN4_APP_PATH` instead of hard-coded repo logic.
- Generated output, `node_modules/`, and temporary smoke artifacts should not be tracked in git.
