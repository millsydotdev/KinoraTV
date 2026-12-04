import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import postcss from 'postcss'

const root = process.cwd()
const destination = path.join(root, 'docs/design/spatial-glass-programme/COLOUR-USAGE-INVENTORY.json')
const reviewBaselinePath = path.join(root, 'docs/design/spatial-glass-programme/COLOUR-REVIEWED-BASELINE.json')
const colorToken = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)|\b(?:oklch|oklab|color|color-mix)\([^)]*\)|\b(?:aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgray|darkgreen|darkgrey|darkkhaki|darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|darkslategray|darkslategrey|darkturquoise|darkviolet|deeppink|deepskyblue|dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gray|green|greenyellow|grey|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgray|lightgreen|lightgrey|lightpink|lightsalmon|lightseagreen|lightskyblue|lightslategray|lightslategrey|lightsteelblue|lightyellow|lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen|transparent|currentcolor|canvas|canvastext)\b/gi
const files = []
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(file)
    else if (/\.(?:css|tsx?|svg)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) files.push(file)
  }
}
await walk(path.join(root, 'src'))
const records = []
const hashId = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16)
function classify(file, context, property = '') {
  const s = `${file} ${context} ${property}`.toLowerCase()
  if (file === 'src/lib/theme.ts') return ['configurable appearance', 'The central resolver owns curated colors and generated semantic palette values.']
  if (/age.?rating|classification|mpa|bbfc|certificate/.test(s)) return ['official classification asset', 'Official ratings retain their mandated ink and backing colors.']
  if (/logo|brand|kinora-mark|icon-mark/.test(s)) return ['brand asset', 'Brand artwork keeps its authored identity.']
  if (/artwork|poster|backdrop|thumbnail|cover|image/.test(s)) return ['media artwork', 'The source artwork supplies its own palette.']
  if (/force-dark|cinema|player|movie-detail|hero/.test(s)) return ['cinematic context', 'This surface intentionally remains dark over media imagery.']
  if (/status|success|warning|error|danger|record|buffer|connection|restricted|live|offline|healthy/.test(s)) return ['semantic status', 'The color conveys an independent functional status.']
  if (/chart|visuali[sz]|spectrum|waveform|equalizer|frequency|histogram/.test(s)) return ['technical visualisation', 'The color distinguishes measured or technical data.']
  if (/--(?:accent|surface|bg|text|line|focus|glass|material|ambient|shadow|ok|warn|bad|info)/i.test(s) || /var\(--(?:accent|surface|bg|text|line|focus|glass|material)/i.test(context)) return ['configurable appearance', 'A semantic role or theme-owned value follows the resolved palette.']
  return ['legacy or erroneous declaration', 'Fixed color remains in the production surface; review before changing its functional or brand meaning.']
}
function add(file, line, selector, property, value, sourceKind) {
  const rel = path.relative(root, file).replaceAll(path.sep, '/')
  const colors = [...new Set(value.match(colorToken) ?? [])]
  const [classification, reason] = classify(rel, `${selector} ${value}`, property)
  const identity = `${rel}\0${line}\0${selector}\0${property}\0${value}\0${sourceKind}`
  records.push({ id: `clr-${hashId(identity)}`, file: rel, line, selector: selector.slice(0, 240), property, value: value.slice(0, 360), colors, classification, reason, sourceKind })
}
for (const file of files.sort()) {
  const source = await readFile(file, 'utf8')
  if (file.endsWith('.css')) {
    const tree = postcss.parse(source, { from: file })
    tree.walkDecls((decl) => {
      const prop = decl.prop.toLowerCase()
      const isColor = /color|background|border|shadow|fill|stroke|outline|caret|accent|filter|mask/.test(prop) || prop === 'color-scheme' || (prop === 'transition' && /color|background|border|shadow|fill|stroke/i.test(decl.value)) || (/^--/.test(prop) && /color|accent|surface|bg|text|line|focus|glass|material|ambient|shadow|scrim|glow|selection|progress|status|border|highlight/i.test(prop))
      if (isColor) add(file, decl.source?.start?.line ?? 1, decl.parent?.selector ?? '@unknown', prop, decl.value, 'stylesheet declaration')
    })
  } else if (/\.(?:tsx?|svg)$/.test(file)) {
    source.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(colorToken)) {
        const start = Math.max(0, match.index - 80), end = Math.min(line.length, match.index + match[0].length + 80)
        const context = line.slice(start, end).trim()
        if (/\b(?:color|background|fill|stroke|shadow|gradient|accent|surface|theme|tint|glow|overlay|scrim|artwork|rating|status)\b/i.test(context) || file.endsWith('.svg')) add(file, index + 1, context, 'inline or source color', match[0], file.endsWith('.svg') ? 'SVG color declaration' : 'source color literal')
      }
    })
  }
}
const uniqueRecords = new Map(records.map((record) => [record.id, record]))
records.splice(0, records.length, ...uniqueRecords.values())
records.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id))
const summary = Object.fromEntries([...new Set(records.map((x) => x.classification))].sort().map((name) => [name, records.filter((x) => x.classification === name).length]))
const baseline = JSON.parse(await readFile(reviewBaselinePath, 'utf8').catch(() => '{"records":[]}'))
const reviewed = new Map(baseline.records.map((entry) => [entry.id, entry]))
const output = `${JSON.stringify({ schemaVersion: 2, generatedBy: 'scripts/colour-inventory.mjs', sourceRoots: ['src/'], recordCount: records.length, summary, reviewPolicy: 'Automatic classifications are candidates, not findings or approvals. See COLOUR-REVIEWED-BASELINE.json.', records: records.map((record) => {
  const review = reviewed.get(record.id)
  return { ...record, automaticClassification: record.classification, reviewStatus: review?.status ?? 'unverified consumer', reviewNote: review?.note ?? null }
}) }, null, 2)}\n`
if (process.argv.includes('--check')) {
  const current = await readFile(destination, 'utf8').catch(() => '')
  if (current !== output) {
    console.error('Colour inventory is stale. Run: node scripts/colour-inventory.mjs')
    process.exitCode = 1
  } else console.log(`Colour inventory current: ${records.length} declarations/literals.`)
} else {
  await writeFile(destination, output)
  console.log(`Wrote ${records.length} color declaration/literal records to ${path.relative(root, destination)}.`)
}
