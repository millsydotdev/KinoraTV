#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { platform } from 'node:os'

const checks = []
const add = (name, ok, detail, required = true) => checks.push({ name, ok, detail, required })
const major = (version) => Number(version.match(/v?(\d+)/)?.[1] ?? 0)

add('Node.js', major(process.version) >= 22, `${process.version} (requires 22+)`)
const npm = spawnSync('npm', ['--version'], { encoding: 'utf8', shell: platform() === 'win32' })
add('npm', npm.status === 0 && major(npm.stdout.trim()) >= 10, npm.status === 0 ? `${npm.stdout.trim()} (requires 10+)` : 'not found')
const dependenciesReady = existsSync('node_modules/vite/package.json') && existsSync('node_modules/typescript/package.json')
add('Dependencies', dependenciesReady, dependenciesReady ? 'Vite and TypeScript installed' : 'run npm ci')
add('Tauri CLI', existsSync('node_modules/@tauri-apps/cli/package.json'), existsSync('node_modules/@tauri-apps/cli/package.json') ? 'installed' : 'not installed (needed for native desktop commands)', false)

for (const command of ['rustc', 'cargo']) {
  const result = spawnSync(command, ['--version'], { encoding: 'utf8' })
  add(command, result.status === 0, result.status === 0 ? result.stdout.trim() : 'not found (needed for native app and Rust checks)', false)
}

for (const [name, command, args] of [
  ['rustfmt', 'rustfmt', ['--version']],
  ['Clippy', 'cargo', ['clippy', '--version']],
  ['Docker Compose', 'docker', ['compose', 'version']],
]) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  add(name, result.status === 0, result.status === 0 ? result.stdout.trim().split('\n')[0] : 'not found (optional; needed for Rust linting or Docker fixtures)', false)
}

if (platform() === 'linux') {
  const pkg = spawnSync('pkg-config', ['--modversion', 'webkit2gtk-4.1'], { encoding: 'utf8' })
  add('Linux WebKitGTK', pkg.status === 0, pkg.status === 0 ? `webkit2gtk ${pkg.stdout.trim()}` : 'webkit2gtk-4.1 development files not found (needed for native builds)', false)
}

let failed = false
for (const check of checks) {
  const state = check.ok ? 'PASS' : check.required ? 'FAIL' : 'INFO'
  console.log(`${state.padEnd(4)} ${check.name}: ${check.detail}`)
  if (check.required && !check.ok) failed = true
}
console.log(failed ? '\nInstall the missing required tools, then run npm run doctor again.' : '\nRequired web development prerequisites are ready.')
process.exitCode = failed ? 1 : 0
