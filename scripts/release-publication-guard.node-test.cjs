'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { assessRollbackByteMatch, classifyReleaseSnapshot } = require('./release-publication-guard.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-release-immutability-'))
  const expected = path.join(root, 'expected')
  const downloaded = path.join(root, 'downloaded')
  fs.mkdirSync(expected)
  fs.mkdirSync(downloaded)
  const files = {
    'Kinora.AppImage': Buffer.from('signed-linux-bundle'),
    'Kinora.AppImage.sig': Buffer.from('valid-minisign-test-fixture'),
    'SHA256SUMS.txt': Buffer.from('sha256 fixture rows'),
    'kinora-sbom.json': Buffer.from('{"fixture":true}\n'),
    'latest.json': Buffer.from('{"version":"0.7.0","build_commit":"0123456789abcdef"}\n'),
  }
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(expected, name), bytes)
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { root, expected, downloaded, files }
}

function releaseFor(f, overrides = {}) {
  const allAssets = Object.entries(f.files).map(([name, bytes]) => ({ name, size: bytes.length }))
  const assets = overrides.assets ?? allAssets.filter((asset) => asset.name !== 'latest.json')
  return {
    tag_name: 'v0.7.0',
    target_commitish: '0123456789abcdef0123456789abcdef01234567',
    prerelease: false,
    draft: false,
    name: 'Kinora v0.7.0',
    body: 'Reviewed release notes\n',
    assets,
    ...overrides,
  }
}

function addDownloaded(f, names) {
  for (const name of names) fs.writeFileSync(path.join(f.downloaded, name), f.files[name])
}

function classify(f, release, overrides = {}) {
  return classifyReleaseSnapshot({
    tag: 'v0.7.0',
    targetCommit: '0123456789abcdef0123456789abcdef01234567',
    prerelease: false,
    title: 'Kinora v0.7.0',
    notes: 'Reviewed release notes\n',
    release,
    expectedDirectory: f.expected,
    downloadedDirectory: f.downloaded,
    ...overrides,
  })
}

test('new release plans a draft with only pre-manifest assets', (t) => {
  const f = fixture(t)
  assert.deepEqual(classify(f, null), {
    action: 'create-draft',
    upload: ['Kinora.AppImage', 'Kinora.AppImage.sig', 'SHA256SUMS.txt', 'kinora-sbom.json'],
  })
})

test('exact repeated published release is a no-op after byte readback', (t) => {
  const f = fixture(t)
  addDownloaded(f, Object.keys(f.files))
  const plan = classify(f, releaseFor(f, { assets: Object.keys(f.files).map((name) => ({ name, size: f.files[name].length })) }))
  assert.deepEqual(plan, { action: 'already-complete', upload: [] })
})

test('partial exact draft resumes additively without an updater manifest', (t) => {
  const f = fixture(t)
  addDownloaded(f, ['Kinora.AppImage', 'SHA256SUMS.txt'])
  const release = releaseFor(f, {
    draft: true,
    assets: ['Kinora.AppImage', 'SHA256SUMS.txt'].map((name) => ({ name, size: f.files[name].length })),
  })
  assert.deepEqual(classify(f, release), {
    action: 'resume-draft',
    upload: ['Kinora.AppImage.sig', 'kinora-sbom.json'],
  })
})

test('published release with every non-manifest byte exact can add only latest.json', (t) => {
  const f = fixture(t)
  const names = Object.keys(f.files).filter((name) => name !== 'latest.json')
  addDownloaded(f, names)
  const release = releaseFor(f, { assets: names.map((name) => ({ name, size: f.files[name].length })) })
  assert.deepEqual(classify(f, release), { action: 'publish-manifest-only', upload: ['latest.json'] })
})

test('mismatched existing asset bytes fail closed', (t) => {
  const f = fixture(t)
  addDownloaded(f, ['Kinora.AppImage'])
  const altered = Buffer.from(f.files['Kinora.AppImage'])
  altered[0] ^= 0xff
  fs.writeFileSync(path.join(f.downloaded, 'Kinora.AppImage'), altered)
  const release = releaseFor(f, { assets: [{ name: 'Kinora.AppImage', size: f.files['Kinora.AppImage'].length }] })
  assert.throws(() => classify(f, release), /bytes differ/)
})

