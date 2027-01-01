# #049 / B03 isolated bundle-mode runtime

This operator is separate from mandatory ordinary native smoke. It requires
actual unsigned Linux Debian packages built from one exact clean commit and
trusted SHA-256 receipts for each artifact. Extraction does not install or
publish anything. Do not run against a user's installed app, real HOME,
production media library, external provider, signing key, or release.

## Prepare immutable inputs

On a qualified disposable Linux build host, create two clean worktrees at the
same agreed commit. Install locked dependencies in each with existing normal
project commands; do not share mutable dist or Rust target output. Build the
ordinary production package in one and staging package in the other:

```bash
npm run tauri:build -- --no-sign --bundles deb
npm run tauri:build:staging -- --no-sign --bundles deb
```

These are separate worktree commands, not two commands in the same checkout.
Preserve each exact .deb path, independent SHA-256, compiler/tool versions and
build log. No Git tag, release, package upload, signing, or publication.
Use only already authorized dependencies/build hosts. The runtime operator
does not prepare dependencies or build packages.

## Controlled runtime

Requirements: Linux x64 Debian package tools, pinned tauri-driver 2.2.0,
WebKitWebDriver, iproute2, Xvfb/xauth, xdotool, dbus-run-session, Node,
GNU timeout, util-linux unshare/setpriv and a separately authorized host where
passwordless sudo namespace creation is available. No interactive password,
privileged application process, or fallback host run is permitted.
Run in a clean exact-source checkout. Supply absolute paths to the trusted
packages, not a wildcard or a substituted binary. The evidence directory must
not already exist and must be under the disposable workspace. From the
qualified host, with the four KINORA_049_* variables set from exact build
receipts and the authorized package paths set as PROD_DEB and STAGE_DEB:

```bash
export KINORA_049_EXPECTED_SHA=... KINORA_049_PROD_DEB_SHA=...
export KINORA_049_STAGE_DEB_SHA=... KINORA_049_DIR=/absolute/disposable/workspace/lane-049
export PROD_DEB=/absolute/disposable/production.deb STAGE_DEB=/absolute/disposable/staging.deb
bash scripts/native-smoke/run-bundle-lane-049.sh "$PROD_DEB" "$STAGE_DEB"
```

The maintained wrapper uses the same privilege-drop policy as the hosted visual
gate: fresh network and PID namespaces, private proc filesystem, then original
non-root UID/GID, cleared groups, no-new-privs and zero capability sets before
starting the actual app or drivers. It passes a minimal explicit environment
into a new bootstrap HOME and dedicated Xvfb/D-Bus session. The Node operator
requires the actual network/PID namespace identities to differ from the outer
launcher, every capability set to be zero, all UID/GID identities to be the
expected non-root user, no supplementary groups and NoNewPrivs=1. It repeats
these checks for its own driver and the exact native binary process tied to the
actual X11 title. Any external link, IPv4/IPv6 default route, or missing
qualification fails before the product run. There is no host fallback.

The Node operator has a 330-second monotonic overall budget in addition to
bounded individual calls. A privileged outer GNU timeout caps the entire
namespace lifetime at 360 seconds plus 10 seconds forced-kill grace, including
detached driver/app descendants. Privilege is used for namespace setup and
lifetime enforcement only; the app and driver run unprivileged. Namespace PID 1
termination kills remaining owned descendants even if the Node cleanup fails.
An exact launcher-status sidecar preserves terminal exit and deadline even if
an early failure or hard timeout prevents the JSON receipt. It also checks the
complete terminal receipt before returning success.

Inside this environment it uses new HOME, XDG data/config/cache/state/runtime
paths and the dedicated display/session bus for child processes. It checks actual Debian
package/version/architecture, differing launcher paths and main executable paths (production `usr/bin/kinora`,
staging `usr/bin/kinora-staging`) and hashes, each launcher targeting its own
main executable (exact bare name or /usr/bin/<name>, never an alternate directory or
symlink), exact matching Tauri Icon name, installed
launcher icon bytes, and the real native X11 title bound to the exact
extracted executable's process rather than a browser title. Actual native
app_info and About must agree on product name, exact current SHA/version,
environment, release profile, data directory and channel UI.

One shared disposable HOME is intentional: the operator launches production, then staging;
it turns staging `Interface sounds` off, reopens production to check its saved updater
preference, then reopens staging to verify the sound preference persisted. The
production reopen also tests WebView storage markers across bundle identities and
hashes each other lane's native XDG data/config/cache/state directory without
following symlinks. Stage --server and --headless are attempted only against
the disposable production sentinel and must exit 2 before changing anything.
Production's legitimate standalone server still has its independent
existing native gate. No real server is started by this operator.

The actual native updater wrong-lane request must return the exact blocked
receipt before a network operation; no admitted valid endpoint is requested
and no update is installed. The real automatic-check switch is turned off
when the About route becomes reachable. Earlier background attempts may
occur inside the isolated namespace; zero external egress is enforced by
the namespace, not by claiming there are no attempted requests. The ordinary
native parser/manifest tests separately cover authorized lane defaults and
exact same-tag package URL/manifest acceptance without fetching a release.

Capture the JSON receipt, launcher-status sidecar, privilege/namespace receipts,
per-launch driver logs, screenshots and artifact
hashes. If any prerequisite, window title, package name/icon, actual native
receipt, sentinel, or cleanup condition fails, the row remains unverified.
Also run the existing version guard, strict Rust tests/Clippy and complete
hosted quality matrix. An unsigned unpacked Linux package does not prove
signature validity, OS installation/updater behavior (including secondary
package-path coexistence), Windows/macOS/Android,
physical devices, or staging publication. Those remain their own gates.

For the staging development command, the maintained configuration test
requires Vite --mode staging while production dev uses ordinary Vite.
If the original reviewer requires running dev as well as packaged modes,
use the same separately qualified privilege/network/PID namespace policy and
fresh child environment; launch each from a separately isolated exact checkout with its actual
tauri:dev / tauri:dev:staging command and disposable HOME/XDG paths, verify
About environment plus debug vs release distinction, native data path,
same SHA and X11 title; close before running the other. Never reuse
production/staging development server or mutable dist on port 5199.
