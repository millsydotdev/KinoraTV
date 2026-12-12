# Liquid Glass UI optical layer

Source: [bilalgursen/liquid-glass at 81a9f3aa223391c22fc56289734bfc2e73143d9c](https://github.com/bilalgursen/liquid-glass/tree/81a9f3aa223391c22fc56289734bfc2e73143d9c/src/components/liquid-glass).
Copyright (c) 2026 Bilal Abdullah Gürşen. See the adjacent MIT LICENSE.

The official [search registry item](https://liquidglass.onemorethink.dev/r/search.json) matched all four source files byte-for-byte at that revision. Kinora uses its optical layer, not the item's separate search controller. The search optical layer needs only React, already supplied by Kinora. The Search widget and its separate controller are not used.

| Upstream filename | Git blob |
| --- | --- |
| dom-snapshot.ts | 41067e82dd83ea55aaa61f021c62382840ad27ae |
| engine.ts | 8353db268bf810d2866ed0ca669f2b914a29c991 |
| glass-layer.tsx | 680ea18f4cbf37756cab07d23ff86b7b2083727c |
| glass-button.tsx | fbb769ff2b45a0cc9979b184bfcb273ece5b84c6 |
| glass-card.tsx | bba543f616c83c5b87cd221e4b141b61980e7dd8 |
| glass-search.tsx (reference only) | 990ed1f63d1888bde38cdbe60389344997cd56f7 |

## Reproducing the vendored files

Copy the five optical source files and the LICENSE directly from the pinned commit. Emit their JavaScript without modifying application type-checking policy (Kinora's compiler is TypeScript 7.0.2, source files gathered into one directory):

    node node_modules/typescript/bin/tsc --ignoreConfig --target es2022 --module esnext --moduleResolution bundler --jsx react-jsx --skipLibCheck --removeComments --outDir ./out dom-snapshot.ts engine.ts glass-layer.tsx glass-card.tsx glass-button.tsx

Remove the emitted _jsx(GlassStyles, {}), child from GlassLayer. The kit injects an inline style element by default; Kinora's packaged policy only accepts external styles. For glass-layer.css, copy the GLASS_CSS template, substitute the literal TEMPO_CSS from engine.js, trim leading/trailing whitespace, and append a newline. The stylesheet is bundled normally; no CSP or build hooks are changed. glass-layer.d.ts is the local declaration for the props this app uses.

The adapters enable non-live layers only for full-optical, mouse/keyboard desktop-style use. Search background capture is limited to the header search container; it does not capture films, artwork, or the app-wide DOM. Native search, list, form submission, modal and focus logic stay in Kinora. Unsupported rendering, GPU context loss, touch, TV, reduced motion/transparency and non-full modes retain native/CSS surfaces. The Now Playing metadata uses the complete GlassCard in documented tinted mode (no backdrop capture); the official card registry item has no extra dependencies and also matches the pinned source.

## GlassBadge optic for the Home sample status

The upstream [badge registry item](https://liquidglass.onemorethink.dev/r/badge.json) matches
`glass-badge.tsx` at the same pin (Git blob `ec26e2d10f03c79d49b631d08d42593e207c7b84`).
Its baked lens/bevel/shadow, quarter-resolution backdrop sampling, tint, refraction, dispersion,
and renderer/observer lifecycle are retained in `glass-badge.js`. The JavaScript is transpiled
as above from this pinned input. This is the badge **optic**, not the original moving marquee widget.

The adaptation removes the text painter, animation/hover loop, body reflection and CSS injection.
The view never requests another frame for motion, and captures only its positioned status wrapper;
it skips the accessible text and the canvas host. The app keeps its DOM label and local CSS backing
under the optic. One Home sample-mode status may mount this optic; forced colors, reduced effects,
touch/compact, TV and non-full optical modes keep the static CSS/DOM status. No authority,
resolution, audio or other factual media badge uses this widget.

## Sources playlist refresh action

`GlassActionButton` adapts the idle/merged optical droplet from the [original MIT action button at the same pinned revision](https://github.com/bilalgursen/liquid-glass/blob/81a9f3aa223391c22fc56289734bfc2e73143d9c/src/components/liquid-glass/glass-action-button.tsx). The adjacent licence applies to the upstream layer. Kinora keeps its native button, recorded playlist import state and cancellation, without the upstream page sweep, animated name rewriting, or injected letter stylesheet. The reusable WebGL layer receives only a passive, button-sized decorative CSS backdrop, never the Sources dialog contents or the wider app. Static external CSS preserves the operating-system and in-app visual fallbacks; no dependency is added.

## GlassButton for the Help Centre setup link

The Help Centre link uses the complete GlassButton in tinted, no-pull, asChild mode. Its declared SDK dependencies are the registry's exact @ui-sdk/core and @ui-sdk/react 0.1.0-beta.13, both Apache-2.0 (license notices included in the published packages). The SDK is loaded only with the lazy GlassButton chunk; the actual Open setup link uses the asChild path and retains routing, role, URL and keyboard behavior. No app-wide SDK CSS is imported.

## Notification surface

The pinned [GlassToast source](https://github.com/bilalgursen/liquid-glass/blob/81a9f3aa223391c22fc56289734bfc2e73143d9c/src/components/liquid-glass/glass-toast.tsx) (Git blob `08155ee118536e5955a545e871211a4cd1502481`) supplies the radial frost settings. Kinora reuses the existing optical renderer with a notification-stack boundary, no page gather, no pointer tracking, and no additional queue. Only the newest toast may mount an optic. Text and controls are never sampled; normal notice, error, Undo, timeouts and docking remain with the existing provider.

## Appearance Display Options Switch

Settings > Appearance > Display Options adapts the
[pinned Switch](https://github.com/bilalgursen/liquid-glass/blob/81a9f3aa223391c22fc56289734bfc2e73143d9c/src/components/liquid-glass/controls/Switch.tsx)
scale, pressed lens, travel spring, track drawing and controls/glass shaders.
The JS helpers are emitted with Node's stripTypeScriptTypes from the pinned
controls/glass TypeScript, with comment punctuation normalized to Kinora's
repository rules. They retain the adjacent MIT licence.

- NativeGlassSwitch adapts the actual state-driven upstream control, while
  using one native checkbox with switch semantics instead of the demo's
  SDK/local state, pointer capture/flick and extra label. Kinora retains
  preference ownership and the native input across reduced/fallback modes.
- CSS remains visible until the shared WebGL2 renderer presents a frame,
  and returns on context loss, unavailable rendering, reduced modes, touch
  and TV. Individual controls have 2D display canvases, no separate WebGL
  contexts. No page, media or app state is sampled, and no dependency added.
- The renderer uses the current Kinora accent and the display switch's shared
  contrast-safe neutral track token. It stops scheduling with no
  registered views. Source adoption is not runtime or native acceptance.
