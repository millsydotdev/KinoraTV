import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import postcss from 'postcss'

const root = process.cwd()
const destination = path.join(root, 'docs/design/spatial-glass-programme/GEOMETRY-USAGE-INVENTORY.json')
const files = []
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(file)
    else if (/\.(?:css|tsx?)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) files.push(file)
  }
}
await walk(path.join(root, 'src'))
const geometryProperties = /^(?:border-radius|border(?:-(?:top|right|bottom|left))?(?:-width)?|outline(?:-width|-offset)?|width|height|min-width|min-height|max-width|max-height|padding(?:-.+)?|margin(?:-.+)?|gap|row-gap|column-gap|grid-template(?:-columns|-rows)?|grid-auto(?:-columns|-rows)?|flex(?:-basis)?|aspect-ratio|overflow(?:-.+)?|inset(?:-.+)?|top|right|bottom|left|font-size|line-height|letter-spacing|stroke-width|--(?:space|r-|radius|geometry-radius|icon-size|focus-width|focus-offset)[\w-]*)$/i
const functionalContext = /(?:video|player|epg|guide|programme|timeline|seek|scrub|progress|waveform|virtual|scroll|overscan|safe-area|aspect|ratio|meter|equalizer|slider|transport|channel-grid)/i
const records = []
const classify = (file, selector, property, value) => {
  if (property === 'aspect-ratio' || functionalContext.test(`${file} ${selector}`)) return 'functional geometry - preserve unless behavior evidence supports a change'
  if (/touch|hit-area|target/i.test(`${selector} ${property}`) || /min-(?:width|height)/i.test(property)) return 'accessibility geometry - verify minimum target and responsive constraints'
  return 'visual geometry candidate - automated classification, review required'
}
for (const file of files.sort()) {
  const relative = path.relative(root, file).replaceAll(path.sep, '/')
  const source = await readFile(file, 'utf8')
  if (file.endsWith('.css')) {
    const tree = postcss.parse(source, { from: file })
    tree.walkDecls((decl) => {
      const property = decl.prop.toLowerCase()
      if (geometryProperties.test(property)) records.push({ file: relative, line: decl.source?.start?.line ?? 1, consumer: decl.parent?.selector ?? '@unknown', property, value: decl.value, classification: classify(relative, decl.parent?.selector ?? '', property, decl.value), sourceKind: 'stylesheet declaration' })
    })
  } else {
    source.split('\n').forEach((line, index) => {
      if (!/(?:style=|\bstyle\s*:|\b(?:width|height|minWidth|minHeight|maxWidth|maxHeight|aspectRatio|borderRadius|padding|margin|gap|fontSize|lineHeight)\s*:)/.test(line)) return
      records.push({ file: relative, line: index + 1, consumer: line.trim().slice(0, 200), property: 'inline geometry', value: line.trim().slice(0, 360), classification: classify(relative, line, 'inline geometry', line), sourceKind: 'TS/TSX inline style or geometry declaration' })
    })
  }
}
assert(records.length > 0, 'geometry inventory found no production declarations')
const summary = Object.fromEntries([...new Set(records.map((record) => record.classification))].sort().map((label) => [label, records.filter((record) => record.classification === label).length]))
const output = `${JSON.stringify({ schemaVersion: 1, generatedBy: 'scripts/geometry-inventory.mjs', sourceRoots: ['src/'], recordCount: records.length, summary, reviewPolicy: 'This source inventory records production declarations, not a runtime mount graph. Automatic classifications are candidates and require contextual review.', records }, null, 2)}\n`
if (process.argv.includes('--check')) {
  const current = await readFile(destination, 'utf8').catch(() => '')
  assert.equal(current, output, 'geometry inventory is stale; run node scripts/geometry-inventory.mjs')
  console.log(`Geometry inventory current: ${records.length} declarations.`)
} else {
  await writeFile(destination, output)
  console.log(`Wrote ${records.length} geometry declarations to ${path.relative(root, destination)}.`)
}
