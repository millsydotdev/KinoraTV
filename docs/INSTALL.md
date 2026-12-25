# Install Kinora

Download current desktop packages from [GitHub Releases](https://github.com/millsydotdev/KinoraTV/releases/latest).

## Desktop requirements

- **Linux:** Requires WebKitGTK 4.1, GTK 3, OpenSSL, and GStreamer. Video codec
  availability depends on the installed GStreamer plugins. See the [codec guide](CODECS.md).
- **Windows:** Windows 10 (1809+) or Windows 11 with WebView2.
- **macOS:** macOS Catalina 10.15 or later.

For package formats and first-run steps, see the [README installation section](../README.md#installation).

## Android

KinoraTV and Kinora Remote have separate Android builds. Their download status,
verification limits, and known gaps are listed in the [Android apps plan](ANDROID-APPS-PLAN.md).
Direct Android downloads and store editions have separate update paths; do not
switch channels or uninstall a working app to migrate until the applicable
[signing and data-continuity gate](release/android-signing-continuity.md) passes.
Google Play and Amazon Appstore for Fire devices are coming soon, not verified
storefront downloads.

## Build from source

Follow [development setup](../DEVELOPMENT.md) for current prerequisites and build
commands. Do not use old package filenames from archived release instructions.
