# Security Policy

Kinora is designed with a defense-in-depth security model to safeguard user privacy, network boundaries, and playback integrity.

## 1. Supported Versions

The project prioritizes the current stable release and the active development/release-candidate branch. The [Releases page](https://github.com/millsydotdev/KinoraTV/releases) identifies published versions; a development branch is not a published release. Older releases are not guaranteed security backports. If a vulnerability affects an older build, report the exact version and platform.

---

## 2. Reporting a Vulnerability

If you discover a security vulnerability or security bug in Kinora, please report it privately.

**Do not disclose security vulnerabilities through public GitHub issues, discussions, or pull requests.**

### Preferred Reporting Method

Use GitHub's Private Vulnerability Reporting:

1. Navigate to the repository's **Security** tab.
2. Select **Advisories** and click **Report a vulnerability**.
3. Provide a detailed summary, proof of concept, and affected platforms.

### Alternative Reporting Method

If GitHub Private Vulnerability Reporting is unavailable, the existing published contact is `security@millsy.dev`. Mailbox ownership/delivery has not been independently verified. Do not transmit sensitive exploit details until a private channel with the maintainer is confirmed.

Please include:

- A clear description of the vulnerability.
- Steps to reproduce or a minimal proof-of-concept.
- Exact version/build SHA and affected platforms (Windows, macOS, Linux, Android KinoraTV or Remote).
- Potential impact and risk assessment.

### Response Timeline

- **Initial acknowledgement and triage:** The maintainer aims to respond promptly; response times depend on availability and are not guaranteed.
- **Remediation and Release:** Prioritized according to severity. We request that reporters maintain coordinated disclosure until an official patch is published.

---

## 3. Architectural Security Invariants

When evaluating potential vulnerabilities, keep Kinora's core security invariants in mind:

1. **Guarded Network Client (`src-tauri/src/fetch.rs`):**
   - Native external source/stream requests use the guarded native fetch engine; local device and server flows have distinct authority. Do not bypass guarded resolution, redirects or redaction.
   - Kinora intentionally disables system proxies (`no_proxy()`) to prevent proxy-based SSRF bypasses.
   - Hostnames are resolved through a guarded DNS resolver; production loopback, private, CGNAT, link-local and multicast IP destinations are blocked. Deliberate loopback fixture paths are dev-only and rejected in release builds.
   - Every redirect hop is re-validated against security policy.
   - Keep credential-bearing paths and query tokens out of errors and logs; verify the actual error path before claiming redaction.

2. **Stream URL and Credential Isolation:**
   - Opaque playback handles isolate upstream addresses and tokens from the renderer; provider credentials and metadata stores have separate ownership and lifetime policies.
   - Native guarded media playback receives opaque handles via `kstream://localhost/<handle>` (Linux/macOS) or `http://kstream.localhost/<handle>` (Windows/Android WebViews). Browser-only previews and intentional local device paths are separate and do not establish native playback security.
   - Do not expose upstream credentials in DOM, plain-text storage or logs. Native schema 4 stores saved playlist/guide addresses in authenticated encrypted form; legacy files require guarded migration. Do not claim universal absence of stored credentials without validating the actual store.

3. **Local-First Profile Persistence:**
   - Use user-scoped restrictive storage permissions where the OS supports them. Verify actual ownership and recovery on the target platform.
   - Do not transmit saved private information without user authorization. User-selected providers may receive authentication required for the requested connection; that is not telemetry authorization.

4. **Guarded Playback Formats:**
   - HLS, MPEG-DASH, and direct HTTP(S) media, including MPEG-TS, are served through the native guarded stream path; the page receives opaque handles rather than upstream addresses.
   - DRM streams and unsupported encryption schemes are refused at the protocol layer.

5. **Parental PIN Cryptographic Protection:**
   - New PIN records use PBKDF2-HMAC-SHA256 with a cryptographically random salt and 100,000 iterations in the native PIN implementation (`src-tauri/src/pin.rs`).
   - Guarded legacy verification can return an upgraded record after a valid legacy PIN; older stored records may still exist until migrated. New PIN records do not store plaintext PINs.
   - Lockout mechanisms throttle consecutive failed attempts; complete platform-specific persistence and recovery require their own verification.

---

## 4. Software Supply Chain & Dependency Governance

Kinora enforces automated supply chain controls across development and CI/CD:

1. **Automated Vulnerability Audits:**
   - Rust dependencies: Verified via `cargo audit` against the RustSec Advisory Database.
   - Dependency bans and licensing: Enforced via `cargo deny` (`advisories`, `licenses`, `bans`, `sources`).
   - Node dependencies: Audited by the applicable security and release workflows using `npm audit`.

2. **Software Bill of Materials (SBOM):**
   - The production workflow generates a CycloneDX SBOM (`node scripts/generate-sbom.cjs`). Optional frontend-builder evidence includes an npm-resolved SBOM. The current staging workflow produces checksums but does not generate an SBOM.
   - The production generator catalogues direct frontend dependencies declared in package.json and named crate/version entries from Cargo.lock with PURL identifiers. It does not enumerate resolved frontend transitive dependencies or prove an active native dependency graph; the separate frontend-builder SBOM uses npm resolved data.

3. **Secret Scanning:**
   - Repository commits and pull requests are scanned for leaked credentials, private keys, and API tokens using Gitleaks in CI.

4. **Cryptographic Release Integrity:**
   - Production release assets require verification against SHA-256 checksums (`SHA256SUMS.txt`).
   - Production updater payloads require Minisign verification and signed-version binding; APK signing is separate. Unsigned local, CI or staging builds are not signed-release evidence. Review configured audit exceptions in Makefile and CI; no audit is a universal guarantee.
