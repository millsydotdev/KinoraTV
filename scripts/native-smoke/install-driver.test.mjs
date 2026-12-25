import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./install-driver.sh', import.meta.url))
function fixture(t, mode = 'exact') {
  const root = mkdtempSync(join(tmpdir(), 'kinora-driver-install-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, 'bin'), cached = join(root, 'cache', 'bin'), run = join(root, 'run')
  for (const dir of [bin, cached, run]) mkdirSync(dir, { recursive: true })
  const oldDriver = join(cached, 'tauri-driver')
  writeFileSync(oldDriver, 'pre-existing cached driver\n', { mode: 0o755 })
  const cargo = join(bin, 'cargo')
  writeFileSync(cargo, `#!/bin/bash\nset -euo pipefail\n[[ "$1" = install && "$2" = --root ]]\nroot="$3"\n[[ "$root" = "$RUNNER_TEMP"/kinora-tauri-driver.* && "$root" != "$CARGO_HOME" ]]\nshift 3\nif [[ "$1" = --list ]]; then\n  [[ "$#" = 1 ]]\n  if [[ "$MODE" = wrong ]]; then echo 'tauri-driver v2.3.0:'; else echo 'tauri-driver v2.2.0:'; fi\nelse\n  [[ "$*" = '--locked --version 2.2.0 tauri-driver' ]]\n  [[ "$MODE" != fail ]] || exit 101\n  [[ "$MODE" != missing ]] || exit 0\n  mkdir "$root/bin"\n  printf 'pinned driver\\n' > "$root/bin/tauri-driver"\n  chmod +x "$root/bin/tauri-driver"\nfi\n`)
  chmodSync(cargo, 0o755)
  const pathFile = join(root, 'github_path'), envFile = join(root, 'github_env')
  const env = {...process.env, PATH: `${bin}:${cached}:${process.env.PATH}`, CARGO_HOME: join(root, 'cache'), RUNNER_TEMP: run, GITHUB_PATH: pathFile, GITHUB_ENV: envFile, MODE: mode}
  return {run, oldDriver, pathFile, envFile, launch: () => spawnSync('bash', [script], { env, encoding: 'utf8' })}
}
test('ignores the cached binary and publishes an exact isolated driver for every attempt', t => {
  const f = fixture(t)
  for (let i = 0; i < 2; i++) assert.equal(f.launch().status, 0)
  const paths = readFileSync(f.pathFile, 'utf8').trim().split('\n')
  const envs = readFileSync(f.envFile, 'utf8').trim().split('\n')
  assert.equal(paths.length, 2)
  assert.notEqual(paths[0], paths[1])
  paths.forEach((path, i) => {
    assert.ok(path.startsWith(f.run+'/kinora-tauri-driver.'))
    assert.equal(envs[i], `KINORA_NATIVE_DRIVER_BIN=${path}/tauri-driver`)
    assert.equal(readFileSync(join(path,'tauri-driver'),'utf8'), 'pinned driver\n')
  })
  assert.equal(readFileSync(f.oldDriver,'utf8'), 'pre-existing cached driver\n')
})
for (const mode of ['wrong','fail','missing']) test(`refuses ${mode} installation without advertising a driver`, t => {
  const f = fixture(t,mode)
  assert.notEqual(f.launch().status,0)
  assert.equal(existsSync(f.pathFile),false)
  assert.equal(existsSync(f.envFile),false)
})
