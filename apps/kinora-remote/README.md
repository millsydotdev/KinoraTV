# Kinora Remote for Android

Kinora Remote is a separate controller app for a paired Kinora server. Its Android
package ID is `io.github.millsydotdev.kinora.remote`.

## Pair and control

Scan the pairing QR code shown by Kinora, or enter the server address, certificate
fingerprint, and PIN manually. Check the fingerprint shown on both devices before
confirming the pairing.

The app verifies the fingerprint during the TLS handshake before sending a PIN or
command. It disables redirects and proxy use, checks the pin on every request, and
stores the bearer token encrypted with an Android Keystore key. Unpairing removes the
token and key.

The current controller restores a saved pairing after restart and supports directional
navigation, select, back, and play/pause. Automatic discovery and media browsing are
not implemented. Emulator launch is smoke-tested; QR pairing and control with a real
TV and physical phone still need acceptance.

## Downloads and builds

CI publishes a debug APK as a workflow artifact, retained for seven days. The release
workflow is configured to build and verify signed APK and AAB packages when signing
secrets are available. Check [Kinora releases](https://github.com/millsydotdev/KinoraTV/releases/latest)
for published packages.

Run the local unit tests and build a debug APK with:

```sh
./gradlew testDebugUnitTest assembleDebug
```
