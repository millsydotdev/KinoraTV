# Kinora Remote for Android

This is a separate Android app with package ID `io.github.millsydotdev.kinora.remote`. It currently provides manual pairing and a small set of remote controls.

Pairing requires an HTTPS URL on a private IPv4 LAN and the TV's SHA-256 certificate fingerprint. The app checks that fingerprint during the TLS handshake before it sends the pairing PIN, disables redirects and proxy use, and applies the same pin on every request. The bearer token is encrypted with an AES-GCM key held by Android Keystore. Unpairing removes both the encrypted token and key.

Build and run local checks with:

```sh
./gradlew testDebugUnitTest assembleDebug
```

This is an unsigned debug build. The UI supports directional navigation, select, back, and play/pause. Discovery, QR scanning, media browsing, production signing, and device testing are not part of this first slice.
