import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const helper = new URL('./private-audio-config.sh', import.meta.url).pathname

async function makeScenario(t) {
  const root = mkdtempSync(join(tmpdir(), 'kinora-audio-config-test-'))
  chmodSync(root, 0o700)
  const audioDir = join(root, 'audio-251')
  mkdirSync(audioDir, { mode: 0o700 })
  chmodSync(audioDir, 0o700)
  // Match the production short socket root even under a long qualified TMPDIR.
  const socketDir = mkdtempSync('/tmp/kinora-pulse-')
  chmodSync(socketDir, 0o700)
  const socketPath = join(socketDir, 'native')
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  const serverAddress = `unix:${socketPath}`
  const cookie = join(audioDir, 'cookie')
  const client = join(audioDir, 'client.conf')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    rmSync(root, { recursive: true, force: true })
    rmSync(socketDir, { recursive: true, force: true })
  })
  return { audioDir, socketDir, socketPath, serverAddress, cookie, client }
}

function validate(scenario) {
  return spawnSync('bash', [helper, 'validate', scenario.audioDir, scenario.serverAddress, scenario.cookie, scenario.client], { encoding: 'utf8' })
}

test('producer output passes the same consumer validator at exact private modes', async (t) => {
  const scenario = await makeScenario(t)
  execFileSync('bash', [helper, 'write', scenario.audioDir, scenario.socketPath], { stdio: 'pipe' })
  for (const file of [scenario.cookie, scenario.client]) {
    const stat = lstatSync(file)
    assert.equal(stat.isFile(), true)
    assert.equal(stat.uid, process.getuid())
    assert.equal(stat.mode & 0o777, 0o600)
  }
  assert.equal(readFileSync(scenario.cookie).byteLength, 256)
  assert.equal(readFileSync(scenario.client, 'utf8'), `autospawn = no\ndefault-server = ${scenario.serverAddress}\ncookie-file = ${scenario.cookie}\n`)
  assert.equal(validate(scenario).status, 0)
})

test('consumer still rejects mode 0646 even when the owned socket is live', async (t) => {
  const scenario = await makeScenario(t)
  execFileSync('bash', [helper, 'write', scenario.audioDir, scenario.socketPath], { stdio: 'pipe' })
  chmodSync(scenario.client, 0o646)
  assert.notEqual(validate(scenario).status, 0)
})

test('producer refuses a non-private audio directory before creating credentials', async (t) => {
  const scenario = await makeScenario(t)
  chmodSync(scenario.audioDir, 0o755)
  const result = spawnSync('bash', [helper, 'write', scenario.audioDir, scenario.socketPath], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.equal(lstatSync(scenario.audioDir).mode & 0o777, 0o755)
})

test('producer refuses pre-existing cookie symlinks without following or replacing their target', async (t) => {
  const scenario = await makeScenario(t)
  const sentinel = join(scenario.audioDir, 'sentinel')
  writeFileSync(sentinel, 'unchanged', { mode: 0o600 })
  symlinkSync(sentinel, scenario.cookie)
  const result = spawnSync('bash', [helper, 'write', scenario.audioDir, scenario.socketPath], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.equal(readFileSync(sentinel, 'utf8'), 'unchanged')
})
