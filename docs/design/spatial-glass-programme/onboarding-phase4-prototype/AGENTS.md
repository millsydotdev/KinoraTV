# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

## Current owner direction (2026-12-05)

- Welcome: the owner selected `review-evidence/approved-welcome-reference.webp` as the desktop composition reference. Keep full-window cinematic room art, left-aligned type, five rounded icon-led interest groups, teal interaction accents scoped to onboarding, Easy Setup primary, Advanced Setup second, and restore/sample/defer actions quieter. The image is a reference only; controls remain live frontend components.
- The original Studio and TV visual references were recovered on 2026-12-06 and are preserved in `review-evidence/references/`. Compare the Studio as grouped navigation, a setup workspace, and a contextual preview. TV mode uses the astronaut artwork and five large vertical setup actions, followed by optional interests.
- Group Music with Radio and Books with Audiobooks on welcome. Keep their interest IDs and source flows separate downstream.
- Advanced Setup: use the Spatial Configuration Studio pattern with complete grouped left navigation, purpose-built central sections, and a truthful session summary where useful.
- TV: use reading-distance type, large vertical action rows, and clear focus. Do not make TV view a scaled desktop layout.
- Keep the art as a clean environment image. All interface content stays in frontend components.
- Preserve the previous Adaptive Hybrid implementation and Phase 3 references as historical Git evidence. The current direction is awaiting independent visual review; do not integrate it into production.
- The fresh side-by-side evidence and viewport captures are indexed in `review-evidence/README.md`. Keep the visible desktop artwork composition difference documented; do not claim owner approval or production readiness.
- The owner has asked to skip `/impeccable init`; keep that preference unless the owner changes it.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
