const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

test('SBOM metadata and bytes are reproducible for the same source', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-sbom-repeatability-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const sourceSha = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8'
  })
  assert.equal(sourceSha.status, 0, sourceSha.stderr)

  const generate = (name, extraEnv = {}) => {
    const output = path.join(root, name)
    const run = spawnSync(process.execPath, [path.join(__dirname, 'generate-sbom.cjs'), output], {
      cwd: path.join(__dirname, '..'), env: {
        ...process.env, GITHUB_SHA: sourceSha.stdout.trim(),
        GITHUB_TOKEN: 'sbom-test-secret-canary',
        TAURI_SIGNING_PRIVATE_KEY: 'sbom-test-signing-canary',
        KINORA_PROVIDER_TOKEN: 'sbom-test-provider-canary',
        ...extraEnv,
      },
      encoding: 'utf8', timeout: 10000
    })
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(fs.readFileSync(output, 'utf8'))
  }
  const first = generate('first.json', { SOURCE_DATE_EPOCH: '1767225600' })
  const second = generate('second.json', { SOURCE_DATE_EPOCH: '1767225600' })

  assert.deepEqual(first, second)
  assert.match(first.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(first.metadata.timestamp, '2026-01-01T00:00:00.000Z')
  assert.equal(first.metadata.properties.find(row => row.name === 'kinora:git-commit').value, sourceSha.stdout.trim())
  const uppercaseSha = generate('uppercase-sha.json', {
    GITHUB_SHA: sourceSha.stdout.trim().toUpperCase(), SOURCE_DATE_EPOCH: '1767225600'
  })
  assert.equal(
    uppercaseSha.metadata.properties.find(row => row.name === 'kinora:git-commit').value,
    sourceSha.stdout.trim().toLowerCase()
  )
  assert.ok(first.components.length > 0)
  const serialized = JSON.stringify(first)
  assert.equal(serialized.includes(path.resolve(__dirname, '..')), false)
  for (const canary of ['sbom-test-secret-canary', 'sbom-test-signing-canary', 'sbom-test-provider-canary']) {
    assert.equal(serialized.includes(canary), false)
  }

  for (const [index, malformedSha] of [
    'abcdef1', 'a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40),
    ` ${'a'.repeat(40)}`, `${'a'.repeat(40)} `, ''
  ].entries()) {
    const malformed = generate(`malformed-sha-${index}.json`, {
      GITHUB_SHA: malformedSha, SOURCE_DATE_EPOCH: '1767225600'
    })
    assert.equal(
      malformed.metadata.properties.find(row => row.name === 'kinora:git-commit').value,
      sourceSha.stdout.trim(),
      `malformed GITHUB_SHA must fall back to exact repository HEAD: ${malformedSha}`
    )
  }

  const later = generate('later.json', { SOURCE_DATE_EPOCH: '1767312000' })
  assert.notEqual(later.serialNumber, first.serialNumber)
  assert.notEqual(later.metadata.timestamp, first.metadata.timestamp)

  for (const [name, epoch] of [['empty.json', ''], ['invalid.json', 'not-an-epoch'], ['range.json', '999999999999999']]) {
    const before = Date.now()
    const normal = generate(name, { SOURCE_DATE_EPOCH: epoch })
    const after = Date.now()
    const timestamp = Date.parse(normal.metadata.timestamp)
    assert.ok(timestamp >= before - 5000 && timestamp <= after + 5000,
      `${name}: timestamp ${timestamp}, observed range ${before}–${after}`)
  }
})
