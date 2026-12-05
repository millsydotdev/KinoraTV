# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

## Current owner direction (2026-12-05)

- Welcome: full-window cinematic living-room image, strong left-aligned type, rounded selectable media-interest tiles, Easy Setup as the primary action, Advanced Setup second, and restore/sample/defer links kept quiet.
- Advanced Setup: use the Spatial Configuration Studio pattern with complete grouped left navigation, purpose-built central sections, and a truthful session summary where useful.
- TV: use reading-distance type, large vertical action rows, and clear focus. Do not make TV view a scaled desktop layout.
- Keep the art as a clean environment image. All interface content stays in frontend components.
- Preserve the previous Adaptive Hybrid implementation and Phase 3 references as historical Git evidence. The current direction is awaiting independent visual review; do not integrate it into production.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.
