# Android distribution and signing continuity gate (KinoraTV and Kinora Remote)

Status: acceptance plan only. No signed release delivery, Play or Amazon enrolment,
store submission, real upgrade or cross-channel migration has been certified by
this document. An APK/AAB build, upload certificate or CI result is not proof of
the certificate on the APK actually installed from a store.

## Distribution contract

The default is **same-channel updates only**, separately for each app. Keep an
installed app on its original channel. The direct APK updater is for direct
downloads; a store build uses its store's update mechanism. Do not promise that
moving channels preserves app data, settings or pairing. Do not ask a tester
to uninstall a working app to switch channels.

The package identifiers are deliberately shared across distribution channels
for the same app, not between apps. Android package identity and signing
compatibility are necessary for in-place upgrades; they are not enough to prove
that a particular store will offer an update. A higher versionCode than the
currently installed build and store listing/track availability must also be
verified. Keep release version-code allocation monotonic **per application ID**
across all distributed tracks; do not accidentally strand earlier installations
by assigning an incompatible or permanently higher code to another track.

| App | Distribution | Application ID | Delivered signing identity | Version-code baseline/next | Updater owner | Same-channel evidence | Cross-channel evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| KinoraTV | Website/GitHub direct APK | io.github.millsydotdev.kinora | Pending authorized delivered APK SHA-256 certificate fingerprint | 0.7.0 candidate code 7000; actual baseline and next receipt pending | Direct signed updater + Android system consent | Open | Open; no migration promise |
| KinoraTV | Google Play | io.github.millsydotdev.kinora | Pending Play-delivered APK certificate; not upload key | Record actual track and installed code | Play | Open; coming soon | Open; no migration promise |
| KinoraTV | Amazon Appstore for Fire devices | io.github.millsydotdev.kinora | Pending exact Amazon-delivered APK certificate | Record actual Fire OS track and installed code | Amazon | Open; coming soon | Open; no migration promise |
| Kinora Remote | Website/GitHub direct APK | io.github.millsydotdev.kinora.remote | Pending authorized delivered APK SHA-256 certificate fingerprint | 0.7.0 candidate code 700; actual baseline and next receipt pending | Direct signed updater + Android system consent | Open | Open; no migration promise |
| Kinora Remote | Google Play | io.github.millsydotdev.kinora.remote | Pending Play-delivered APK certificate; not upload key | Record actual track and installed code | Play | Open; coming soon | Open; no migration promise |
| Kinora Remote | Amazon Appstore for Fire devices | io.github.millsydotdev.kinora.remote | Pending exact Amazon-delivered APK certificate and an approved intended Fire-device track | Record actual Fire OS track and installed code | Amazon, if supported and approved | Open; not a current storefront promise | Open; no migration promise |

Candidate codes above describe the source version policy at 0.7.0, not an
installed or distributed release receipt. Verify the actual APK/AAB and installed
codes before every claim. A direct download is not a debug APK; do not publish
debug builds or test keys to customer download pages.

## Signing and enrollment checkpoint

1. Before distributing the first signed direct APK, record the app's package ID,
   delivered signing-certificate SHA-256, exact versionName/versionCode, source
   commit, APK SHA-256 and channel. Keep the existing private signing key in
   the authorized release signing environment; record only public certificates
   and fingerprints. Do not combine the two apps' identity records.
2. Before enrolling in Play App Signing, determine whether the owner wants
   eventual direct-to-Play continuity. If so, verify the existing signing key is
   eligible for Play enrollment and that the delivered app-signing certificate
   is the chosen one. The upload key signs the submitted bundle; it is not
   the Play-installed app-signing identity. No enrollment, private-key export
   or store changes without separate owner approval.
3. Amazon documents Fire OS re-signing with an account-specific certificate.
   Treat the Amazon-delivered signer as a separate unknown until its actual
   exact approved track supplies evidence. Never assert Android/Fire OS
   migration eligibility based on the submitted APK signature.
