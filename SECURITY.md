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
- Affected platforms (Windows, macOS, Linux).
- Potential impact and risk assessment.

### Response Timeline

- **Initial acknowledgement and triage:** The maintainer aims to respond promptly; response times depend on availability and are not guaranteed.
- **Remediation and Release:** Prioritized according to severity. We request that reporters maintain coordinated disclosure until an official patch is published.

---

## 3. Architectural Security Invariants

When evaluating potential vulnerabilities, keep Kinora's core security invariants in mind:

1. **Guarded Network Client (`src-tauri/src/fetch.rs`):**
   - All outbound HTTP requests pass through the guarded native fetch engine.
   - Kinora intentionally disables system proxies (`no_proxy()`) to prevent proxy-based SSRF bypasses.
   - Hostnames are resolved through a guarded DNS resolver; loopback, private, CGNAT, link-local, and multicast IP destinations are strictly blocked.
   - Every redirect hop is re-validated against security policy.
   - URL paths and query tokens are scrubbed from all error strings to prevent credential exposure.

2. **Stream URL and Credential Isolation:**
   - Upstream stream URLs and authentication tokens are kept strictly in native Rust memory.
   - The React frontend interacts solely with opaque handles through the custom protocol `kstream://localhost/<handle>`.
   - Upstream URLs and tokens are never rendered to DOM elements, never written to disk, and never output to logs.

3. **Local-First Profile Persistence:**
   - User data is stored in user-scoped paths (`0700` directories, `0600` files).
   - Saved sources and credentials are never transmitted to external servers or telemetry platforms.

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
   - Every staging and production release generates a standard CycloneDX 1.5 JSON SBOM (`node scripts/generate-sbom.cjs`).
   - The SBOM catalogues every frontend and native crate dependency with Package URL (PURL) identifiers.

3. **Secret Scanning:**
   - Repository commits and pull requests are scanned for leaked credentials, private keys, and API tokens using Gitleaks in CI.

4. **Cryptographic Release Integrity:**
   - Every binary package is accompanied by SHA-256 checksums (`SHA256SUMS.txt`).
   - Native packages and updater bundles are cryptographically signed using Minisign keys.
