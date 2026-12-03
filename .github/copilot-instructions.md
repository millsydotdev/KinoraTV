# GitHub Copilot Instructions for Kinora

Follow `AGENTS.md` as the primary architecture and security specification for this repository, and `DESIGN.md` for visual direction.

When assisting with Kinora contributions, apply the corresponding agent checklist from `.agents/agents/`:

- General development and PR prep: `.agents/agents/contributor.md`
- Security review (`src-tauri/`, `src/lib/native.ts`, CSP, capabilities, secrets, PINs): `.agents/agents/security-auditor.md`
- UI/UX, Player, theme tokens, overlays, and accessibility: `.agents/agents/ui-ux-reviewer.md`
- Release and QA gate verification: `.agents/agents/release-qa.md`

Always enforce:

- React (`src/`) owns UI/routing/state; Rust (`src-tauri/`) owns networking, persistence, parsing, and HLS stream proxying.
- Zero em-dashes in code, comments, UI text, or docs.
- Run `npm run guard`, `npm run typecheck`, and relevant tests before finalizing changes.
