'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const json = relative => JSON.parse(read(relative));
const workflow = read('.github/workflows/staging.yml');
const between = (source, start, end) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Missing section start: ${start}`);
  const to = end === '' ? source.length : source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Missing section end: ${end}`);
  return source.slice(from, to);
};

test('staging has distinct source identity and Tauri staging mode selection', () => {
  const production = json('src-tauri/tauri.conf.json');
  const staging = json('src-tauri/tauri.staging.conf.json');
  assert.notEqual(staging.identifier, production.identifier);
  assert.equal(staging.identifier, 'io.github.millsydotdev.kinora.staging');
  assert.notEqual(staging.productName, production.productName);
  assert.notEqual(staging.app.windows[0].title, production.app.windows[0].title);
  assert.equal(staging.mainBinaryName, 'kinora-staging');

  const nativeInfo = read('src-tauri/src/lib.rs');
  const about = read('src/screens/settings/SettingsSystemSections.tsx');
  const appInfo = between(nativeInfo, 'fn app_info(app: tauri::AppHandle) -> AppInfo {', '\n    }');
  const buildRow = between(about, 'function BuildRow(', '\n}\n');
  assert.match(appInfo, /app\.path\(\)\.app_data_dir\(\)/);
  assert.match(appInfo, /info\.data_dir = Some\(data_dir\.to_string_lossy\(\)\.to_string\(\)\)/);
  assert.match(appInfo, /info\.commit_hash = option_env!\("GIT_COMMIT_HASH"\)/);
  assert.match(buildRow, /info\.commitHash/);
  assert.match(buildRow, /info\.dataDir/);
  assert.match(buildRow, /v\{info\.version\}/);

  const packageJson = json('package.json');
  assert.match(packageJson.scripts['tauri:build:staging'], /tauri-command\.mjs build:staging/);
  assert.match(read('scripts/tauri-command.mjs'), /'build:staging': \['build', true\]/);
  assert.match(read('scripts/tauri-command.mjs'), /src-tauri\/tauri\.staging\.conf\.json/);
  assert.match(read('vite.config.ts'), /__APP_ENV__: JSON\.stringify\(mode\)/);
});

test('staging remains a manual, dry-run-first, non-publishing workflow by default', () => {
  assert.match(workflow, /branches:\n\s+- staging/);
  assert.match(workflow, /tags:\n\s+- 'staging-\*'\n\s+- 'v\*-staging\*'/);
  assert.match(workflow, /workflow_dispatch:\n\s+inputs:\n\s+dry_run:[\s\S]*?required: true\n\s+type: boolean\n\s+default: true/);

  const globalPermissions = between(workflow, 'permissions:', '\nconcurrency:');
  const publish = between(workflow, '  publish-staging:', '');
  assert.match(globalPermissions, /permissions:\n\s+contents: read/);
  assert.match(publish, /needs: verify-staging/);
  assert.match(publish, /if: github\.event_name == 'workflow_dispatch' && inputs\.dry_run == false && needs\.verify-staging\.result == 'success'/);
  const globalConcurrency = between(workflow, 'concurrency:', '\njobs:');
  assert.match(globalConcurrency, /concurrency:\n\s+group: kinora-staging-deploy\n\s+cancel-in-progress: false/);
  assert.match(publish, /permissions:\n\s+contents: write/);
  assert.equal((workflow.match(/contents: write/g) ?? []).length, 1,
    'only the gated publish job may receive repository write permission');
});

