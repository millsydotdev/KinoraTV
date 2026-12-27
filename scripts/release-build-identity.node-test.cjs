const test = require('node:test')
const assert = require('node:assert/strict')
const { checkBuildIdentity } = require('./release-build-identity.cjs')
const sha = 'ad35fbe243e649e477c2b07328d61fe1697e73cf'
function failures(manifest, expected) {
  const errors = []
  checkBuildIdentity(manifest, expected, (ok, message) => { if (!ok) errors.push(message) })
  return errors
}
test('accepts the generated short SHA for the expected full source', () => {
  assert.deepEqual(failures({ build_commit: 'ad35fbe2' }, sha), [])
})
test('rejects missing, malformed and substituted build identity', () => {
  for (const commit of [undefined, null, '', 'ad35fbe', 'ad35fbe2junk', '12345678']) {
    assert.equal(failures({ build_commit: commit }, sha).length, 1)
  }
})
test('rejects missing or malformed expected source identity', () => {
  for (const expected of [undefined, '', 'ad35fbe2', 'z'.repeat(40)]) {
    assert.equal(failures({ build_commit: 'ad35fbe2' }, expected).length, 1)
  }
})

test('release verifier rejects substituted identity in CI without accepting incomplete assets', t => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const { spawnSync } = require('node:child_process')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-release-identity-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const files = ['scripts/verify-release-assets.cjs', 'scripts/release-build-identity.cjs',
    'scripts/updater-release-notes.cjs', 'package.json', 'src-tauri/Cargo.toml',
    ]
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.copyFileSync(path.join(__dirname, '..', file), path.join(root, file))
  }
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  fs.mkdirSync(path.join(root, 'docs/release'), { recursive: true })
  fs.writeFileSync(path.join(root, 'docs/release', 'release-notes-v' + version + '.md'), 'Fixture notes')
  const release = { version, channel: 'stable', title: 'Fixture',
    summary: 'Synthetic release for identity validation.', entries: [
      { title: 'Fixture entry', description: 'Synthetic release entry.' },
    ] }
  fs.mkdirSync(path.join(root, 'src/data'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src/data/changelog.json'), JSON.stringify({ schemaVersion: 1, releases: [release] }))
  const { renderUpdaterReleaseNotes } = require('./updater-release-notes.cjs')
  const dist = path.join(root, 'dist')
  fs.mkdirSync(dist)
  fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), 'invalid checksum fixture\n')
  fs.writeFileSync(path.join(dist, 'kinora-sbom.json'), '{}')
  const manifest = { version, pub_date: '2026-01-01T00:00:00Z',
    build_commit: '12345678', notes: renderUpdaterReleaseNotes({ schemaVersion: 1, releases: [release] }, version), platforms: {} }
  const run = () => {
    fs.writeFileSync(path.join(dist, 'latest.json'), JSON.stringify(manifest))
    // The incomplete fixture never authorizes assets or signatures.
    return spawnSync(process.execPath, [path.join(root, 'scripts/verify-release-assets.cjs'), '--dir', dist], {
      env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_SHA: sha,
        VITEST: 'true', KINORA_TEST_SKIP_CRYPTO_VERIFICATION: '1' },
      encoding: 'utf8', timeout: 10000,
    })
  }
  const wrong = run()
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /build_commit does not match/)
  manifest.build_commit = sha.slice(0, 8)
  const matching = run()
  assert.equal(matching.status, 1)
  assert.doesNotMatch(matching.stderr, /build_commit does not match/)
  assert.match(matching.stderr, /missing required platform/)
})
