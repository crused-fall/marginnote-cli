# marginnote-cli

`marginnote-cli` is the standalone read-write CLI for MarginNote native capabilities. It is intentionally separate from `mnaipro`, which remains the CLI for the plugin / agent workflow, and from `mn-obsidian-bridge`, which is the separate CLI for the MarginNote ↔ Obsidian bridge.

## What it does in v1

- Inspect the installed MarginNote app bundle and runtime state
- Inspect the installed app bundle, resource, and container paths
- Inspect native AI evidence, prompt modules, local preferences, and container traces
- Export patch-compatible or full restorable native AI preference snapshots
- Update supported native AI preferences with explicit `restore`, `set`, `patch`, and `reset` commands
- Inspect a concise native AI status summary with prompt-module, OCR, and container-trace counts
- Inspect a top-level native AI capability map across prompts, study, memory, traces, OCR, and Breakdown
- Inspect a visible-vs-restricted native AI boundary map with can / cannot evidence
- Inspect the native AI prompt-module packs, tool-contract signals, and category coverage
- Inspect native AI study-mode signals and the adjacent prompt surface
- Inspect native AI Breakdown and persistence traces with a diagnostic tree
- Inspect native AI chat-memory and conversation-trace surfaces
- Render a native AI supervision matrix
- Mirror AI OCR template governance
- Summarize native AI Breakdown evidence
- List the command registry and capability groups through a stable `capabilities` command
- Render a top-level `overview` evidence map across app inspection, doctor, AI overview, and capabilities
- Keep `capabilities` and `--help` on the same shared `surfaceDocs` command catalog, so the visible command surface does not drift
- Read local files and directories as a raw escape hatch

## Command shape

```bash
marginnote-cli doctor
marginnote-cli overview
marginnote-cli capabilities
marginnote-cli app status
marginnote-cli app inspect
marginnote-cli app inventory
marginnote-cli ai status
marginnote-cli ai overview
marginnote-cli ai boundaries
marginnote-cli ai prompts
marginnote-cli ai study
marginnote-cli ai traces
marginnote-cli ai memory
marginnote-cli ai preferences export ./preferences.snapshot.json --snapshot
marginnote-cli ai preferences restore ./preferences.snapshot.json --dry-run
marginnote-cli ai preferences set mindbooks_use_ai_ocr true --dry-run
marginnote-cli ai preferences patch ./preferences.json --dry-run
marginnote-cli ai preferences reset --all --dry-run
marginnote-cli ai inspect
marginnote-cli ai matrix
marginnote-cli ai templates
marginnote-cli ai breakdown
marginnote-cli read /Applications/MarginNote\ 4.app/Contents/Info.plist
```

### JSON policy

- Default output is human-readable text.
- Add `--json` for a stable machine-readable envelope.
- `--compact` emits a one-line summary for quick scripting.
- Errors in JSON mode should remain machine-readable and should not include secrets.
- `marginnote-cli capabilities` is the stable entrypoint for the command registry, while `doctor` keeps the broader health view.
- `marginnote-cli overview` is the quickest way to inspect the full MarginNote-native evidence map in one pass.
- `marginnote-cli ai status` is the quickest way to inspect native AI health, prompt-module counts, OCR template counts, and container traces.
- `marginnote-cli ai status` now also gives a short `next=` hint for the supported snapshot / restore workflow in compact mode.
- `marginnote-cli ai overview` is the quickest way to inspect the full native AI capability map in one pass.
- `marginnote-cli ai boundaries` is the quickest way to inspect what is visible, what is still restricted, and what is not currently evidenced.
- `marginnote-cli ai prompts` is the quickest way to inspect prompt-module packs, internal tool names, and category coverage.
- `marginnote-cli ai study` is the quickest way to inspect Guide / Quiz / Explain study-mode signals and the adjacent prompt surface.
- `marginnote-cli ai traces` is the quickest way to inspect native AI Breakdown and persistence traces, plus the next file to check.
- `marginnote-cli ai memory` is the quickest way to inspect chat-memory surfaces and conversation-trace evidence.
- `marginnote-cli doctor` and `marginnote-cli ai overview` now also point at the matching snapshot / restore workflow for supported native AI preferences.
- `marginnote-cli ai preferences export` writes a patch-compatible JSON object by default, and `--snapshot` writes a full restorable snapshot envelope with `patch` and `missingKeys`.
- `marginnote-cli ai preferences restore` accepts either a full snapshot envelope or a plain patch object; patch-only restore stays conservative and does not reset missing keys.
- `marginnote-cli ai preferences set`, `marginnote-cli ai preferences patch`, and `marginnote-cli ai preferences reset` are the supported write paths for native AI preference edits; use `--dry-run` first.
- `--preference-domain` now threads through native AI inspection too, so you can point both reads and writes at a temporary defaults domain for isolated apply testing.

## Environment

The CLI looks for the app bundle at `MN4_APP_PATH` first, then falls back to `/Applications/MarginNote 4.app`.

```bash
export MN4_APP_PATH="/Applications/MarginNote 4.app"
marginnote-cli ai inspect --json
```

## Install

```bash
cd <path-to-marginnote-cli>
npm install
npm run check:ci
npm run smoke
npm run check
npm pack --dry-run
npm link
```

That puts `marginnote-cli` on PATH.

The write surface is intentionally narrow: use `export` when you want either a patch-compatible object or a full `--snapshot` restore point, then `restore`, `set`, `patch`, or `reset` for supported native AI preferences, and prefer `--dry-run` before applying anything for real.

## Repo-local smoke

This repo now has its own isolated smoke harness:

```bash
npm run smoke
npm run smoke:json
npm run smoke:compact
```

It uses a temporary defaults domain, runs a real `export -> set -> readback -> restore -> readback` loop, and cleans the temporary domain afterward, so it can verify the supported write surface without touching your real MarginNote preferences.

## Repository docs

- Public GitHub repository: `https://github.com/crused-fall/marginnote-cli`
- `AGENTS.md` documents the repository scope and verification rules.
- `PROJECT_STATUS.md` captures the current phase and short-term direction.
- `PROJECT_MEMORY.md` captures the durable product boundary and release assumptions.
- `CHANGELOG.md` records user-visible changes for tagged releases.
