# AGENTS.md - marginnote-cli workspace

This repository contains the standalone read-write CLI for MarginNote native capabilities.

## Scope
- Keep MarginNote app inspection, native AI evidence, supported preference writes, and raw read helpers here.
- Do not reintroduce plugin-workflow or Obsidian-bridge logic into this repository.
- Keep generated archives, temp outputs, and `node_modules/` out of version control.

## Before Acting
- Read `README.md`, `PROJECT_STATUS.md`, and `PROJECT_MEMORY.md` first.
- Prefer pure contract tests and local helpers before environment-heavy checks.
- Keep the shared `surfaceDocs` catalog and the command registry aligned with the CLI help footer.

## Verification
- Use `npm run check:ci` for CI-safe syntax and contract coverage.
- Use `npm run smoke` for the local MarginNote evidence path.
- Use `npm run check` before you hand work back if you changed user-visible behavior.
