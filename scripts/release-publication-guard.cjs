'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const MANIFEST_NAME = 'latest.json'
const SAFE_ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function fail(message) {
  throw new Error(message)
}

function listFlatFiles(directory, label) {
  const result = new Map()
  for (const name of fs.readdirSync(directory).sort()) {
    if (!SAFE_ASSET_NAME.test(name)) fail(`${label} contains an unsafe asset name: ${JSON.stringify(name)}`)
    const file = path.join(directory, name)
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink()) fail(`${label} must contain only regular files: ${name}`)
    result.set(name, file)
  }
  return result
}

function describeFile(file) {
  const stat = fs.statSync(file)
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  let size = 0
  try {
    while (true) {
      const count = fs.readSync(fd, buffer, 0, buffer.length, null)
      if (count === 0) break
      hash.update(buffer.subarray(0, count))
      size += count
    }
  } finally {
    fs.closeSync(fd)
  }
  if (size !== stat.size) fail(`File changed while hashing: ${path.basename(file)}`)
  return { size, sha256: hash.digest('hex') }
}

function classifyReleaseSnapshot({
  tag,
  targetCommit,
  prerelease,
  title,
  notes,
  release,
  expectedDirectory,
  downloadedDirectory,
}) {
  if (!tag || !targetCommit || typeof prerelease !== 'boolean') fail('tag, exact target commit, and prerelease state are required')

  const expectedFiles = listFlatFiles(expectedDirectory, 'Expected release directory')
  if (!expectedFiles.has(MANIFEST_NAME)) fail('Expected release directory is missing latest.json')
  const expected = new Map([...expectedFiles].map(([name, file]) => [name, { file, ...describeFile(file) }]))
  const publishAssets = [...expected.keys()].filter((name) => name !== MANIFEST_NAME)

  if (release === null) {
    return { action: 'create-draft', upload: publishAssets }
  }

  if (!release || typeof release !== 'object' || Array.isArray(release)) fail('Existing release response is invalid')
  if (release.tag_name !== tag) fail('Existing release tag does not match the requested tag')
  if (release.target_commitish !== targetCommit) fail('Existing release points at a different source commit')
  if (release.prerelease !== prerelease) fail('Existing release prerelease state differs from the requested release')
  if (release.name !== title || release.body !== notes) fail('Existing release title or notes differ; refusing in-place edits')
  if (typeof release.draft !== 'boolean') fail('Existing release draft state is missing')
  if (!Array.isArray(release.assets)) fail('Existing release asset inventory is missing')

  const existingNames = new Set()
  for (const asset of release.assets) {
    if (!asset || typeof asset.name !== 'string' || !SAFE_ASSET_NAME.test(asset.name)) fail('Existing release has an invalid asset name')
    if (existingNames.has(asset.name)) fail(`Existing release contains duplicate asset name: ${asset.name}`)
    existingNames.add(asset.name)
    const expectedAsset = expected.get(asset.name)
    if (!expectedAsset) fail(`Existing release contains an unexpected asset: ${asset.name}`)

    const remoteFile = path.join(downloadedDirectory, asset.name)
    if (!fs.existsSync(remoteFile)) fail(`Existing asset was not independently downloaded: ${asset.name}`)
    const remote = describeFile(remoteFile)
    if (!Number.isSafeInteger(asset.size) || asset.size !== expectedAsset.size || remote.size !== expectedAsset.size) {
      fail(`Existing asset size differs from the verified candidate: ${asset.name}`)
    }
    if (remote.sha256 !== expectedAsset.sha256) fail(`Existing asset bytes differ from the verified candidate: ${asset.name}`)
  }

  const downloadedFiles = listFlatFiles(downloadedDirectory, 'Downloaded release directory')
  if (downloadedFiles.size !== existingNames.size || [...downloadedFiles.keys()].some((name) => !existingNames.has(name))) {
    fail('Downloaded asset set does not exactly match the release API inventory')
  }

  const missing = [...expected.keys()].filter((name) => !existingNames.has(name))
  if (release.draft) {
    if (existingNames.has(MANIFEST_NAME)) fail('Draft already contains latest.json; refusing an out-of-order publication')
    return { action: 'resume-draft', upload: publishAssets.filter((name) => !existingNames.has(name)) }
  }

  const missingNonManifest = missing.filter((name) => name !== MANIFEST_NAME)
  if (missingNonManifest.length) {
    fail(`Published release is partial; missing immutable assets: ${missingNonManifest.join(', ')}`)
  }
  if (missing.includes(MANIFEST_NAME)) return { action: 'publish-manifest-only', upload: [MANIFEST_NAME] }
  if (existingNames.size !== expected.size) fail('Published release has an unexpected asset set')
  return { action: 'already-complete', upload: [] }
}

