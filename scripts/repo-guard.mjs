#!/usr/bin/env node
/**
 * Kinora Unified Repository Guard (Pre-Commit, Pre-Push & CI)
 *
 * Enforces Kinora's security boundaries, architecture invariants, typography rules,
 * secret hygiene, and untracked-file protection before code reaches a branch.
 *
 * Usage:
 *   node scripts/repo-guard.mjs --staged [--check-untracked]
 *   node scripts/repo-guard.mjs --all [--check-untracked]
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const args = new Set(process.argv.slice(2))
const mode = args.has('--staged') ? 'staged' : 'all'
const checkUntracked = args.has('--check-untracked') || mode === 'staged'

const failures = []
const warnings = []

function fail(category, message, location) {
  failures.push({ category, message, location })
}

function warn(category, message, location) {
  warnings.push({ category, message, location })
}

function git(gitArgs) {
  return execFileSync('git', gitArgs, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
}

function getStagedFiles() {
  const out = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function getTrackedFiles() {
  const out = git(['ls-files'])
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function getFileContent(relPath) {
  if (mode === 'staged') {
    try {
      return execFileSync('git', ['show', `:${relPath}`], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
      })
    } catch {
      // Fallback to workspace file if needed
    }
  }
  const abs = path.join(REPO_ROOT, relPath)
  if (!existsSync(abs)) return null
  return readFileSync(abs, 'utf8')
}

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css', '.html',
  '.rs', '.toml', '.md', '.yml', '.yaml', '.sh', '.py', '.txt', '.svg',
])

function isTextFile(relPath) {
  const base = path.basename(relPath)
  if (base === 'Dockerfile' || base === 'Makefile' || base === 'LICENSE') return true
  if (relPath.startsWith('.githooks/')) return true
  return TEXT_EXTENSIONS.has(path.extname(relPath).toLowerCase())
}

// ---------------------------------------------------------------------------
// 1. Untracked files guard (prevents v0.6.0-style missed files in releases)
// ---------------------------------------------------------------------------
const MONITORED_PREFIXES = [
  'src/',
  'src-tauri/src/',
  'src-tauri/capabilities/',
  'scripts/',
  'docs/',
  '.github/',
  '.githooks/',
  '.agents/',
]

function runUntrackedCheck() {
  if (!checkUntracked || process.env.KINORA_ALLOW_UNTRACKED === '1') return
  const out = git(['ls-files', '--others', '--exclude-standard'])
  const untracked = out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((f) => MONITORED_PREFIXES.some((prefix) => f.startsWith(prefix)))

  for (const file of untracked) {
    fail(
      'UNTRACKED',
      'Untracked file inside a tracked source/config directory. Stage it with `git add`, move temporary artefacts to `.local/`, or set KINORA_ALLOW_UNTRACKED=1 for deliberate WIP.',
      file,
    )
  }
}

// ---------------------------------------------------------------------------
// 2. Forbidden files & secret patterns scan
// ---------------------------------------------------------------------------
const FORBIDDEN_FILE_PATTERNS = [
  { re: /(^|\/)\.env($|\.(?!example$).*)/, label: 'Environment file with secrets' },
  { re: /\.(key|pem|p12|pfx|keystore|jks|pass)$/i, label: 'Private key or password file' },
  { re: /(^|\/)kinora\.key(\.pub|\.pass)?$/i, label: 'Tauri signing key artefact' },
]

const SECRET_PATTERNS = [
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, label: 'Private key block' },
  { re: /\bghp_[A-Za-z0-9]{36}\b/, label: 'GitHub classic personal access token' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/, label: 'GitHub fine-grained access token' },
  { re: /\bglpat-[A-Za-z0-9_-]{20,}\b/, label: 'GitLab personal access token' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, label: 'Google API key' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS access key ID' },
  { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/, label: 'Slack token' },
]

function runSecretsAndFileCheck(files) {
  for (const file of files) {
    for (const rule of FORBIDDEN_FILE_PATTERNS) {
      if (rule.re.test(file)) {
        fail('SECRET-FILE', `Forbidden file staged/tracked: ${rule.label}`, file)
      }
    }

    if (!isTextFile(file)) continue
    if (file === 'package-lock.json' || file === 'src-tauri/Cargo.lock') continue
    if (file === 'scripts/repo-guard.mjs') continue

    const content = getFileContent(file)
    if (!content) continue
    const lines = content.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.re.test(line)) {
          fail('SECRET', `Potential secret detected (${pattern.label})`, `${file}:${i + 1}`)
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Zero em-dash enforcement (AGENTS.md & CONTRIBUTING.md typography rule)
// ---------------------------------------------------------------------------
const EM_DASH = '\u2014'
const EM_DASH_SKIP_FILES = new Set([
  'package-lock.json',
  'src-tauri/Cargo.lock',
  'THIRD-PARTY-NOTICES.txt',
  'docs/RELEASE-READINESS.md',
  'CHANGELOG.md',
  'LICENSE',
])

function shouldCheckEmDash(relPath) {
  if (EM_DASH_SKIP_FILES.has(relPath)) return false
  if (relPath.startsWith('docs/about/') || relPath.startsWith('docs/legal/')) return false
  if (relPath.startsWith('skills/')) return false
  if (relPath.startsWith('public/')) return false
  return isTextFile(relPath)
}

function runEmDashCheck(files) {
  for (const file of files) {
    if (!shouldCheckEmDash(file)) continue
    const content = getFileContent(file)
    if (!content || !content.includes(EM_DASH)) continue

    // In --all mode, report warnings for legacy files outside core code/agents so CI stays
    // actionable while strictly failing on any staged commit introducing an em-dash.
    const lines = content.split('\n')
    const hitLines = []
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].includes(EM_DASH)) {
        hitLines.push(i + 1)
      }
    }
    if (hitLines.length > 0) {
      const loc = `${file}:${hitLines.slice(0, 5).join(',')}${hitLines.length > 5 ? '...' : ''}`
      if (mode === 'staged' || file.startsWith('.agents/') || file.startsWith('.githooks/') || file === 'AGENTS.md') {
        fail('TYPOGRAPHY', 'Em-dash character found (forbidden by AGENTS.md; use hyphen, colon, or parentheses).', loc)
      } else {
        warn('TYPOGRAPHY', `Legacy em-dash character found (${hitLines.length} line(s)); clean up when editing this file.`, loc)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Strict CSP check (src-tauri/tauri*.conf.json)
// ---------------------------------------------------------------------------
function runCspCheck() {
  const configs = [
    { relPath: 'src-tauri/tauri.conf.json', required: true },
    { relPath: 'src-tauri/tauri.staging.conf.json', required: false },
  ]
  for (const { relPath, required } of configs) {
    const abs = path.join(REPO_ROOT, relPath)
    if (!existsSync(abs)) continue
    let parsed
    try {
      parsed = JSON.parse(readFileSync(abs, 'utf8'))
    } catch (err) {
      fail('CSP', `Failed to parse JSON: ${err.message}`, relPath)
      continue
    }
    const csp = parsed?.app?.security?.csp
    if (!csp || typeof csp !== 'object') {
      if (required) {
        fail('CSP', 'Missing app.security.csp object.', relPath)
      }
      continue
    }
    const entries = Object.entries(csp)
    for (const [directive, rawVal] of entries) {
      const val = String(rawVal)
      if (/unsafe-inline|unsafe-eval/i.test(val)) {
        fail('CSP', `Forbidden '${directive}' value includes unsafe-inline/unsafe-eval: ${val}`, relPath)
      }
      if (directive === 'worker-src') {
        fail('CSP', 'Forbidden worker-src directive in CSP (AGENTS.md requires hls.js enableWorker: false).', relPath)
      }
      if (/\bhttps?:\/\/(?!(?:ipc|kstream)\.localhost\b)/i.test(val)) {
        fail('CSP', `Forbidden remote http(s) origin in CSP '${directive}': ${val}`, relPath)
      }
      if ((directive === 'font-src' || directive === 'script-src') && /\bdata:/i.test(val)) {
        fail('CSP', `Forbidden data: URI in CSP '${directive}': ${val}`, relPath)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Rust network, SSRF, XMLTV & loopback-fixtures invariants
// ---------------------------------------------------------------------------
function runRustSecurityInvariants() {
  const fetchPath = 'src-tauri/src/fetch.rs'
  const fetchContent = readFileSync(path.join(REPO_ROOT, fetchPath), 'utf8')
  if (!fetchContent.includes('.no_proxy()')) {
    fail('RUST-SEC', 'fetch.rs is missing `.no_proxy()` guard (load-bearing SSRF protection).', fetchPath)
  }
  if (
    !fetchContent.includes('feature = "loopback-fixtures", not(dev)') ||
    !fetchContent.includes('compile_error!')
  ) {
    fail('RUST-SEC', 'fetch.rs is missing the dev-only `compile_error!` guard for `loopback-fixtures`.', fetchPath)
  }

  const xmltvPath = 'src-tauri/src/xmltv.rs'
  if (existsSync(path.join(REPO_ROOT, xmltvPath))) {
    const xmltvContent = readFileSync(path.join(REPO_ROOT, xmltvPath), 'utf8')
    if (!/doctype/i.test(xmltvContent)) {
      fail('RUST-SEC', 'xmltv.rs must retain DOCTYPE / entity-expansion refusal.', xmltvPath)
    }
  }

  // Dedicated paired-LAN server bridge (lan_proxy.rs) must enforce no_proxy, referer(false), and redirect::Policy::none()
  const lanProxyPath = 'src-tauri/src/lan_proxy.rs'
  if (existsSync(path.join(REPO_ROOT, lanProxyPath))) {
    const lanProd = readFileSync(path.join(REPO_ROOT, lanProxyPath), 'utf8').split('#[cfg(test)]')[0] ?? ''
    if (!lanProd.includes('.no_proxy()') || !lanProd.includes('.referer(false)') || !lanProd.includes('Policy::none()')) {
      fail(
        'RUST-SEC',
        'lan_proxy.rs must enforce .no_proxy(), .referer(false), and redirect::Policy::none() on LAN bridge clients.',
        lanProxyPath,
      )
    }
  }

  // Ensure no other non-fetch/non-lan_proxy Rust production module instantiates raw reqwest::Client
  const ALLOWED_HTTP_MODULES = new Set([fetchPath, lanProxyPath])
  const rustFiles = getTrackedFiles().filter((f) => f.startsWith('src-tauri/src/') && f.endsWith('.rs'))
  for (const rf of rustFiles) {
    if (ALLOWED_HTTP_MODULES.has(rf)) continue
    const absRf = path.join(REPO_ROOT, rf)
    if (!existsSync(absRf)) continue
    const raw = readFileSync(absRf, 'utf8')
    const prodCode = raw.split('#[cfg(test)]')[0] ?? raw
    if (/\breqwest::Client(?:Builder)?::new\s*\(/.test(prodCode) || /\breqwest::Client::builder\s*\(/.test(prodCode)) {
      fail(
        'RUST-SEC',
        'Direct reqwest::Client construction outside fetch.rs / lan_proxy.rs bypasses SSRF and no_proxy() guards. Route outbound HTTP through fetch.rs.',
        rf,
      )
    }
  }
}

// ---------------------------------------------------------------------------
// 6. IPC Command Manifest Parity (lib.rs <-> build.rs <-> capabilities/default.json)
// ---------------------------------------------------------------------------
function extractBetween(text, startMarker, endRegex) {
  const idx = text.indexOf(startMarker)
  if (idx === -1) return null
  const slice = text.slice(idx + startMarker.length)
  const match = slice.match(endRegex)
  return match ? slice.slice(0, match.index) : null
}

function runIpcParityCheck() {
  const libPath = 'src-tauri/src/lib.rs'
  const buildPath = 'src-tauri/build.rs'
  const capPath = 'src-tauri/capabilities/default.json'

  const libText = readFileSync(path.join(REPO_ROOT, libPath), 'utf8')
  const buildText = readFileSync(path.join(REPO_ROOT, buildPath), 'utf8')
  const capJson = JSON.parse(readFileSync(path.join(REPO_ROOT, capPath), 'utf8'))

  const handlerBlock = extractBetween(libText, 'tauri::generate_handler![', /\]/)
  const buildBlock = extractBetween(buildText, 'AppManifest::new().commands(&[', /\]\)/)

  if (!handlerBlock || !buildBlock) {
    fail('IPC-PARITY', 'Could not parse generate_handler! in lib.rs or AppManifest::commands in build.rs.', libPath)
    return
  }

  const libCmds = new Set(
    handlerBlock
      .split(',')
      .map((s) => s.replace(/\/\/.*/g, '').trim())
      .map((s) => s.split('::').pop()?.trim() ?? '')
      .filter((s) => /^[a-z][a-z0-9_]*$/.test(s)),
  )

  const buildCmds = new Set(
    Array.from(buildBlock.matchAll(/"([a-z][a-z0-9_]*)"/g)).map((m) => m[1]),
  )

  const capPerms = new Set(
    (capJson.permissions ?? [])
      .filter((p) => typeof p === 'string' && p.startsWith('allow-'))
      .map((p) => p.slice('allow-'.length).replace(/-/g, '_')),
  )

  for (const cmd of libCmds) {
    if (!buildCmds.has(cmd)) {
      fail('IPC-PARITY', `Command '${cmd}' is registered in lib.rs generate_handler! but missing from build.rs AppManifest::commands.`, buildPath)
    }
    if (!capPerms.has(cmd)) {
      fail('IPC-PARITY', `Command '${cmd}' is registered in lib.rs but missing 'allow-${cmd.replace(/_/g, '-')}' in capabilities/default.json.`, capPath)
    }
  }

  for (const cmd of buildCmds) {
    if (!libCmds.has(cmd)) {
      fail('IPC-PARITY', `Command '${cmd}' is declared in build.rs but not registered in lib.rs generate_handler!.`, libPath)
    }
    if (!capPerms.has(cmd)) {
      fail('IPC-PARITY', `Command '${cmd}' is declared in build.rs but not granted in capabilities/default.json.`, capPath)
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Frontend security & hygiene guard (src/)
// ---------------------------------------------------------------------------
function runFrontendChecks(files) {
  const tsFiles = files.filter(
    (f) => f.startsWith('src/') && /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f),
  )

  for (const file of tsFiles) {
    const content = getFileContent(file)
    if (!content) continue
    const lines = content.split('\n')

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (/\bdangerouslySetInnerHTML\b/.test(line)) {
        fail('FRONTEND-SEC', 'Avoid dangerouslySetInnerHTML (XSS risk). Render safe React elements instead.', `${file}:${i + 1}`)
      }
      if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
        fail('FRONTEND-SEC', 'Dynamic code execution (eval / new Function) is forbidden.', `${file}:${i + 1}`)
      }
      if (/^\s*debugger\s*;?\s*$/.test(line)) {
        fail('HYGIENE', 'Leftover `debugger` statement.', `${file}:${i + 1}`)
      }
      if (/<img\b[^>]*src=\{[^}]*(streamUrl|channel\.logo)\b/.test(line)) {
        fail(
          'FRONTEND-SEC',
          'Never place upstream streamUrl or channel.logo directly in an <img> element. Use ChannelMark / guarded Rust fetch.',
          `${file}:${i + 1}`,
        )
      }
      if (
        file !== 'src/lib/playback.ts' &&
        !file.endsWith('.d.ts') &&
        /import\(\s*['"]hls\.js(?:\/light)?['"]\s*\)|from\s+['"]hls\.js(?:\/light)?['"]/.test(line)
      ) {
        fail(
          'ARCHITECTURE',
          'Keep hls.js playback centralized inside src/lib/playback.ts.',
          `${file}:${i + 1}`,
        )
      }
      if (file === 'src/lib/playback.ts' && /\benableWorker\s*:\s*true\b/.test(line)) {
        fail(
          'FRONTEND-SEC',
          'hls.js must keep enableWorker: false to preserve strict CSP without worker-src.',
          `${file}:${i + 1}`,
        )
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Execute all checks
// ---------------------------------------------------------------------------
const targetFiles = mode === 'staged' ? getStagedFiles() : getTrackedFiles()

runUntrackedCheck()
runSecretsAndFileCheck(targetFiles)
runEmDashCheck(targetFiles)
runCspCheck()
runRustSecurityInvariants()
runIpcParityCheck()
runFrontendChecks(targetFiles)

if (warnings.length > 0) {
  console.log(`\nKinora Repo Guard warnings (${warnings.length}):`)
  for (const w of warnings.slice(0, 20)) {
    console.log(`  [WARN][${w.category}] ${w.location} - ${w.message}`)
  }
  if (warnings.length > 20) {
    console.log(`  ... and ${warnings.length - 20} more warnings.`)
  }
}

if (failures.length > 0) {
  console.error(`\nKinora Repo Guard FAILED (${failures.length} issue(s)):\n`)
  for (const f of failures) {
    console.error(`  [FAIL][${f.category}] ${f.location}`)
    console.error(`         ${f.message}`)
  }
  console.error('\nFix the issues above before committing/pushing.')
  process.exit(1)
}

console.log(`Kinora Repo Guard PASSED (mode: ${mode}, checked ${targetFiles.length} file(s)).`)
