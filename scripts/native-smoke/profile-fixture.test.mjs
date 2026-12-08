import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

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
