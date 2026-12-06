# Material Lab evidence

These current-run images were captured from the development-only `/dev/material-lab` route with an isolated Chromium profile, labelled Kinora demonstration content, and no external media source.

- [1440×900 desktop](material-lab-1440x900.png)
- [1024×768 compact](material-lab-1024x768.png)
- [375×812 mobile](material-lab-375x812.png)

All three renders showed 11 preset cards, document width equal to viewport width and zero browser page errors. This does not establish native WebView behavior, performance, video compositing, assistive technology behavior or visual acceptance.

## Production content-role consumer (2026-12-06)

The Home empty Live TV setup banner now uses the shared design-system `Card` with the `content` material role. These screenshots were captured from `/` after choosing **Set up later**, in a fresh isolated browser context with synthetic demo catalogue content and no provider connections.

- [Home banner, 1440×900](home-setup-banner-1440x900.png)
- [Home banner, 375×812](home-setup-banner-375x812.png)

The rendered banner exposes `data-material-surface="content"`; computed fill, border, shadow and 16px radius come from the shared theme/material system, while the existing accent stripe and 28px × 36px content padding remain. At 375px the document width equals the viewport width. Browser console errors: zero. These Chromium captures do not verify native WebView appearance or assistive technology behavior.
