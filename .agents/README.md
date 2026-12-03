# Kinora Contributor Agents (`.agents/`)

Portable, self-contained agent playbooks for developing, auditing, and shipping Kinora.

**Zero external skills, plugins, or vendor-specific extensions are required.** Every rule, checklist, and verification command lives inside this repository and runs with standard Git, Node.js, npm, and Rust/Cargo. Any AI coding setup that reads `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or `.github/copilot-instructions.md` (Codex, Claude Code, Gemini CLI, Antigravity, Cursor, Windsurf, GitHub Copilot, OpenCode, Aider, or a custom agent) gets the exact same guardrails out of the box.

## Available Agents

| Agent | File | When to Run |
|---|---|---|
| **Contributor** | [agents/contributor.md](agents/contributor.md) | Starting any feature, refactor, or bug fix in `src/` or `src-tauri/` |
| **Security Auditor** | [agents/security-auditor.md](agents/security-auditor.md) | Touching Rust network/stream/XMLTV/IPC/CSP code, credentials, PINs, or dependencies |
| **UI/UX & Playback Reviewer** | [agents/ui-ux-reviewer.md](agents/ui-ux-reviewer.md) | Editing screens, CSS, theme tokens, overlays, docks, keyboard/TV nav, or Player UI |
| **Release & QA Gate** | [agents/release-qa.md](agents/release-qa.md) | Before pushing a branch, opening a PR, or cutting a release |

## How to Run an Agent in Any AI Tool

Ask your AI coding tool directly (no special slash command or plugin syntax needed):

- `"Follow .agents/agents/contributor.md to implement <task>."`
- `"Run .agents/agents/security-auditor.md against my current git diff."`
- `"Review my UI and player changes using .agents/agents/ui-ux-reviewer.md."`
- `"Run .agents/agents/release-qa.md before I open this PR."`

## Developer Tool Flow

- `npm run doctor` checks local readiness without installing dependencies, changing configuration, or contacting media sources.
- `npm run guard` checks security and repository hygiene rules.
- `npm run typecheck`, `npm test`, and `npm run test:rust` run focused verification; `npm run test:gate` runs the local gate, and `npm run ci` runs fuller CI parity.
- Use `scripts/native-smoke/` for isolated native launches. Never use the owner's real Kinora data folder for smoke tests.
- Run the specialist playbook that matches the files changed. Keep all tool output and reports free of source URLs, tokens, and credentials.

## Local Enforcement Hooks

Install Kinora's repository-managed Git hooks once (also runs automatically on `npm install` and `make setup`):

```bash
npm run hooks:install
```

This enables:

- `pre-commit`: `node scripts/repo-guard.mjs --staged --check-untracked`, version/changelog check, `npm run typecheck`, related Vitest tests, `cargo fmt --check`
- `commit-msg`: Conventional Commits + zero em-dash enforcement
- `pre-push`: full `repo-guard --all --check-untracked`, version/changelog check, `typecheck`, full Vitest suite, `cargo fmt`, `cargo clippy -D warnings`, and `cargo test`
