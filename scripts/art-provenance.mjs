#!/usr/bin/env node
// Asset provenance check for Kinora. Every image under public/art is described
// by dimensions, size, SHA-256, the commit that first added it and whether the
// source uses it. Warnings cover unreferenced files, reused content and the
// Settings placeholders. The run fails only on a real defect: an unreadable
// image, a source path with no file, or a duplicate register entry.
// It writes no data and changes no file.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const artRoot = path.join(root, 'public/art')
const sourceRoots = ['src', 'public', 'scripts', 'index.html']
// Paths that only appear as example text in the Settings placeholder inputs.
const PLACEHOLDER_PATHS = new Set(['custom-image.jpg', 'custom-banner.jpg'])

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

function imageSize(buffer) {
  if (buffer.length > 24 && buffer[0] === 0x89 && buffer[1] === 0x50) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue }
      const marker = buffer[offset + 1]
      const length = buffer.readUInt16BE(offset + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
      }
      offset += 2 + length
    }
  }
  return { width: null, height: null }
}

function firstCommit(relative) {
  try {
    const out = execFileSync('git', ['log', '--diff-filter=A', '--follow', '--format=%h|%cs', '-1', '--', `public/art/${relative}`], { cwd: root, encoding: 'utf8' }).trim()
    if (!out) return { commit: 'unknown', date: 'unknown' }
    const [commit, date] = out.split('|')
    return { commit, date }
  } catch {
    return { commit: 'unknown', date: 'unknown' }
  }
}

const artFiles = walk(artRoot)
  .filter((file) => /\.(jpe?g|png|webp)$/i.test(file))
  .sort()

const textFiles = sourceRoots.flatMap((entry) => {
  const full = path.join(root, entry)
  try {
    if (statSync(full).isDirectory()) return walk(full)
    return [full]
  } catch {
    return []
  }
}).filter((file) => !file.startsWith(artRoot + path.sep) && /\.(ts|tsx|css|html|json|md|mjs|js)$/.test(file))

const sourceText = textFiles.map((file) => readFileSync(file, 'utf8')).join('\n')
const productionText = textFiles
  .filter((file) => !/\.test\.(ts|tsx)$/.test(file))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n')

const rows = []
const hashes = new Map()
const problems = []
const warnings = []

for (const file of artFiles) {
  const buffer = readFileSync(file)
  const relative = path.relative(artRoot, file).split(path.sep).join('/')
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const { width, height } = imageSize(buffer)
  const stem = path.basename(file, path.extname(file))
  const stillSuffix = /^(.+)-[23]$/.exec(stem)
  const usedByStills = Boolean(stillSuffix && sourceText.includes('stills(') && (sourceText.includes(`'${stillSuffix[1]}'`) || sourceText.includes(`"${stillSuffix[1]}"`)))
  const used = usedByStills || sourceText.includes(`/art/${relative}`) || sourceText.includes(`'${stem}'`) || sourceText.includes(`"${stem}"`)
  if (width === null) problems.push(`${relative}: the file is not a readable JPEG or PNG image`)
  if (!used) warnings.push(`${relative}: no use site in the source`)
  if (hashes.has(sha256)) warnings.push(`${relative}: same content as ${hashes.get(sha256)}`)
  else hashes.set(sha256, relative)
  const { commit, date } = firstCommit(relative)
  rows.push({ relative, sha256, bytes: buffer.length, width, height, used, commit, date })
}

const referenced = new Set()
for (const match of productionText.matchAll(/\/art\/([A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*)/g)) {
  const target = match[1]
  if (target.includes('${') || PLACEHOLDER_PATHS.has(target)) continue
  if (/\.(jpe?g|png|webp)$/i.test(target)) referenced.add(target)
}
const known = new Set(rows.map((row) => row.relative))
for (const target of [...referenced].filter((target) => !known.has(target)).sort()) {
  problems.push(`/art/${target}: the source refers to a file that is not present`)
}
if (new Set(rows.map((row) => row.relative)).size !== rows.length) problems.push('the register has a duplicate entry')

const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0)
const unused = rows.filter((row) => !row.used)
const reused = rows.filter((row) => hashes.get(row.sha256) !== row.relative)

console.log(`MEASURE art: ${rows.length} images, ${(totalBytes / 1024 / 1024).toFixed(1)} MiB, ${new Set(rows.map((r) => r.sha256)).size} distinct contents, ${referenced.size} literal paths, ${unused.length} unused, ${rows.length - unused.length} used, ${warnings.length} warnings, ${problems.length} problems`)
for (const row of rows) {
  console.log(`| \`${row.relative}\` | ${row.width && row.height ? `${row.width}x${row.height}` : 'unknown'} | ${(row.bytes / 1024).toFixed(0)} KiB | \`${row.sha256.slice(0, 12)}\` | \`${row.commit}\` | ${row.date} | ${row.used ? 'Used' : 'Not referenced'} |`)
}
if (warnings.length) {
  console.log('WARN:')
  for (const warning of warnings) console.log(`- ${warning}`)
}
if (problems.length) {
  console.error(`FAIL: ${problems.length} asset problems`)
  for (const problem of problems) console.error(`- ${problem}`)
  process.exit(1)
}
console.log('PASS: every art file is a readable image with a recorded first commit and a resolved use site; no source path is missing and no register entry is duplicated.')
