'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const maximumCode = 2100000000n;
const identities = Object.freeze({
  tv: Object.freeze({ packageName: 'io.github.millsydotdev.kinora', radix: 1000n }),
  remote: Object.freeze({ packageName: 'io.github.millsydotdev.kinora.remote', radix: 100n }),
});

function androidVersion(version, app) {
  const identity = Object.hasOwn(identities, app) ? identities[app] : undefined;
  if (!identity) throw new Error('Unknown Android application.');
  if (typeof version !== 'string' || version.length > 64) throw new Error('Invalid authoritative version.');
  // Only exactly canonical stable SemVer is admissible to this derived-code policy.
  // A prerelease needs its own reviewed, monotone, explicitly reserved code ledger.
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match || match[0] !== version) {
    throw new Error('Android packaging requires canonical stable SemVer; prerelease/build metadata require a reviewed version-code policy.');
  }
  const [major, minor, patch] = match.slice(1).map(BigInt);
  const radix = identity.radix;
  if (minor >= radix || patch >= radix) throw new Error('Android version component exceeds collision-free range.');
  const code = major * radix * radix + minor * radix + patch;
  if (code < 1n || code > maximumCode) throw new Error('Android versionCode outside 1..2100000000.');
  return Object.freeze({ packageName: identity.packageName, versionName: version, versionCode: Number(code) });
}

function verifyBadging(text, expected) {
  if (typeof text !== 'string') throw new Error('Invalid aapt output.');
  const packageLines = text.split(/\r?\n/).filter(line => line.startsWith('package: '));
  if (packageLines.length !== 1) throw new Error('Expected exactly one aapt package record.');
  const line = packageLines[0];
  const readField = (field) => {
    const matches = [...line.matchAll(new RegExp('(?:^| )' + field + "='([^']*)'", 'g'))];
    if (matches.length !== 1) throw new Error('Missing or duplicate APK metadata field: ' + field);
    return matches[0][1];
  };
  const actual = {
    packageName: readField('name'),
    versionName: readField('versionName'),
    versionCode: readField('versionCode'),
  };
  if (actual.packageName !== expected.packageName ||
      actual.versionName !== expected.versionName ||
      actual.versionCode !== String(expected.versionCode)) {
    throw new Error('APK metadata mismatch: ' + JSON.stringify({ expected, actual }));
  }
  return expected;
}

function verifyApks(aapt, apks, expected) {
  if (!aapt || !apks.length) throw new Error('Expected aapt and at least one APK.');
  for (const filename of apks) {
    const stat = fs.lstatSync(filename);
    if (!filename.endsWith('.apk') || !stat.isFile() || stat.size === 0) {
      throw new Error('Invalid APK path: ' + filename);
    }
    const result = execFileSync(aapt, ['dump', 'badging', filename], {
      encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 30_000,
    });
    verifyBadging(result, expected);
    console.log('Verified APK metadata:', filename, expected.packageName, expected.versionName, expected.versionCode);
  }
}

if (require.main === module) {
  try {
    const [command, app, ...args] = process.argv.slice(2);
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const expected = androidVersion(version, app);
    if (command === 'metadata' && args.length === 0) {
      console.log(JSON.stringify(expected));
    } else if (command === 'verify-apks') {
      verifyApks(args[0], args.slice(1), expected);
    } else {
      throw new Error('Usage: android-version.cjs metadata {tv|remote} OR verify-apks {tv|remote} <aapt> <apk> [...]');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
module.exports = { androidVersion, verifyBadging, verifyApks };
