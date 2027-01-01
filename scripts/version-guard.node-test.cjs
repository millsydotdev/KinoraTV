const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'src-tauri'));
  for (const script of ['validate-version.cjs', 'sync-version.cjs']) {
    fs.copyFileSync(path.join(__dirname, script), path.join(root, 'scripts', script));
  }
  const write = (file, value) => fs.writeFileSync(path.join(root, file), value);
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  write('package.json', JSON.stringify({ name: 'kinora', version: '0.7.0' }));
  write('package-lock.json', JSON.stringify({
    name: 'kinora', version: '0.7.0', lockfileVersion: 3,
    packages: { '': { name: 'kinora', version: '0.7.0' }, 'node_modules/other': { version: '0.7.0' } },
  }));
  write('src-tauri/Cargo.toml', '[package]\nname = "kinora"\nversion = "0.7.0"\n');
  write('src-tauri/Cargo.lock', 'version = 4\n\n[[package]]\nname = "kinora"\nversion = "0.7.0"\n\n[[package]]\nname = "other"\nversion = "0.7.0"\n');
  write('src-tauri/tauri.conf.json', JSON.stringify({ version: '../package.json' }));
  const env = { ...process.env };
  delete env.GITHUB_REF;
  delete env.GITHUB_REF_NAME;
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { env, encoding: 'utf8' });
  return { root, write, read, run, validate: () => run('validate-version.cjs') };
}

test('version guard accepts matching root and Rust locks', (t) => {
  const f = fixture(t);
  const result = f.validate();
  assert.equal(result.status, 0, result.stderr);
});

test('version guard rejects stale or absent npm root lock version', (t) => {
  const f = fixture(t);
  const lock = JSON.parse(f.read('package-lock.json'));
  for (const version of ['0.6.2', undefined]) {
    lock.packages[''].version = version;
    f.write('package-lock.json', JSON.stringify(lock));
    const result = f.validate();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /root package version mismatch/);
  }
});

test('version guard rejects stale or ambiguous Rust root package', (t) => {
  const f = fixture(t);
  const original = f.read('src-tauri/Cargo.lock');
  for (const bad of [
    original.replace('name = "kinora"\nversion = "0.7.0"', 'name = "kinora"\nversion = "0.6.2"'),
    original + '\n[[package]]\nname = "kinora"\nversion = "0.6.2"\n',
  ]) {
    f.write('src-tauri/Cargo.lock', bad);
    const result = f.validate();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Cargo.lock.*(?:mismatch|exactly one)/);
  }
});

test('version sync updates only the named root lock entries and verifies the result', (t) => {
  const f = fixture(t);
  const result = f.run('sync-version.cjs', '0.8.0');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.validate().status, 0);
  const lock = JSON.parse(f.read('package-lock.json'));
  assert.equal(lock.version, '0.8.0');
  assert.equal(lock.packages[''].version, '0.8.0');
  assert.equal(lock.packages['node_modules/other'].version, '0.7.0');
  assert.match(f.read('src-tauri/Cargo.lock'), /name = "kinora"\nversion = "0.8.0"/);
  assert.match(f.read('src-tauri/Cargo.lock'), /name = "other"\nversion = "0.7.0"/);
});

test('staging development and build select their own frontend mode and isolated native identifier', () => {
  const root = path.join(__dirname, '..');
  const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
  const pkg = read('package.json');
  const production = read('src-tauri/tauri.conf.json');
  const staging = read('src-tauri/tauri.staging.conf.json');
  assert.equal(production.identifier, 'io.github.millsydotdev.kinora');
  assert.equal(staging.identifier, production.identifier + '.staging');
  assert.equal(production.productName, 'Kinora');
  assert.equal(staging.productName, 'Kinora Staging');
  // The desktop launchers must not target the same installed executable.
  const cargo = fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8');
  assert.match(cargo, /^default-run = "kinora"$/m);
  assert.match(cargo, /\[\[bin\]\]\s*name = "kinora"\s*path = "src\/main.rs"/m);
  assert.equal(production.mainBinaryName ?? 'kinora', 'kinora');
  assert.equal(staging.mainBinaryName, 'kinora-staging');
  assert.notEqual(staging.mainBinaryName, production.mainBinaryName ?? 'kinora');
  assert.equal(production.app.windows[0].title, 'Kinora');
  assert.equal(staging.app.windows[0].title, 'Kinora [Staging]');
  assert.equal(pkg.scripts.dev, 'vite');
  assert.equal(production.build.beforeDevCommand, 'npm run dev');
  assert.equal(staging.build.beforeDevCommand, 'npm run dev -- --mode staging');
  assert.equal(production.build.beforeBuildCommand, 'npm run build');
  assert.equal(staging.build.beforeBuildCommand, 'npm run build:staging');
  assert.match(pkg.scripts['build:staging'], /vite build --mode staging$/);
  assert.deepEqual(production.plugins.updater.endpoints, ['https://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json']);
  assert.deepEqual(staging.plugins.updater.endpoints, []);
  assert.equal(staging.plugins.updater.requireSignedVersion, true);
  assert.equal(production.bundle.createUpdaterArtifacts, true);
  assert.equal(staging.bundle.createUpdaterArtifacts, true);
  assert.deepEqual(staging.plugins.updater.endpoints, []);
});

test('staging browser title matches the native main window in dev and build without relabelling production', async () => {
  const { loadConfigFromFile } = await import('vite');
  const root = path.resolve(__dirname, '..');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const html = read('index.html');
  for (const [command, mode] of [['serve', 'development'], ['build', 'production'], ['serve', 'staging'], ['build', 'staging']]) {
    // Load the real Vite configuration and exercise its title hook in memory.
    // No server, app build, launcher or native updater is involved.
    const loaded = await loadConfigFromFile({ command, mode }, path.join(root, 'vite.config.ts'), root, 'error', undefined, 'runner');
    assert.equal(loaded.config.define.__APP_ENV__, JSON.stringify(mode));
    const plugin = loaded.config.plugins.flat().find(item => item?.name === 'kinora-staging-title');
    const result = plugin ? plugin.transformIndexHtml(html) : html;
    const config = JSON.parse(read(mode === 'staging' ? 'src-tauri/tauri.staging.conf.json' : 'src-tauri/tauri.conf.json'));
    const expected = config.app.windows.find(window => window.label === 'main').title;
    assert.equal(expected, mode === 'staging' ? 'Kinora [Staging]' : 'Kinora');
    assert.deepEqual([...result.matchAll(/<title>([^<]*)<\/title>/g)].map(match => match[1]), [expected], command + ' ' + mode);
    if (mode !== 'staging') assert.equal(result, html);
  }
});