test('unexpected, duplicate, or missing downloaded assets fail closed', (t) => {
  const f = fixture(t)
  const unexpected = releaseFor(f, { assets: [{ name: 'rogue.bin', size: 1 }] })
  assert.throws(() => classify(f, unexpected), /unexpected asset/)

  addDownloaded(f, ['Kinora.AppImage'])
  const duplicate = releaseFor(f, { assets: [{ name: 'Kinora.AppImage', size: f.files['Kinora.AppImage'].length }, { name: 'Kinora.AppImage', size: f.files['Kinora.AppImage'].length }] })
  assert.throws(() => classify(f, duplicate), /duplicate asset/)

  const f2 = fixture(t)
  const missing = releaseFor(f2, { assets: [{ name: 'Kinora.AppImage', size: f2.files['Kinora.AppImage'].length }] })
  assert.throws(() => classify(f2, missing), /not independently downloaded/)
})

test('source, channel, title, and reviewed notes collisions fail closed', (t) => {
  const f = fixture(t)
  for (const overrides of [
    { target_commitish: 'fedcba9876543210fedcba9876543210fedcba98' },
    { prerelease: true },
    { name: 'Unreviewed release title' },
    { body: 'Changed release notes' },
  ]) {
    assert.throws(() => classify(f, releaseFor(f, overrides)))
  }
})

test('published release missing any non-manifest asset cannot be repaired in place', (t) => {
  const f = fixture(t)
  addDownloaded(f, ['Kinora.AppImage', 'latest.json'])
  const release = releaseFor(f, {
    assets: [
      { name: 'Kinora.AppImage', size: f.files['Kinora.AppImage'].length },
      { name: 'latest.json', size: f.files['latest.json'].length },
    ],
  })
  assert.throws(() => classify(f, release), /Published release is partial/)
})

test('draft with updater manifest and post-image API mismatch fail closed', (t) => {
  const f = fixture(t)
  addDownloaded(f, ['latest.json'])
  const draft = releaseFor(f, { draft: true, assets: [{ name: 'latest.json', size: f.files['latest.json'].length }] })
  assert.throws(() => classify(f, draft), /out-of-order/)

  const f2 = fixture(t)
  addDownloaded(f2, ['Kinora.AppImage'])
  const inconsistent = releaseFor(f2, { assets: [{ name: 'Kinora.AppImage', size: f.files['Kinora.AppImage'].length + 1 }] })
  assert.throws(() => classify(f2, inconsistent), /size differs/)
})

test('expected and downloaded directories reject symlinks and unsafe names', (t) => {
  const f = fixture(t)
  fs.symlinkSync(path.join(f.expected, 'Kinora.AppImage'), path.join(f.expected, 'nested-link'))
  assert.throws(() => classify(f, null), /regular files/)

  const f1 = fixture(t)
  fs.writeFileSync(path.join(f1.expected, 'unsafe name'), 'no')
  assert.throws(() => classify(f1, null), /unsafe asset name/)

  const f2 = fixture(t)
  fs.symlinkSync(path.join(f2.expected, 'Kinora.AppImage'), path.join(f2.downloaded, 'Kinora.AppImage'))
  const release = releaseFor(f2, { assets: [{ name: 'Kinora.AppImage', size: f2.files['Kinora.AppImage'].length }] })
  assert.throws(() => classify(f2, release), /regular files/)
})

