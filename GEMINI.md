# Kinora AI Contributor Instructions (Gemini)

Read `AGENTS.md` first: it is the single authoritative specification for Kinora's architecture boundaries, security invariants, commands, and gotchas.

Before implementing, reviewing, or releasing changes, load the matching specialist protocol from `.agents/agents/` (see `.agents/README.md`):

- Feature, refactor, or bug fix: `.agents/agents/contributor.md`
- Security-sensitive code (`src-tauri/`, IPC, CSP, credentials, PINs, deps): `.agents/agents/security-auditor.md`
- UI, CSS, Player, overlays/docks, themes, or keyboard/TV navigation: `.agents/agents/ui-ux-reviewer.md`
- Pre-push, PR, or release verification: `.agents/agents/release-qa.md`
