#!/usr/bin/env node
/**
 * Kinora CycloneDX / SPDX Software Bill of Materials (SBOM) Generator (v0.6.0)
 *
 * Scans package.json and Cargo.lock to generate a verified, standard SBOM
 * document in CycloneDX JSON format for software supply chain transparency.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const cargoLockPath = path.join(repoRoot, 'src-tauri', 'Cargo.lock');

function readBuildCommit() {
  const envSha = process.env.GITHUB_SHA || '';
  if (/^[0-9a-f]{40}$/i.test(envSha)) return envSha.toLowerCase();
  try {
    const gitSha = execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
    return /^[0-9a-f]{40}$/i.test(gitSha) ? gitSha.toLowerCase() : 'unknown';
  } catch {
    return 'unknown';
  }
}

function readBuildTimestamp() {
  const sourceDateEpoch = (process.env.SOURCE_DATE_EPOCH || '').trim();
  if (/^\d+$/.test(sourceDateEpoch)) {
    const date = new Date(Number(sourceDateEpoch) * 1000);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return new Date().toISOString();
}

function stableSerialNumber(value) {
  const namespace = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');
  const digest = require('crypto').createHash('sha1').update(namespace).update(value).digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString('hex');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const buildCommit = readBuildCommit();
const buildTimestamp = readBuildTimestamp();

const components = [];

// 1. Root Application Component
const rootComponent = {
  type: 'application',
  name: pkg.name || 'kinora',
  version: pkg.version || '0.6.0',
  description: 'Kinora desktop entertainment platform (React + Tauri 2)',
  licenses: [{ license: { id: pkg.license || 'MIT' } }],
  purl: `pkg:npm/${pkg.name}@${pkg.version}`
};

// 2. Parse Frontend Dependencies
if (pkg.dependencies) {
  for (const [dep, ver] of Object.entries(pkg.dependencies)) {
    const cleanVer = ver.replace(/[\^~>=<]/g, '');
    components.push({
      type: 'library',
      name: dep,
      version: cleanVer,
      scope: 'required',
      purl: `pkg:npm/${dep}@${cleanVer}`
    });
  }
}

// 3. Parse Rust Cargo Dependencies from Cargo.lock
if (fs.existsSync(cargoLockPath)) {
  const cargoLockContent = fs.readFileSync(cargoLockPath, 'utf8');
  const packageBlocks = cargoLockContent.split('[[package]]').slice(1);

  for (const block of packageBlocks) {
    const nameMatch = block.match(/name\s*=\s*"([^"]+)"/);
    const verMatch = block.match(/version\s*=\s*"([^"]+)"/);
    const sourceMatch = block.match(/source\s*=\s*"([^"]+)"/);

    if (nameMatch && verMatch) {
      const name = nameMatch[1];
      const version = verMatch[1];
      const source = sourceMatch ? sourceMatch[1] : 'local';

      // Avoid duplicating the root package
      if (name === 'kinora' || name === 'kinora-lib') continue;

      components.push({
        type: 'library',
        name,
        version,
        scope: 'required',
        description: `Rust crate (${source})`,
        purl: `pkg:cargo/${name}@${version}`
      });
    }
  }
}

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: '',
  version: 1,
  metadata: {
    timestamp: buildTimestamp,
    tools: [
      {
        vendor: 'millsydotdev',
        name: 'kinora-sbom-generator',
        version: '0.6.0'
      }
    ],
    component: rootComponent,
    properties: [
      {
        name: 'kinora:git-commit',
        value: buildCommit
      }
    ]
  },
  components
};
sbom.serialNumber = stableSerialNumber(JSON.stringify({ ...sbom, serialNumber: undefined }));

const outputArg = process.argv[2];
const outputPath = outputArg ? path.resolve(outputArg) : path.join(repoRoot, 'dist', 'bom.json');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(sbom, null, 2), 'utf8');

console.log(`[SBOM] Successfully generated CycloneDX SBOM with ${components.length} components for ${buildCommit}: ${outputPath}`);
