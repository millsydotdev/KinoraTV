#!/usr/bin/env bash
# Stage genuine, disposable debug Android updater evidence for the strict
# verifier tests. Never use production keys or publish these test artifacts.
set -euo pipefail
# One fresh throwaway key per hosted job, selected explicitly by both debug
# Gradle builds in that job. Do not assume AGP's user-home debug key path.
if [ "$#" -eq 1 ] && [ "$1" = prepare ]; then
  test "${GITHUB_ACTIONS:-}" = true
  : "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}" "${JAVA_HOME:?}"
  test -x "$JAVA_HOME/bin/keytool"
  dir="$(realpath -e -- "$RUNNER_TEMP")/kinora-ci-android-debug-signing"
  mkdir -m 700 -- "$dir"
  key="$dir/debug.keystore"
  (umask 077; "$JAVA_HOME/bin/keytool" -genkeypair -alias androiddebugkey \
    -keystore "$key" -storetype JKS -storepass android -keypass android \
    -dname 'CN=Android Debug,O=Android,C=US' -keyalg RSA -keysize 2048 -validity 10000 -noprompt)
  test -s "$key"; test ! -L "$key"
  printf 'KINORA_CI_ANDROID_DEBUG_KEYSTORE=%s\n' "$key" >> "$GITHUB_ENV"
  printf '%s\n' 'Prepared runner-local disposable Android debug identity (not a release key)'
  exit 0
fi
test "$#" -ge 4; test "$#" -le 5
app="$1"; phase="$2"; input="$3"; tools="$4"
case "$phase" in direct) test "$#" -eq 4 ;; store) test "$#" -eq 5; test -f "$5" ;; *) exit 2 ;; esac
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
    if ! "$tools/apksigner" verify --print-certs "$dest/${names[0]}"; then
      printf '%s\n' 'Direct debug APK signature verification failed; no sidecar written' >&2
      exit 1
    fi
    debug_keystore="${KINORA_CI_ANDROID_DEBUG_KEYSTORE:?Expected prepared disposable CI debug identity}"
    expected_key="$(realpath -e -- "${RUNNER_TEMP:?}")/kinora-ci-android-debug-signing/debug.keystore"
    if [ "${GITHUB_ACTIONS:-}" != true ] || [ "$debug_keystore" != "$expected_key" ] || [ ! -s "$debug_keystore" ] || [ -L "$debug_keystore" ] || [ "$(realpath -e -- "$debug_keystore")" != "$expected_key" ]; then
      printf '%s\n' 'Prepared disposable CI debug key path missing or invalid; no sidecar written' >&2
      exit 1
    fi
    # This is Gradle's runner-local debug signing identity, not a release key.
    # SignAndroidUpdate verifies the exact certificate against the actual APK.
    ANDROID_KEYSTORE_PATH="$debug_keystore" ANDROID_KEYSTORE_PASSWORD=android \
      ANDROID_KEY_ALIAS=androiddebugkey ANDROID_KEY_PASSWORD=android \
      "${JAVA_HOME:?}/bin/java" scripts/SignAndroidUpdate.java "$app" "$version" "$dest/${names[0]}" "$tools/apksigner"
    ;;
  store)
    test -d "$dest"; test -f "$dest/${names[0]}"; test ! -e "$dest/${names[1]}"
    cp -- "$input" "$dest/${names[1]}"
    sha=$(sha256sum "$dest/${names[0]}" | cut -d ' ' -f1)
    node - "$app" "$version" "$dest" "$tools/aapt" "$tools/apksigner" "${KINORA_BUNDLETOOL:?}" "$sha" "$5" <<'NODE'
const {identity,verifyRelease,verifyStoreDebugApk}=require('./scripts/android-update-verifier.cjs');
const [app,version,dir,aapt,apksigner,bundletool,sha256,storeApk]=process.argv.slice(2);
const apk=identity(app,version).apk;
verifyRelease(dir,app,version,aapt,apksigner,bundletool,{
  sha256,url:'https://github.com/millsydotdev/KinoraTV/releases/download/v'+version+'/'+apk
});
verifyStoreDebugApk(app,version,dir,storeApk,aapt,apksigner);
NODE
    ;;
  *) exit 2 ;;
esac
