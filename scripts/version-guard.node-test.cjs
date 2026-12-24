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
