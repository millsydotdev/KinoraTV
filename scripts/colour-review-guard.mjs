import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const statuses = new Set([
  'manually reviewed declaration', 'confirmed legitimate fixed exception', 'confirmed appearance defect',
  'migrated consumer', 'deferred implementation', 'unverified consumer',
])

function findUnreviewed(inventory, baseline) {
  const approved = new Map(baseline.records.map((entry) => [entry.id, entry]))
  return inventory.records.filter((record) => !approved.has(record.id))
}

assert.equal(findUnreviewed({ records: [{ id: 'known' }] }, { records: [{ id: 'known', status: 'unverified consumer' }] }).length, 0)
assert.deepEqual(findUnreviewed({ records: [{ id: 'new' }] }, { records: [] }).map(({ id }) => id), ['new'])

const base = 'docs/design/spatial-glass-programme/'
const [inventory, baseline] = await Promise.all([
  readFile(`${base}COLOUR-USAGE-INVENTORY.json`, 'utf8').then(JSON.parse),
  readFile(`${base}COLOUR-REVIEWED-BASELINE.json`, 'utf8').then(JSON.parse),
])
const ids = new Set()
const historical = baseline.retiredRecords ?? []
for (const entry of [...baseline.records, ...historical]) {
  assert(!ids.has(entry.id), `Duplicate reviewed colour record: ${entry.id}`)
  ids.add(entry.id)
  assert(statuses.has(entry.status), `Invalid review status for ${entry.id}: ${entry.status}`)
  if (entry.status !== 'unverified consumer') assert(entry.note?.trim(), `Reviewed record needs a reason: ${entry.id}`)
}
const additions = findUnreviewed(inventory, baseline)
if (additions.length) {
  console.error(`Colour review baseline is missing ${additions.length} declaration(s). Review them before accepting the inventory update.`)
  console.error(additions.slice(0, 12).map(({ id, file, line, property }) => `  ${id} ${file}:${line} ${property}`).join('\n'))
  process.exit(1)
}
console.log(`Colour review baseline covers ${inventory.records.length} current declarations; ${baseline.records.filter((item) => item.status === 'unverified consumer').length} remain explicitly unverified; ${historical.length} retired records are preserved separately.`)
