#!/usr/bin/env bash
# Stage genuine, disposable debug Android updater evidence for the strict
# verifier tests. Never use production keys or publish these test artifacts.
set -euo pipefail
test "$#" -eq 4
app="$1"; phase="$2"; input="$3"; tools="$4"
case "$app" in tv|remote) ;; *) exit 2 ;; esac
test -f "$input"; test -x "$tools/aapt"; test -x "$tools/apksigner"
version=$(node -p "require('./package.json').version")
dest="${RUNNER_TEMP:?}/kinora-$app-android-release-fixture"
readarray -t names < <(node -e 'const {identity}=require("./scripts/android-update-verifier.cjs");const row=identity(process.argv[1],process.argv[2]);console.log(row.apk+"\n"+row.aab)' "$app" "$version")
test "${#names[@]}" -eq 2
case "$phase" in
  direct)
    # Copy before building store mode, whose debug APK uses the same path.
    mkdir "$dest"
    cp -- "$input" "$dest/${names[0]}"
    "$tools/apksigner" verify --print-certs "$dest/${names[0]}"
    debug_keystore="${ANDROID_USER_HOME:-$HOME/.android}/debug.keystore"
    test -f "$debug_keystore"
    # This is Gradle's runner-local debug signing identity, not a release key.
    # SignAndroidUpdate verifies the exact certificate against the actual APK.
    ANDROID_KEYSTORE_PATH="$debug_keystore" ANDROID_KEYSTORE_PASSWORD=android \
      ANDROID_KEY_ALIAS=androiddebugkey ANDROID_KEY_PASSWORD=android \
      java scripts/SignAndroidUpdate.java "$app" "$version" "$dest/${names[0]}" "$tools/apksigner"
    ;;
  store)
    test -d "$dest"; test -f "$dest/${names[0]}"; test ! -e "$dest/${names[1]}"
    cp -- "$input" "$dest/${names[1]}"
    sha=$(sha256sum "$dest/${names[0]}" | cut -d ' ' -f1)
    node - "$app" "$version" "$dest" "$tools/aapt" "$tools/apksigner" "${KINORA_BUNDLETOOL:?}" "$sha" <<'NODE'
const {identity,verifyRelease}=require('./scripts/android-update-verifier.cjs');
const [app,version,dir,aapt,apksigner,bundletool,sha256]=process.argv.slice(2);
const apk=identity(app,version).apk;
verifyRelease(dir,app,version,aapt,apksigner,bundletool,{
  sha256,url:'https://github.com/millsydotdev/KinoraTV/releases/download/v'+version+'/'+apk
});
NODE
    ;;
  *) exit 2 ;;
esac
