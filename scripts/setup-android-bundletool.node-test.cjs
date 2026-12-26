// Actual provisioning shell with an authored local curl stub. No network,
// credentials, downloaded JAR substitution, or mocked SHA verification.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { spawnSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, readFileSync, existsSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve, delimiter } = require('node:path')

const script = resolve(__dirname, 'setup-android-bundletool.sh')
const token = 'fixture_metadata_token_not_a_real_credential'
const name = 'bundletool-all-1.18.3.jar'
const digest = 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'
const api = 'https://api.github.com/repos/google/bundletool/releases/tags/1.18.3'
const asset = 'https://github.com/google/bundletool/releases/download/1.18.3/' + name
const curlStub = `#!/usr/bin/env node
const assert = require('node:assert/strict')
const fs = require('node:fs')
const a = process.argv.slice(2), val = x => a[a.indexOf(x) + 1]
const token = ${JSON.stringify(token)}
const scenario = process.env.FIXTURE_SCENARIO
assert.equal(a[0], '-q')
assert.equal(val('--proto'), '=https')
assert.equal(val('--retry'), '2')
assert.ok(a.includes('--retry-connrefused'))
assert.ok(a.includes('--retry-max-time'))
assert.equal(process.env.KINORA_BUNDLETOOL_METADATA_TOKEN, undefined)
assert.ok(a.every(x => !x.includes(token) && !x.includes('Authorization:')))
assert.equal(val('--write-out'), '%{http_code}')
const u = val('--url')
const metadata = u === ${JSON.stringify(api)}
assert.ok(metadata || u === ${JSON.stringify(asset)})
const hdr = a.includes('@-')
if (metadata) {
  assert.ok(!a.includes('--location'))
  assert.equal(hdr, process.env.FIXTURE_AUTH === 'yes')
  if (hdr) assert.equal(fs.readFileSync(0, 'utf8'), 'Authorization: Bearer ' + token + '\\n')
} else {
  assert.ok(!hdr && !a.includes('--header') && a.includes('--location'))
  assert.equal(val('--proto-redir'), '=https')
}
fs.appendFileSync(process.env.FIXTURE_LOG, JSON.stringify({ stage: metadata ? 'metadata' : 'asset', authenticated: hdr }) + '\\n')
if (metadata) {
  if (scenario === 'metadata403') { process.stderr.write('curl: (22) The requested URL returned error: 403\\n'); process.exit(22) }
  const record = { name: ${JSON.stringify(name)}, browser_download_url: ${JSON.stringify(asset)}, digest: 'sha256:' + ${JSON.stringify(digest)} }
  if (scenario === 'wrongDigest') record.digest = 'sha256:' + '0'.repeat(64)
  if (scenario === 'wrongUrl') record.browser_download_url += '.other'
  fs.writeFileSync(val('--output'), JSON.stringify({ tag_name: scenario === 'wrongTag' ? 'other' : '1.18.3', assets: scenario === 'duplicate' ? [record, record] : [record] }))
  process.stdout.write(scenario === 'metadata302' ? '302' : '200')
} else {
  if (scenario === 'asset403') { process.stderr.write('curl: (22) The requested URL returned error: 403\\n'); process.exit(22) }
  // Never manufacture a digest match for the real pinned binary.
  fs.writeFileSync(val('--output'), 'not the pinned bundletool jar')
  process.stdout.write('200')
}
`

function fixture(scenario, { mode = '--authenticated-metadata', withToken = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kinora-bundletool-test-'))
  try {
    const bin = join(root, 'bin')
    const envFile = join(root, 'github-env')
    const log = join(root, 'calls.jsonl')
    mkdirSync(bin)
    writeFileSync(join(bin, 'curl'), curlStub, { mode: 0o700 })
    const env = {
      PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter),
      HOME: root, RUNNER_TEMP: root, GITHUB_ENV: envFile,
      FIXTURE_SCENARIO: scenario, FIXTURE_AUTH: mode === '--authenticated-metadata' ? 'yes' : 'no',
      FIXTURE_LOG: log, ...(withToken ? { KINORA_BUNDLETOOL_METADATA_TOKEN: token } : {}),
    }
    const result = spawnSync('bash', [script, mode], { env, encoding: 'utf8', timeout: 15_000, maxBuffer: 128 * 1024 })
    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0)
    const output = result.stdout + result.stderr
    assert.ok(!output.includes(token))
    assert.equal(existsSync(envFile), false)
    assert.equal(existsSync(join(root, name)), false)
    assert.ok(!readdirSync(root).some(x => x.startsWith('.kinora-bundletool.')), 'Private download staging must be cleaned')
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []
    return { output, calls }
  } finally { rmSync(root, { recursive: true, force: true }) }
}

test('authenticated metadata is bounded and only metadata receives the credential; wrong JAR cannot publish', () => {
  const { output, calls } = fixture('wrongJar')
  assert.deepEqual(calls, [{ stage: 'metadata', authenticated: true }, { stage: 'asset', authenticated: false }])
  assert.match(output, /Bundletool downloaded asset digest mismatch/)
})
test('explicit anonymous release mode never uses even an accidentally supplied credential', () => {
  const { output, calls } = fixture('wrongJar', { mode: '--anonymous' })
  assert.deepEqual(calls, [{ stage: 'metadata', authenticated: false }, { stage: 'asset', authenticated: false }])
  assert.match(output, /Bundletool downloaded asset digest mismatch/)
})
test('missing authenticated credential fails before the first network command', () => {
  const { output, calls } = fixture('wrongJar', { withToken: false })
  assert.deepEqual(calls, [])
  assert.match(output, /metadata credential missing or malformed/)
})
test('metadata 403, redirect, wrong digest, duplicate asset, URL and tag mismatches refuse before asset request', () => {
  for (const scenario of ['metadata403', 'metadata302', 'wrongDigest', 'duplicate', 'wrongUrl', 'wrongTag']) {
    const { output, calls } = fixture(scenario)
    assert.deepEqual(calls, [{ stage: 'metadata', authenticated: true }], scenario)
    assert.match(output, /Bundletool release metadata (?:request failed|did not return HTTP 200|did not match the pinned asset)/, scenario)
  }
})
test('asset 403 has a distinct diagnostic and never publishes', () => {
  const { output, calls } = fixture('asset403')
  assert.deepEqual(calls, [{ stage: 'metadata', authenticated: true }, { stage: 'asset', authenticated: false }])
  assert.match(output, /Bundletool public asset download failed/)
})
