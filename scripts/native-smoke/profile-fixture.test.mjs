import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { evaluateGuideRows, readFixtureStart } from './guide-profile-proof.mjs'
import { gzipSync } from 'node:zlib'
import { Readable } from 'node:stream'

test('release-perf imports the generated six-channel fixture from a local file', () => {
  const fixtures = fs.readFileSync(new URL('./make-fixtures.sh', import.meta.url), 'utf8')
  const generated = fixtures.match(/cat > "\$F\/channels\.m3u" <<EOF\n([\s\S]*?)\nEOF/)
  assert.ok(generated, 'the fixture generator must define channels.m3u')
  assert.equal((generated[1].match(/^#EXTINF:/gm) ?? []).length, 6)

  const smoke = fs.readFileSync(new URL('./smoke.mjs', import.meta.url), 'utf8')
  const start = smoke.indexOf("if (phase === 'release-perf') {")
  const end = smoke.indexOf("\n  if (phase === 'perf' || phase === 'release-perf') {", start)
  assert.ok(start >= 0 && end > start, 'release-perf must have a distinct setup block')
  const releasePerf = smoke.slice(start, end)
  assert.ok(releasePerf.includes("fileInput('channels.m3u', fs.readFileSync(`${FX}/channels.m3u`, 'utf8'))"))
  assert.match(releasePerf, /Playlist read: 6 channels/)
  assert.doesNotMatch(releasePerf, /addUrl\(`\$\{S1\}\/channels\.m3u/)

  assert.match(smoke, /if \(kind === 'release'\) \{[\s\S]*?Big playlist is missing[\s\S]*?\} else \{\s*const imported = await addUrl\(/)
})

test('Guide proof reads only the authored XMLTV time origin and refuses a different first record', async () => {
  const input = (title) => Readable.from([gzipSync('<tv>' + ' '.repeat(70000) +
    '<programme start="20260328120000 +0000" stop="20260328133000 +0000" channel="ch.0"><title>' + title + '</title></programme></tv>')])
  assert.equal(await readFixtureStart(input('Show 0-0')), Date.UTC(2026, 2, 28, 12))
  await assert.rejects(readFixtureStart(input('Show 0-1')), /fixture origin/)
})

test('Guide readiness requires owned current rows, the exact fixture slot and the selected local day', () => {
  const now = new Date(2026, 2, 28, 12).getTime()
  const origin = now - 12 * 3600000
  const rows = (slot) => Array.from({ length: 15 }, (_, i) => ({
    name: 'Big Channel ' + i, owner: 'row-' + i,
    cells: [{ title: 'Show ' + i + '-' + (136 * i + slot), pid: 'row-' + i + '@' + (origin + 5400000 * slot), retained: false }],
  }))
  const check = (sample, offset = 0) => evaluateGuideRows(sample, origin, now, offset).ready
  assert.equal(check(rows(8)), true)
  assert.equal(check(rows(8), 1), false)
  assert.equal(check(rows(24), 1), true)
  assert.equal(check(rows(24)), false)
  for (const change of [
    (row) => { row.cells = [] },
    (row) => { row.cells[0].retained = true },
    (row) => { row.cells[0].title = 'Show 1-144' },
    (row) => { row.cells[0].title = 'Show 0-9' },
    (row) => { row.cells[0].pid = 'other@' + now },
    (row) => { row.cells.push(row.cells[0]) },
  ]) {
    const sample = rows(8)
    change(sample[0])
    assert.equal(check(sample), false)
  }
  const duplicates = rows(8)
  duplicates[0] = duplicates[1]
  assert.equal(check(duplicates), false)
})

test('Guide proof treats adjacent local midnights as the day boundary across clock changes', () => {
  const previous = process.env.TZ
  try {
    process.env.TZ = 'Europe/London'
    for (const [month, day, hours] of [[2, 29, 23], [9, 25, 25]]) {
      const start = new Date(2026, month, day).getTime()
      const stamp = evaluateGuideRows([], start, start, 0)
      assert.equal(stamp.dayEnd - stamp.dayStart, hours * 3600000)
    }
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})
