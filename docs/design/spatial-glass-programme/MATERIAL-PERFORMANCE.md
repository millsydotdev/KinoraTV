# Material performance

The resolver bounds blur at 32 px and supports full, balanced, lightweight and solid tiers. Lightweight and solid remove backdrop sampling; reduced transparency, unsupported filters and forced colors also bypass blur. Dense role defaults avoid large blur values, and this change does not add per-cell filters to guide grids.

No comparative CPU, GPU, memory, frame-time or dropped-frame measurements were available in this run. Browser feature support is not a substitute for native performance measurement. Chromium computed-style evidence is recorded locally; WebKitGTK, WebView2, macOS, Android, 4K and television-class devices remain unmeasured.
