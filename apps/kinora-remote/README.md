# Kinora Remote for Android

This is a separate Android app with package ID `io.github.millsydotdev.kinora.remote`. Pair by scanning the QR code on the TV or entering the TV address, fingerprint, and PIN manually. Compare the displayed fingerprint with the one on the TV and confirm it to pair.

Pairing requires an HTTPS URL on a private IPv4 LAN and the TV's SHA-256 certificate fingerprint. The app checks that fingerprint during the TLS handshake before it sends the pairing PIN, disables redirects and proxy use, and applies the same pin on every request. The bearer token is encrypted with an AES-GCM key held by Android Keystore. Unpairing removes both the encrypted token and key.

Build and run local checks with:

```sh
./gradlew testDebugUnitTest assembleDebug
```

Gradle produces a debug APK. The app restores a saved pairing after restart and supports directional navigation, select, back, and play/pause. Automatic discovery and media browsing are still planned. The APK launched on an API 36 emulator. Scanning, pairing, and controlling a real TV from a physical Android device are pending acceptance. Production signing is a separate release step.
