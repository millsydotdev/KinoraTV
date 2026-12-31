#!/usr/bin/env node
/**
 * Kinora Release Asset, Checksum, Signature, and Updater Manifest Verifier
 *
 * Validates a release distribution directory (default: ./release-dist) before
 * GitHub Release publication:
 * - Verifies package.json, Cargo.toml, changelog.json, and release notes match
 * - Verifies latest.json schema, version, pub_date, notes (zero em-dashes), and all 4 platforms
 * - Verifies every referenced updater asset exists, is non-empty, and matches its exact download URL
 * - Verifies every .sig file exists, decodes as a valid Minisign signature, and matches latest.json
 * - Verifies every entry in SHA256SUMS.txt matches the actual SHA-256 of the file on disk
 * - Rejects colliding unprefixed Kinora.app.tar.gz artifacts
 *
 * Usage:
 *   node scripts/verify-release-assets.cjs [--dir <path>] [--repo <owner/repo>]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { checkBuildIdentity } = require('./release-build-identity.cjs');

const args = process.argv.slice(2);
let distDir = path.resolve(__dirname, '..', 'release-dist');
let repoSlug = 'millsydotdev/KinoraTV';
const requireArm64 = args.includes('--require-arm64');
const requireAndroid = args.includes('--require-android');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dir' && args[i + 1]) {
    distDir = path.resolve(args[i + 1]);
    i++;
  } else if (args[i] === '--repo' && args[i + 1]) {
    repoSlug = args[i + 1];
    i++;
  }
}

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const authVersion = pkg.version;
const tag = `v${authVersion}`;

const REQUIRED_PLATFORMS = [
  'linux-x86_64',
  'windows-x86_64',
  'darwin-aarch64',
  'darwin-x86_64',
];
const OPTIONAL_PLATFORMS = [
  'linux-aarch64',
  'windows-aarch64',
];

const errors = [];

function check(condition, msg) {
  if (!condition) errors.push(msg);
}

// A matching signature identifies the file, not the destination chosen by
// latest.json. Check the same desktop families as the release collector before
// accepting a correctly signed file under the wrong updater target.
function matchesDesktopTarget(platform, filename) {
  const [os, arch] = platform.split('-');
  const family = {
    linux: /\.AppImage(?:\.tar\.gz)?$/i,
    windows: /(?:\.exe|\.nsis\.zip)$/i,
    darwin: /\.app\.tar\.gz$/i,
  }[os];
  if (!family || !family.test(filename)) return false;
  const arm = /(?:aarch64|arm64)/i.test(filename);
  const intel = /(?:amd64|x86_64|x64)/i.test(filename);
  if (arm && intel) return false;
  // Legacy Linux/Windows x64 files may omit the architecture in the
  // generator. Darwin always names the architecture explicitly.
  return arch === 'aarch64' ? arm : !arm && (os !== 'darwin' || intel);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function isValidMinisignBase64(b64) {
  if (typeof b64 !== 'string' || b64.trim().length < 40) return false;
  try {
    const decoded = Buffer.from(b64.trim(), 'base64').toString('utf8');
    return decoded.includes('untrusted comment:') && decoded.includes('trusted comment:');
  } catch {
    return false;
  }
}

// 1. Check authoritative version alignment with Cargo.toml, changelog.json, and release notes
const cargoToml = fs.readFileSync(path.join(rootDir, 'src-tauri', 'Cargo.toml'), 'utf8');
const cargoMatch = cargoToml.match(/\[package\][\s\S]*?version\s*=\s*"([^"]+)"/);
check(cargoMatch && cargoMatch[1] === authVersion, `Cargo.toml version (${cargoMatch?.[1]}) does not match package.json (${authVersion}).`);

const changelogDb = JSON.parse(fs.readFileSync(path.join(rootDir, 'src', 'data', 'changelog.json'), 'utf8'));
const hasChangelogEntry = Array.isArray(changelogDb.releases) && changelogDb.releases.some((r) => r.version === authVersion);
check(hasChangelogEntry, `src/data/changelog.json has no entry for version ${authVersion}.`);
let reviewedNotes;
try {
  reviewedNotes = require('./updater-release-notes.cjs').renderUpdaterReleaseNotes(changelogDb, authVersion);
} catch {
  errors.push('Updater verification requires an exact reviewed non-development release.');
}

const releaseNotesPath = path.join(rootDir, 'docs', 'release', `release-notes-${tag}.md`);
check(fs.existsSync(releaseNotesPath), `Missing release notes file: ${releaseNotesPath}`);

// 2. Verify dist directory and required metadata files exist
check(fs.existsSync(distDir) && fs.statSync(distDir).isDirectory(), `Release directory does not exist: ${distDir}`);

if (errors.length === 0) {
  const files = fs.readdirSync(distDir);
  check(!files.includes('Kinora.app.tar.gz'), 'Unprefixed Kinora.app.tar.gz found in release-dist (causes x64/arm64 collision).');
  check(!files.includes('Kinora.app.tar.gz.sig'), 'Unprefixed Kinora.app.tar.gz.sig found in release-dist (causes x64/arm64 collision).');

  const manifestPath = path.join(distDir, 'latest.json');
  const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
  const sbomPath = path.join(distDir, 'kinora-sbom.json');

  check(fs.existsSync(manifestPath) && fs.statSync(manifestPath).size > 0, 'Missing or empty latest.json.');
  check(fs.existsSync(sumsPath) && fs.statSync(sumsPath).size > 0, 'Missing or empty SHA256SUMS.txt.');
  check(fs.existsSync(sbomPath) && fs.statSync(sbomPath).size > 0, 'Missing or empty kinora-sbom.json.');

  // 3. Validate latest.json manifest structure, URLs, assets, and Minisign signatures
  if (fs.existsSync(manifestPath)) {
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
      errors.push(`latest.json is not valid JSON: ${e.message}`);
    }

    if (manifest) {
      check(manifest.version === authVersion, `latest.json version (${manifest.version}) does not match package.json (${authVersion}).`);
      check(typeof manifest.pub_date === 'string' && !Number.isNaN(Date.parse(manifest.pub_date)), 'latest.json pub_date is missing or invalid ISO-8601.');
      if (process.env.GITHUB_ACTIONS === 'true') {
        checkBuildIdentity(manifest, process.env.GITHUB_SHA, check);
      }
      if (manifest.build_commit !== undefined) {
        check(typeof manifest.build_commit === 'string' && /^[0-9a-f]{7,40}$/i.test(manifest.build_commit), `latest.json build_commit (${manifest.build_commit}) is invalid.`);
      }
      if (manifest.build_timestamp !== undefined) {
        check(typeof manifest.build_timestamp === 'number' && Number.isInteger(manifest.build_timestamp) && manifest.build_timestamp > 0, `latest.json build_timestamp (${manifest.build_timestamp}) is invalid.`);
      }
      check(typeof manifest.notes === 'string' && manifest.notes.trim().length > 10, 'latest.json notes are missing or empty.');
      check(typeof manifest.notes === 'string' && !manifest.notes.includes('\u2014'), 'latest.json notes contain a prohibited em-dash character.');
      check(manifest.notes === reviewedNotes, 'latest.json notes do not match the reviewed structured changelog.');
      check(manifest.platforms && typeof manifest.platforms === 'object', 'latest.json platforms object is missing.');

      const expectedPrefix = `https://github.com/${repoSlug}/releases/download/${tag}/`;
      const platformsToVerify = [
        ...REQUIRED_PLATFORMS,
        ...(requireArm64
          ? OPTIONAL_PLATFORMS
          : OPTIONAL_PLATFORMS.filter((plat) => Boolean(manifest.platforms?.[plat]))),
      ];
      const verifiedTargets = new Set(platformsToVerify);
      for (const key of Object.keys(manifest.platforms ?? {})) {
        check(verifiedTargets.has(key), 'latest.json includes an unsupported platform.');
      }
      const targetAssets = new Set();
      for (const plat of platformsToVerify) {
        const entry = manifest.platforms?.[plat];
        check(Boolean(entry), `latest.json is missing required platform "${plat}".`);
        if (!entry) continue;

        if (typeof entry.url !== 'string' || !entry.url.startsWith(expectedPrefix)) {
          errors.push(`Platform "${plat}" URL (${entry.url}) does not start with ${expectedPrefix}.`);
          continue;
        }
        const filename = entry.url.slice(expectedPrefix.length);
        if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(filename)) {
          errors.push(`Platform "${plat}" URL points to an invalid filename "${filename}".`);
          continue;
        }

        check(matchesDesktopTarget(plat, filename), `Platform "${plat}" asset does not match the requested platform.`);
        check(!targetAssets.has(filename), 'A desktop updater asset was assigned to more than one platform.');
        targetAssets.add(filename);

        const assetPath = path.join(distDir, filename);
        check(fs.existsSync(assetPath) && fs.statSync(assetPath).size > 0, `Platform "${plat}" asset "${filename}" is missing or empty in ${distDir}.`);

        const sigPath = path.join(distDir, `${filename}.sig`);
        check(fs.existsSync(sigPath) && fs.statSync(sigPath).size > 0, `Platform "${plat}" signature file "${filename}.sig" is missing or empty.`);

        check(isValidMinisignBase64(entry.signature), `Platform "${plat}" signature in latest.json is not a valid Base64 Minisign payload.`);
        if (fs.existsSync(sigPath)) {
          const diskSig = fs.readFileSync(sigPath, 'utf8').trim();
          check(diskSig === String(entry.signature || '').trim(), `Platform "${plat}" signature in latest.json does not match ${filename}.sig on disk.`);
        }
      }

      if (manifest.release_url !== undefined) {
        const expectedReleaseUrl = `https://github.com/${repoSlug}/releases/tag/${tag}`;
        check(
          manifest.release_url === expectedReleaseUrl,
          `latest.json release_url (${manifest.release_url}) must equal ${expectedReleaseUrl}.`,
        );
      }

      if (requireAndroid) {
        const androidVerifier = require('./android-update-verifier.cjs');
        for (const app of ['tv','remote']) {
          try {
            const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
            if (!sdk) throw new Error('Android SDK required for final release verification');
            const tools = path.join(sdk,'build-tools','37.0.0');
            androidVerifier.verifyRelease(distDir,app,authVersion,path.join(tools,'aapt'),path.join(tools,'apksigner'),process.env.KINORA_BUNDLETOOL,manifest.android?.[app==='tv'?'kinora-tv':'kinora-remote']);
          } catch (error) { errors.push('Android signed release gate '+app+': '+error.message); }
        }
        check(
          Boolean(manifest.android && manifest.android['kinora-tv'] && manifest.android['kinora-remote']),
          'latest.json is missing required android entries ("kinora-tv" and "kinora-remote") under --require-android.',
        );
      }

      if (manifest.android !== undefined) {
        check(
          manifest.android && typeof manifest.android === 'object' && !Array.isArray(manifest.android),
          'latest.json android section must be an object when present.',
        );
        if (manifest.android && typeof manifest.android === 'object') {
          for (const [appKey, entry] of Object.entries(manifest.android)) {
            if (!entry || typeof entry !== 'object') {
              errors.push(`Android entry "${appKey}" in latest.json is invalid.`);
              continue;
            }
            if (typeof entry.url !== 'string' || !entry.url.startsWith(expectedPrefix)) {
              errors.push(`Android entry "${appKey}" URL (${entry.url}) does not start with ${expectedPrefix}.`);
              continue;
            }
            const filename = entry.url.slice(expectedPrefix.length);
            if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*\.apk$/i.test(filename)) {
              errors.push(`Android entry "${appKey}" URL points to an invalid APK filename "${filename}".`);
              continue;
            }
            const assetPath = path.join(distDir, filename);
            check(
              fs.existsSync(assetPath) && fs.statSync(assetPath).size > 0,
              `Android entry "${appKey}" asset "${filename}" is missing or empty in ${distDir}.`,
            );
            check(
              typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(entry.sha256),
              `Android entry "${appKey}" is missing a valid 64-char hex sha256.`,
            );
            if (fs.existsSync(assetPath) && typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(entry.sha256)) {
              const actualHash = sha256File(assetPath);
              check(
                actualHash === entry.sha256.toLowerCase(),
                `Android entry "${appKey}" SHA-256 mismatch for "${filename}": expected ${entry.sha256.toLowerCase()}, got ${actualHash}.`,
              );
            }
          }
        }
      }
    }
  }

  // 4. Validate SHA256SUMS.txt entries against actual files on disk
  if (fs.existsSync(sumsPath)) {
    const lines = fs
      .readFileSync(sumsPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const checksums = new Map();

    for (const line of lines) {
      const m = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
      if (!m) {
        errors.push(`Malformed SHA256SUMS.txt line: "${line}"`);
        continue;
      }
      const expectedHash = m[1].toLowerCase();
      const rawName = m[2].trim();
      const baseName = path.basename(rawName);
      if (baseName !== rawName || checksums.has(baseName)) {
        errors.push(`SHA256SUMS.txt contains an invalid or duplicate filename "${rawName}".`);
        continue;
      }
      checksums.set(baseName, expectedHash);
      const targetPath = path.join(distDir, baseName);
      if (!fs.existsSync(targetPath)) {
        errors.push(`SHA256SUMS.txt references missing file "${baseName}" (entry "${rawName}").`);
        continue;
      }
      const actualHash = sha256File(targetPath);
      if (actualHash !== expectedHash) {
        errors.push(`SHA-256 mismatch for "${baseName}": expected ${expectedHash}, got ${actualHash}.`);
      }
    }

    const expectedFiles = fs.readdirSync(distDir).filter((name) => !['SHA256SUMS.txt', 'latest.json'].includes(name));
    for (const name of expectedFiles) {
      if (!checksums.has(name)) errors.push(`SHA256SUMS.txt has no checksum for release asset "${name}".`);
    }
    for (const name of checksums.keys()) {
      if (!expectedFiles.includes(name)) errors.push(`SHA256SUMS.txt includes a non-release file "${name}".`);
    }
  }

  const testFixtureMode = process.env.VITEST === 'true' && process.env.KINORA_TEST_SKIP_CRYPTO_VERIFICATION === '1';
  if (fs.existsSync(manifestPath) && !testFixtureMode) {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
    if (manifest) {
      const built = spawnSync('cargo', [
        'build', '--locked', '--quiet', '--no-default-features',
        '--manifest-path', 'src-tauri/Cargo.toml', '--bin', 'verify-updater-signature',
      ], { cwd: rootDir, encoding: 'utf8' });
      if (built.status !== 0) {
        errors.push(`Could not build the cryptographic updater signature verifier: ${(built.stderr || '').trim()}`);
      } else {
        const verifier = path.join(rootDir, 'src-tauri', 'target', 'debug', 'verify-updater-signature');
        const cryptoPlatforms = [
          ...REQUIRED_PLATFORMS,
          ...OPTIONAL_PLATFORMS.filter((plat) => Boolean(manifest.platforms?.[plat])),
        ];
        for (const plat of cryptoPlatforms) {
          const entry = manifest.platforms?.[plat];
          if (!entry || typeof entry.url !== 'string') continue;
          const expectedPrefix = `https://github.com/${repoSlug}/releases/download/${tag}/`;
          if (!entry.url.startsWith(expectedPrefix)) continue;
          const filename = entry.url.slice(expectedPrefix.length);
          if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(filename)) continue;
          const result = spawnSync(verifier, [
            path.join(distDir, filename),
            path.join(distDir, `${filename}.sig`),
            authVersion,
          ], { encoding: 'utf8' });
          if (result.status !== 0) {
            errors.push(`Platform "${plat}" failed cryptographic signature or signed-version verification: ${(result.stderr || '').trim()}`);
          }
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`\x1b[31m[RELEASE VERIFY FAILED]\x1b[0m Found ${errors.length} issue(s):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`\x1b[32m[RELEASE VERIFY OK]\x1b[0m Verified ${tag} assets, Minisign signatures, SHA256SUMS.txt, SBOM, and latest.json in ${distDir}.`);
