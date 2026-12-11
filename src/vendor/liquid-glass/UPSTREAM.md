# Liquid Glass UI optical layer

Source: [bilalgursen/liquid-glass at 81a9f3aa223391c22fc56289734bfc2e73143d9c](https://github.com/bilalgursen/liquid-glass/tree/81a9f3aa223391c22fc56289734bfc2e73143d9c/src/components/liquid-glass).
Copyright (c) 2026 Bilal Abdullah Gürşen. See the adjacent MIT LICENSE.

The official [search registry item](https://liquidglass.onemorethink.dev/r/search.json) matched all four source files byte-for-byte at that revision. Kinora uses its optical layer, not the item's separate search controller. React is the only runtime dependency here, already supplied by Kinora. The controller and its @ui-sdk/core and @ui-sdk/react dependencies were not added.

| Upstream filename | Git blob |
| --- | --- |
| dom-snapshot.ts | 41067e82dd83ea55aaa61f021c62382840ad27ae |
| engine.ts | 8353db268bf810d2866ed0ca669f2b914a29c991 |
| glass-layer.tsx | 680ea18f4cbf37756cab07d23ff86b7b2083727c |
| glass-search.tsx (reference only) | 990ed1f63d1888bde38cdbe60389344997cd56f7 |

## Reproducing the vendored files

Copy the three optical source files and the LICENSE directly from the pinned commit. Emit their JavaScript without modifying application type-checking policy (Kinora's compiler is TypeScript 7.0.2, source files gathered into one directory):

    node node_modules/typescript/bin/tsc --ignoreConfig --target es2022 --module esnext --moduleResolution bundler --jsx react-jsx --skipLibCheck --removeComments --outDir ./out dom-snapshot.ts engine.ts glass-layer.tsx

Remove the emitted _jsx(GlassStyles, {}), child from GlassLayer. The kit injects an inline style element by default; Kinora's packaged policy only accepts external styles. For glass-layer.css, copy the GLASS_CSS template, substitute the literal TEMPO_CSS from engine.js, trim leading/trailing whitespace, and append a newline. The stylesheet is bundled normally; no CSP or build hooks are changed. glass-layer.d.ts is the local declaration for the props this app uses.

The adapter enables a single non-live layer only for full-optical, mouse/keyboard desktop-style use. Its background capture is limited to the header search container; it does not capture films, artwork, or the app-wide DOM. Native search, list, form submission, modal and focus logic stay in Kinora. Unsupported rendering, GPU context loss, touch, TV, reduced motion/transparency and non-full modes retain native/CSS search.