test('the build matrix is four named targets and each upload is run-scoped', () => {
  const build = between(workflow, '  build-staging:', '\n  verify-staging:');
  assert.match(build, /needs: quality-gate/);
  const expected = [
    "platform: 'linux-x64'\n            os: 'ubuntu-24.04'\n            target: 'x86_64-unknown-linux-gnu'",
    "platform: 'windows-x64'\n            os: 'windows-latest'\n            target: 'x86_64-pc-windows-msvc'",
    "platform: 'macos-arm64'\n            os: 'macos-15'\n            target: 'aarch64-apple-darwin'",
    "platform: 'macos-x64'\n            os: 'macos-15-intel'\n            target: 'x86_64-apple-darwin'",
  ];
  assert.equal((build.match(/platform: '/g) ?? []).length, 4);
  for (const row of expected) assert.ok(build.includes(row), `Missing exact platform tuple: ${row}`);
  const unsignedBuild = between(build, '      - name: Build Unsigned Tauri Staging Package', '\n      - name: Build Signed Tauri Staging Package');
  const signedBuild = between(build, '      - name: Build Signed Tauri Staging Package', '\n      - name: Verify and collect platform artifacts');
  assert.match(unsignedBuild, /if: github\.event_name != 'workflow_dispatch' \|\| inputs\.dry_run != false/);
  assert.match(unsignedBuild, /npm run tauri:build:staging -- --target \$\{\{ matrix\.target \}\} --no-sign/);
  assert.doesNotMatch(unsignedBuild, /TAURI_SIGNING_PRIVATE_KEY/);
  assert.match(signedBuild, /if: github\.event_name == 'workflow_dispatch' && inputs\.dry_run == false/);
  assert.match(signedBuild, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/);
  assert.match(signedBuild, /TAURI_SIGNING_KEY_PASSWORD: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD \|\| secrets\.TAURI_SIGNING_KEY_PASSWORD \}\}/);
  assert.match(signedBuild, /TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD \|\| secrets\.TAURI_SIGNING_KEY_PASSWORD \}\}/);
  assert.match(signedBuild, /npm run tauri:build:staging -- --target \$\{\{ matrix\.target \}\}/);
  assert.doesNotMatch(signedBuild, /--no-sign/);
  const keyReferences = workflow.match(/TAURI_SIGNING_PRIVATE_KEY/g) ?? [];
  assert.equal(keyReferences.length, (signedBuild.match(/TAURI_SIGNING_PRIVATE_KEY/g) ?? []).length,
    'signing secret references must stay inside the signed manual build step');
  assert.match(build, /name: kinora-staging-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}-\$\{\{ matrix\.platform \}\}/);
  assert.match(build, /path: staging-platform\/\n\s+if-no-files-found: error/);
});

test('the verification job consumes all run-scoped platforms and hashes consolidated outputs', () => {
  const verify = between(workflow, '  verify-staging:', '\n  publish-staging:');
  assert.match(verify, /needs: build-staging/);
  assert.match(verify, /pattern: kinora-staging-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}-\*/);
  assert.match(verify, /node scripts\/staging-artifacts\.cjs consolidate staging-artifacts staging-dist \"\$STAGING_SIGNING_MODE\"/);
  assert.match(verify, /node scripts\/staging-artifacts\.cjs hashes staging-dist/);
  assert.match(read('scripts/staging-artifacts.cjs'), /function consolidate\(/);
  assert.match(read('scripts/staging-artifacts.cjs'), /function finalHashes\(/);
});

test('staging updater stays disabled and the published packages contain no update feed', () => {
  const staging = json('src-tauri/tauri.staging.conf.json');
  const endpoints = staging.plugins?.updater?.endpoints;
  assert.deepEqual(endpoints, [], 'staging updater runtime endpoint remains disabled');
  assert.equal(staging.plugins.updater.requireSignedVersion, true);

  const publish = between(workflow, '  publish-staging:', '');
  assert.match(publish, /node scripts\/staging-artifacts\.cjs consolidate staging-artifacts staging-dist signed/);
  assert.match(publish, /node scripts\/staging-artifacts\.cjs hashes staging-dist/);
  assert.doesNotMatch(publish, /generate-updater-manifest|verify-latest|latest\.json/,
    'disabled staging updater must not publish a signed latest.json feed');
  assert.match(publish, /files: \|\n\s+staging-dist\/\*/);
  assert.ok(publish.includes('staging-latest'), 'staging release must remain separately named');

  const updaterSource = read('src-tauri/src/updater.rs');
  const laneCheck = between(
    updaterSource,
    'pub async fn check_for_updates_in_lane(',
    '\n#[cfg(test)]\n#[allow(clippy::too_many_arguments)]\npub async fn check_for_updates_with_policy(',
  );
  assert.match(laneCheck, /if !lane\.updates_enabled\(\)/,
    'remote update checks must enforce the disabled staging lane before resolving its endpoint');

  const stagingGuide = read('STAGING.md');
  assert.match(stagingGuide, /\*\*Updater Endpoint\*\*[^\n]*Disabled/);
  assert.match(stagingGuide, /does not generate or publish an updater `latest\.json` feed/);
});
