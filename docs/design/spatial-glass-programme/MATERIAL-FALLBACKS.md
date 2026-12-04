# Material fallbacks

- User or OS reduced transparency: opaque theme-derived surfaces and zero blur.
- Unsupported `backdrop-filter`: opaque theme-derived surfaces, no blur.
- Forced colors: system Canvas/CanvasText, visible border, no shadow or blur.
- Lightweight, solid and performance presets: no backdrop blur; solid uses opaque material.
- Cinema context: `.force-dark` retains the cinema palette for controls. Native video remains native and is not sampled or read back.
- Foreground text and controls do not inherit material background alpha.

The current browser evidence covers Chromium. WebKitGTK, WebView2, macOS WebKit, Android WebView and television hardware still require current-build native verification.

The Broadcast Hub channel number is a precision exception within its parent material. It inherits the Hub tint and allows user opacity above 94%, but stays at 94% minimum for digit contrast.