4. Keep both stores' unknown-source installer permission, self-updater service
   or receiver/provider absent from delivered store builds. Store ownership
   must remain clear even after stale direct-update UI state or installer-origin
   changes. Do not add a direct APK bypass to the store lane.

The proposed direct updater deliberately accepts only a higher version code for
the same package and exact installed signer, with signed sidecar, size/digest,
ABI/minimum SDK, channel/version and approved HTTPS host checks before the
Android PackageInstaller session. Android may accept a documented signing
rotation lineage; that does not make the direct updater accept a different
certificate. Treat key rotation as a separate explicitly verified migration
design, not an implicit bypass.

## Operator receipt (one per app, channel and upgrade direction)

Capture the following on an authorized disposable test device or runtime, with
no access to the owner's phone, credentials, personal sources or pairing tokens:

- source commit and release/version track; exact baseline and candidate delivered
  APK SHA-256, package ID, versionName, versionCode, min/target SDK, actual device
  API/model and ABI, install origin and public signer certificate SHA-256;
- provenance of the **delivered** APK or base/split APK set, installed version
  and signer; for a store split bundle capture actual installed components,
  not just the AAB uploaded by the developer;
- any Android-supported signing-lineage receipt and store eligibility evidence
  for a requested cross-channel migration, with both baseline and target
  signing identities independently verified;
- updater path, consent UI and actual final system status; reject wrong package,
  signer, hash, version downgrade/equality, incompatible ABI/SDK, wrong channel,
  network disruption, denied consent and abandoned sessions without state loss;
- before/after real application-state evidence: KinoraTV disposable library,
  sample authorized source, favourites, resume history, appearance, Guide and
  captions; Kinora Remote disposable pinned pairing, no re-entry of PIN, and
  observed real controller actions before and after the update;
- final installed version/identity, preserved application behavior and
  relevant logs/screenshots (redacted), separate reviewer, and pass/open result.

For direct APK, run the actual in-app check/download/signature verification and
system user-consent install-over from the same authorized distribution signer.
Do not uninstall, reset data, substitute a manual adb install for updater
consent or claim historical upgrade using a freshly generated test key. A
disposable same-test-key baseline/candidate rehearsal is useful, but label it
as rehearsal and retain the real historical gate as open when there is no prior
authorized distributed APK.

For Play and Amazon, verify a genuine store-managed in-place update on the
authorized test track, including package, signer and data/pairing preservation.
An APK signed locally, a store AAB, or an OS-level install-over is not store
delivery/update evidence. Cross-channel testing is a separate, optional
acceptance matrix: direct → Play, direct → Amazon and reversals or Play ↔
Amazon only if the owner chooses to support those paths. If signing or store
eligibility fails, mark that direction unsupported or unresolved; never tell a
user to uninstall before a safe, separately proven state-transfer route exists.

## Public download/store wording

- Direct Android APKs: advertise availability only after the actual intended
  signed artifact and corresponding channel acceptance pass; no debug downloads
  under the release label.
- Google Play: **Coming soon** until the specific app listing and real delivery
  are verified.
- Amazon: **Amazon Appstore for Fire devices: coming soon**. Do not present
  Amazon as an ordinary Android-phone storefront, assert any exact Fire model,
  imply Vega support, or promise Kinora Remote availability on Fire devices.
  Fire OS (Android based) and Vega OS are different target/SDK tracks; test each
  intended device and ABI separately. A phone APK cannot establish Fire-device
  support. Do not show a live store download link before a verified listing.

No release, store submission, signing setup, public announcement or Android
backlog sign-off is authorized by this plan.

## Official guidance

- [Android app updates and multiple stores](https://developer.android.com/google/play/app-updates#apps-on-multiple-app-stores)
- [Play app signing and upload keys](https://developer.android.com/studio/publish/app-signing#app-signing)
- [Amazon App Signatures](https://developer.amazon.com/docs/app-submission/understanding-submission#amazon-app-signatures)
- [Amazon Appstore release notes](https://developer.amazon.com/docs/app-submission/release-notes)