test('rollback byte preflight requires a complete stable release and matching receipt fields', (t) => {
  const f = fixture(t)
  addDownloaded(f, Object.keys(f.files))
  const release = releaseFor(f, {
    tag_name: 'v0.6.1',
    target_commitish: 'fedcba9876543210fedcba9876543210fedcba98',
    name: 'Kinora v0.6.1',
    body: 'Previously reviewed release\n',
    assets: Object.keys(f.files).map((name) => ({ name, size: f.files[name].length })),
  })
  const verificationReceipt = {
    status: 'success',
    runId: '46569980602',
    tag: release.tag_name,
    targetCommit: release.target_commitish,
    assets: Object.entries(f.files).map(([name, bytes]) => ({
      name,
      sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex'),
    })),
  }
  const args = { release, verificationReceipt, expectedDirectory: f.expected, downloadedDirectory: f.downloaded }
  assert.deepEqual(assessRollbackByteMatch(args), {
    byteMatch: true,
    action: 'independent-verification-and-owner-review-required',
    receiptAuthenticityVerified: false,
    tag: 'v0.6.1',
    targetCommit: 'fedcba9876543210fedcba9876543210fedcba98',
    verificationRun: '46569980602',
  })
  assert.equal(assessRollbackByteMatch({ ...args, verificationReceipt: { ...verificationReceipt, tag: 'v0.6.0' } }).byteMatch, false)
  assert.equal(assessRollbackByteMatch({ ...args, release: { ...release, draft: true } }).byteMatch, false)
  assert.equal(assessRollbackByteMatch({ ...args, verificationReceipt: null }).byteMatch, false)
})

test('release workflow never replaces assets and verifies the manifest after publishing it last', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8')
  const stageA = workflow.indexOf('Stage A - Preflight immutable release')
  const stageB0 = workflow.indexOf('Stage B0 - Verify and publish complete signed release assets')
  const reachability = workflow.indexOf('Stage B - Verify HTTP 200 reachability')
  const stageC = workflow.indexOf('Stage C - Publish latest.json updater manifest last')
  const latestUpload = workflow.indexOf('gh release upload "$TAG" release-dist/latest.json')
  assert.ok(stageA >= 0 && stageA < stageB0 && stageB0 < reachability && reachability < stageC)
  assert.ok(latestUpload > reachability && latestUpload < workflow.indexOf('Stage D - Dispatch AUR and Flathub'))
  assert.doesNotMatch(workflow, /--clobber|gh release delete-asset|gh release edit/)
  assert.match(workflow, /EXTRA_ARGS=\(--draft --verify-tag\)/)
  assert.match(workflow, /release-publication-guard\.cjs/)
  assert.match(workflow, /cmp --silent release-dist\/latest\.json/)
})

test('release readiness requires successful exact-SHA main CI with unconditional Docker validation', () => {
  const release = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8')
  const ci = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8')
  const readiness = release.slice(release.indexOf('wait_for_workflow()'), release.indexOf('      - name: Setup Rust toolchain'))
  assert.ok(readiness.includes('head_sha=${GITHUB_SHA}'))
  assert.ok(readiness.includes('.head_branch == "main" and .event == "push"'))
  assert.ok(readiness.includes('status" = "completed"'))
  assert.ok(readiness.includes('conclusion" = "success"'))
  assert.ok(readiness.includes('wait_for_workflow ci.yml'))
  assert.ok(readiness.includes('wait_for_workflow security.yml'))
  assert.ok(!readiness.includes('wait_for_workflow docker.yml'))

  const triggers = ci.slice(ci.indexOf('\non:'), ci.indexOf('\npermissions:'))
  assert.ok(triggers.includes("branches: [main, staging, 'v*', 'release/**']"))
  assert.ok(!triggers.includes('paths:'))
  const dockerStart = ci.indexOf('  docker-validation:')
  const packageStart = ci.indexOf('  package:', dockerStart)
  const dockerJob = ci.slice(dockerStart, packageStart)
  assert.ok(dockerJob.includes('name: Docker Environment & Security Validation'))
  assert.ok(!dockerJob.slice(0, dockerJob.indexOf('    steps:')).includes('\n    if:'))
  assert.ok(ci.slice(packageStart, packageStart + 240).includes('needs: [quality-gate, docker-validation]'))

  assert.ok(release.includes("tags:\n      - 'v*'"))
  assert.ok(release.includes('GITHUB_REF" == "refs/heads/main"'))
  assert.ok(release.includes('INPUT_PUBLISH_RELEASE" == "true"'))
  assert.ok(release.includes('INPUT_DRY_RUN" != "true"'))
  assert.ok(release.includes('git merge-base --is-ancestor "$GITHUB_SHA" origin/main'))
})
