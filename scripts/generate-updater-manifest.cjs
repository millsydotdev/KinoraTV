#!/usr/bin/env node
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const pkg = require('../package.json');

const authVersion = pkg.version;
if (!authVersion) {
  throw new Error('Authoritative version not found in package.json');
}

const tagArgIdx = process.argv.indexOf('--tag');
const requestedTag = tagArgIdx >= 0 && process.argv[tagArgIdx + 1] ? String(process.argv[tagArgIdx + 1]).trim() : '';
if (requestedTag && !/^[A-Za-z0-9._-]+$/.test(requestedTag)) {
  throw new Error(`Invalid --tag value "${requestedTag}".`);
}
const tag = requestedTag || `v${authVersion}`;
const distArgIdx = process.argv.indexOf('--dist-dir');
const requireArm64 = process.argv.includes('--require-arm64');
const requireAndroid = process.argv.includes('--require-android');
const distDir =
  distArgIdx >= 0 && process.argv[distArgIdx + 1]
    ? path.resolve(process.argv[distArgIdx + 1])
    : path.resolve(__dirname, '..', 'release-dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

const files = fs.readdirSync(distDir);
console.log(`Generating latest.json updater manifest for ${tag} from release-dist files:`, files);

function isValidMinisign(sig) {
  if (!sig || sig.length < 40) return false;
  try {
    const decoded = Buffer.from(sig, 'base64').toString('utf8');
    return decoded.includes('untrusted comment:') && decoded.includes('trusted comment:');
  } catch {
    return false;
  }
}

function findOptionalAssetAndSig(patterns) {
  for (const pattern of patterns) {
    const asset = files.find(f => pattern.test(f) && !f.endsWith('.sig'));
    if (asset) {
      const assetPath = path.join(distDir, asset);
      if (fs.statSync(assetPath).size === 0) {
        throw new Error(`Updater asset "${asset}" is empty (0 bytes).`);
      }
      const sigFile = files.find(f => f === `${asset}.sig`);
      if (sigFile) {
        const sig = fs.readFileSync(path.join(distDir, sigFile), 'utf8').trim();
        if (isValidMinisign(sig)) {
          return {
            url: `https://github.com/millsydotdev/KinoraTV/releases/download/${tag}/${asset}`,
            signature: sig
          };
        }
        throw new Error(`Signature file "${sigFile}" does not contain a valid Base64 Minisign signature.`);
      }
    }
  }
  return null;
}

function findAssetAndSig(patterns) {
  const found = findOptionalAssetAndSig(patterns);
  if (found) return found;
  throw new Error(`Missing asset or signature matching patterns: ${patterns.map(p => p.toString()).join(', ')}`);
}

const platforms = {};

// 1. linux-x86_64: amd64 / x86_64 AppImage or AppImage tar.gz
platforms['linux-x86_64'] = findAssetAndSig([
  /(?:amd64|x86_64).*\.AppImage\.tar\.gz$/i,
  /(?:amd64|x86_64).*\.AppImage$/i,
  /^(?!.*(?:aarch64|arm64)).*\.AppImage\.tar\.gz$/i,
  /^(?!.*(?:aarch64|arm64)).*\.AppImage$/i
]);

// 1b. linux-aarch64 (required when --require-arm64 is passed): aarch64 / arm64 AppImage
const linuxArm64 = findOptionalAssetAndSig([
  /(?:aarch64|arm64).*\.AppImage\.tar\.gz$/i,
  /(?:aarch64|arm64).*\.AppImage$/i
]);
if (linuxArm64) {
  platforms['linux-aarch64'] = linuxArm64;
} else if (requireArm64) {
  throw new Error('Missing required linux-aarch64 signed AppImage artifact (--require-arm64).');
}

// 2. windows-x86_64: x64 setup exe or nsis zip
platforms['windows-x86_64'] = findAssetAndSig([
  /x64.*\.nsis\.zip$/i,
  /x64.*setup\.exe$/i,
  /^(?!.*(?:arm64|aarch64)).*\.nsis\.zip$/i,
  /^(?!.*(?:arm64|aarch64)).*setup\.exe$/i,
  /^(?!.*(?:arm64|aarch64)).*\.exe$/i
]);

// 2b. windows-aarch64 (required when --require-arm64 is passed): arm64 / aarch64 setup exe or nsis zip
const windowsArm64 = findOptionalAssetAndSig([
  /(?:arm64|aarch64).*\.nsis\.zip$/i,
  /(?:arm64|aarch64).*setup\.exe$/i,
  /(?:arm64|aarch64).*\.exe$/i
]);
if (windowsArm64) {
  platforms['windows-aarch64'] = windowsArm64;
} else if (requireArm64) {
  throw new Error('Missing required windows-aarch64 signed installer artifact (--require-arm64).');
}

// 3. darwin-aarch64: aarch64 app tar.gz
platforms['darwin-aarch64'] = findAssetAndSig([
  /aarch64.*\.app\.tar\.gz$/i
]);

// 4. darwin-x86_64: x64 app tar.gz
platforms['darwin-x86_64'] = findAssetAndSig([
  /x64.*\.app\.tar\.gz$/i
]);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function findOptionalAndroidApk(patterns) {
  for (const pattern of patterns) {
    const asset = files.find((f) => pattern.test(f) && f.toLowerCase().endsWith('.apk'));
    if (!asset) continue;
    const assetPath = path.join(distDir, asset);
    if (fs.statSync(assetPath).size === 0) {
      throw new Error(`Android release artifact "${asset}" is empty (0 bytes).`);
    }
    return {
      url: `https://github.com/millsydotdev/KinoraTV/releases/download/${tag}/${asset}`,
      sha256: sha256File(assetPath),
    };
  }
  return null;
}

const android = {};
const androidTvApk = findOptionalAndroidApk([/^KinoraTV_.*_android-universal\.apk$/i]);
if (androidTvApk) {
  android['kinora-tv'] = androidTvApk;
} else if (requireAndroid) {
  throw new Error('Missing required KinoraTV Android APK artifact (--require-android).');
}
const androidRemoteApk = findOptionalAndroidApk([/^KinoraRemote_.*_android\.apk$/i]);
if (androidRemoteApk) {
  android['kinora-remote'] = androidRemoteApk;
} else if (requireAndroid) {
  throw new Error('Missing required Kinora Remote Android APK artifact (--require-android).');
}

function loadStructuredReleaseNotes(version) {
  try {
    const changelogPath = path.resolve(__dirname, '..', 'src', 'data', 'changelog.json');
    const db = JSON.parse(fs.readFileSync(changelogPath, 'utf8'));
    const rel = Array.isArray(db.releases) ? db.releases.find((r) => r.version === version) : null;
    if (!rel) return null;
    const userEntries = (rel.entries || []).filter((e) => e.audience !== 'developer');
    const bullets = userEntries.slice(0, 8).map((e) => `- ${e.title}: ${e.description}`);
    return `Kinora v${rel.version}: ${rel.title}\n\n${rel.summary}\n\n${bullets.join('\n')}`;
  } catch {
    return null;
  }
}

const defaultNotes = loadStructuredReleaseNotes(authVersion) || (
  `Kinora v${authVersion} Desktop Release\n\n` +
  '- Centralised version synchronization across React frontend, Rust backend, installers, and updater\n' +
  '- Multi-Platform matrix builds: Linux (DEB, RPM, AppImage), macOS (Apple Silicon ARM64, Intel x64 DMG), and Windows (NSIS, MSI)\n' +
  '- Zero em-dashes and strict privacy-first local architecture'
);

function readBuildProvenance() {
  const repoRoot = path.resolve(__dirname, '..');
  let commit = (process.env.GITHUB_SHA || '').trim().slice(0, 8);
  let timestamp = null;
  try {
    if (!commit) {
      commit = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    }
    const rawTs = execFileSync('git', ['show', '-s', '--format=%ct', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    const parsed = Number.parseInt(rawTs, 10);
    if (Number.isFinite(parsed) && parsed > 0) timestamp = parsed;
  } catch {
    // Fallback to environment or null outside git checkout
  }
  return { commit: commit || null, timestamp };
}

const provenance = readBuildProvenance();
const manifest = {
  version: authVersion,
  notes: process.env.RELEASE_NOTES || defaultNotes,
  pub_date: new Date().toISOString(),
  release_url: `https://github.com/millsydotdev/KinoraTV/releases/tag/${tag}`,
  ...(provenance.commit ? { build_commit: provenance.commit } : {}),
  ...(provenance.timestamp ? { build_timestamp: provenance.timestamp } : {}),
  platforms,
  ...(Object.keys(android).length > 0 ? { android } : {}),
};

const manifestPath = path.join(distDir, 'latest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Successfully generated latest.json:\n', JSON.stringify(manifest, null, 2));
