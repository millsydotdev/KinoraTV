import { spawnSync } from 'node:child_process'
import process from 'node:process'

const modes = {
  dev: ['dev', false],
  build: ['build', false],
  'dev:staging': ['dev', true],
  'build:staging': ['build', true],
}
const [mode, ...extra] = process.argv.slice(2)
const selected = modes[mode]
if (!selected) {
  console.error('Use dev, build, dev:staging, or build:staging.')
  process.exit(2)
}

const [command, staging] = selected
const linuxSpeech = process.platform === 'linux' && process.arch === 'x64'
if (linuxSpeech) {
  const prepared = spawnSync('bash', ['scripts/prepare-linux-speech.sh'], { stdio: 'inherit' })
  if (prepared.error) throw prepared.error
  if (prepared.status !== 0) process.exit(prepared.status ?? 1)
}

const args = [command]
if (staging) args.push('--config', 'src-tauri/tauri.staging.conf.json')
if (linuxSpeech) args.push('--config', 'src-tauri/tauri.linux-speech.conf.json')
args.push(...extra)
const result = spawnSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...args], { stdio: 'inherit' })
if (result.error) throw result.error
process.exit(result.status ?? 1)