function assessRollbackByteMatch({ release, verificationReceipt, expectedDirectory, downloadedDirectory }) {
  const reject = (reason) => ({ byteMatch: false, reason })
  if (!release || release.draft || release.prerelease) return reject('Rollback target must be a published stable release')
  if (!verificationReceipt || verificationReceipt.status !== 'success' || !verificationReceipt.runId) {
    return reject('A retained successful verification receipt is required')
  }
  if (verificationReceipt.tag !== release.tag_name || verificationReceipt.targetCommit !== release.target_commitish) {
    return reject('Verification receipt does not match the immutable release tag and source commit')
  }
  if (!Array.isArray(verificationReceipt.assets)) return reject('Verification receipt asset hashes are missing')

  let plan
  try {
    plan = classifyReleaseSnapshot({
      tag: release.tag_name,
      targetCommit: release.target_commitish,
      prerelease: false,
      title: release.name,
      notes: release.body,
      release,
      expectedDirectory,
      downloadedDirectory,
    })
  } catch (error) {
    return reject(`Release bytes are not complete and exact: ${error.message}`)
  }
  if (plan.action !== 'already-complete') return reject('Rollback target is not a complete immutable release')

  const expectedFiles = listFlatFiles(expectedDirectory, 'Expected rollback release directory')
  const receiptAssets = new Map()
  for (const item of verificationReceipt.assets) {
    if (!item || typeof item.name !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) || receiptAssets.has(item.name)) {
      return reject('Verification receipt contains an invalid or duplicate asset hash')
    }
    receiptAssets.set(item.name, item.sha256)
  }
  if (receiptAssets.size !== expectedFiles.size) return reject('Verification receipt does not cover every release asset')
  for (const [name, file] of expectedFiles) {
    if (receiptAssets.get(name) !== describeFile(file).sha256) return reject(`Verification receipt hash differs for ${name}`)
  }
  return {
    byteMatch: true,
    action: 'independent-verification-and-owner-review-required',
    receiptAuthenticityVerified: false,
    tag: release.tag_name,
    targetCommit: release.target_commitish,
    verificationRun: verificationReceipt.runId,
  }
}

function parseArguments(argv) {
  const options = {}
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]
    if (!key.startsWith('--') || index + 1 >= argv.length) fail(`Invalid command line near ${key}`)
    options[key.slice(2)] = argv[++index]
  }
  return options
}

function main(argv) {
  const options = parseArguments(argv)
  for (const required of ['tag', 'target-commit', 'prerelease', 'title', 'notes-file', 'expected-dir', 'release-json', 'download-dir']) {
    if (!options[required]) fail(`Missing --${required}`)
  }
  if (!['true', 'false'].includes(options.prerelease)) fail('--prerelease must be true or false')
  const releaseResponse = JSON.parse(fs.readFileSync(options['release-json'], 'utf8'))
  const release = releaseResponse.notFound === true ? null : releaseResponse
  const result = classifyReleaseSnapshot({
    tag: options.tag,
    targetCommit: options['target-commit'],
    prerelease: options.prerelease === 'true',
    title: options.title,
    notes: fs.readFileSync(options['notes-file'], 'utf8'),
    release,
    expectedDirectory: options['expected-dir'],
    downloadedDirectory: options['download-dir'],
  })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

module.exports = { MANIFEST_NAME, assessRollbackByteMatch, classifyReleaseSnapshot }

if (require.main === module) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(`Release publication preflight failed closed: ${error.message}`)
    process.exitCode = 1
  }
}
