# Material performance

The resolver supports Full, Balanced, Lightweight and Solid tiers. Full caps blur at 32px; Balanced caps at 12px. Lightweight and Solid emit `backdrop-filter: none`; reduced transparency, increased contrast, forced colors and unsupported filters also disable sampling. Dense roles default to no sampling, and TV Guide cells do not receive individual filters.

The initial development-only Material Lab compares all 11 existing presets against the same owned CSS test pattern and reports the resolver's effective values. Browser captures were inspected at 1440x900, 1024x768 and 375x812. These are visual and layout checks, not performance measurements.

No comparative CPU, GPU, memory, frame-time or dropped-frame measurements are available. Browser feature support is not a substitute for native performance measurement. Chromium computed-style evidence is recorded in [Material Lab evidence](material-lab-evidence/README.md); WebKitGTK, WebView2, macOS, Android, 4K and television-class devices remain unmeasured. No deterministic local video fixture was used, so video coexistence and active playback performance remain open.
