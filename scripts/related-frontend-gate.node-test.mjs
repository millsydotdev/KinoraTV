import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { runRelatedGate } from './related-frontend-gate.mjs'

const root = path.resolve('fixture-root')
const inputs = ['src/screens/Settings.tsx']
const files = ['src/screens/GuideFlows.test.tsx', 'src/screens/SettingsHonesty.test.tsx', 'src/lib/example.test.ts']
const listing = files.map(file => ({ file: path.join(root, file) }))
const report = group => ({
  success: true, numTotalTests: group.files.length,
  testResults: group.files.map(file => ({ name: path.join(root, file), status: 'passed', assertionResults: [{ status: 'passed' }] })),
})
function fixture(overrides = {}) {
  const seen = [], records = []
  const ops = { assertSource: () => {}, discover: value => { assert.deepEqual(value, inputs); return listing },
    execute: group => { seen.push(group); return { status: 0, report: report(group) } },
    record: value => records.push(value), ...overrides }
  return { seen, records, ops }
}
test('exact related union is run once, each timing-sensitive file alone, one worker throughout', () => {
  const { seen, records, ops } = fixture()
  assert.equal(runRelatedGate(root, inputs, ops), true)
  assert.deepEqual(seen.map(group => group.files), [[files[0]], [files[1]], [files[2]]])
  assert.ok(seen.every(group => group.workers === 1))
  assert.deepEqual(seen.flatMap(group => group.files).sort(), [...files].sort())
  assert.equal(records.at(-1).accepted, true)
})
test('discovery duplicates, out-of-root, malformed and unexplained empty results fail closed', () => {
  for (const discovered of [[], null, [listing[0], listing[0]], [{ file: '../outside.test.ts' }], [{}]]) {
    const { ops, seen } = fixture({ discover: () => discovered })
    assert.throws(() => runRelatedGate(root, inputs, ops))
    assert.equal(seen.length, 0)
  }
})
test('missing/extra/duplicate receipts, child failure or signal are never accepted', () => {
  for (const defect of ['missing', 'extra', 'duplicate', 'exit', 'signal', 'skip']) {
    let calls = 0
    const { ops, records } = fixture({ execute: group => {
      calls++
      const value = report(group)
      const result = { status: 0, report: value }
      if (calls === 1) {
        if (defect === 'missing') value.testResults.pop()
        if (defect === 'extra') value.testResults.push({ ...value.testResults[0], name: path.join(root, 'src/extra.test.ts') })
        if (defect === 'duplicate') value.testResults.push(value.testResults[0])
        if (defect === 'exit') result.status = 1
        if (defect === 'signal') result.signal = 'SIGTERM'
        if (defect === 'skip') value.testResults[0].assertionResults[0].status = 'skipped'
      }
      return result
    } })
    assert.equal(runRelatedGate(root, inputs, ops), false)
    assert.equal(calls, 3)
    assert.equal(records.at(-1).accepted, false)
  }
})
test('late staged/worktree authority loss aborts before a later partition', () => {
  let executed = 0
  const { ops, records } = fixture({ assertSource: () => {
    if (executed) throw new Error('changed')
  }, execute: group => { executed++; return { status: 0, report: report(group) } } })
  assert.throws(() => runRelatedGate(root, inputs, ops), /changed/)
  assert.equal(executed, 1)
  assert.equal(records.some(record => record.accepted), false)
})
