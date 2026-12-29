import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

test('notice browser callback receives computed boundary as serialized data', async () => {
  const source = readFileSync(new URL('./notification-undo-priority.browser.mjs', import.meta.url), 'utf8')
  const start = source.indexOf('async(el,{touch,measuredTop,boundary})=>')
  // Locate the actual evaluate argument, including its closing brace.
  const close = source.indexOf('},{touch,measuredTop,boundary})', start)
  assert.ok(start >= 0 && close > start)
  const callback = source.slice(start, close + 1)
  assert.doesNotMatch(callback, /noticeBoundaryY\s*\(/)
  assert.ok(source.includes('const boundary=noticeBoundaryY(measuredTop,touch)'))
  const serialized = runInNewContext('(' + callback + ')')
  await assert.rejects(serialized({closest:()=>null}, {touch:true,measuredTop:164,boundary:{y:153,innerY:165}}),
    /No exact physical Notification Center owner/)
})
