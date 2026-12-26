# Upstream source notes

## Floating Tab Bar source adaptation

`glass-tab-bar.tsx`, `glass-tab-bar-motion.ts`, and `glass-lens.tsx` are adapted from `bilalgursen/liquid-glass` at pinned commit `38ed8b9b2792e80cc6878230f395318a9c1d4d61` (MIT; see adjacent `LICENSE.upstream`). Kinora adds a resolver-driven optical gate so the same semantic tabs remain available through the local CSS fallback when the effective `content` role, motion preferences, or platform policy does not admit the renderer. Existing Kinora Appearance tokens own fallback, focus, and forced-colors paint. No third-party runtime dependency was added.
