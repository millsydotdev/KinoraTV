import assert from 'node:assert/strict'
import test from 'node:test'
import { validateOverlayModeLog } from './overlay-204-mode-log.mjs'

const summary = JSON.stringify({ mode: 'priority', revision: 'a'.repeat(40), receipt: '096-context-palette-priority.json',
  distManifestSha256: 'd'.repeat(64), receiptSha256: 'b'.repeat(64), requiredReceiptComplete: true })
const footer = 'mode=priority cap_seconds=240 kill_after_seconds=10 exit_status=0 result=success'
const expected = { mode: 'priority', receiptName: '096-context-palette-priority.json', head: 'a'.repeat(40),
  manifestDigest: 'd'.repeat(64), receiptSha256: 'b'.repeat(64) }

test('accepts the real operator/receipt order with receipt JSON between the status lines', () => {
  const actualShape = `operator stdout before\n{"receiptSha256":"${'c'.repeat(64)}"}\noperator_exit_status=0\n${summary}\nreceipt_exit_status=0\n${footer}\n`
  assert.deepEqual(validateOverlayModeLog(actualShape, expected), {
    mode: 'priority', operatorExitStatus: 0, receiptExitStatus: 0, footerExitStatus: 0,
    result: 'success', receiptSha256: 'b'.repeat(64),
  })
})

test('rejects missing or duplicate status markers', () => {
  assert.throws(() => validateOverlayModeLog(`${summary}\nreceipt_exit_status=0\n${footer}`, expected), /exactly one operator/)
  assert.throws(() => validateOverlayModeLog(`operator_exit_status=0\noperator_exit_status=0\n${summary}\nreceipt_exit_status=0\n${footer}`, expected), /exactly one operator/)
  assert.throws(() => validateOverlayModeLog(`operator_exit_status=0\n${summary}\nreceipt_exit_status=0\nreceipt_exit_status=0\n${footer}`, expected), /exactly one receipt/)
  assert.throws(() => validateOverlayModeLog(`noise operator_exit_status=0\n${summary}\nreceipt_exit_status=0\n${footer}`, expected), /Malformed operator exit status/)
})

test('rejects failed statuses, wrong mode, wrong receipt and duplicate receipt summaries', () => {
  const good = `operator_exit_status=0\n${summary}\nreceipt_exit_status=0\n${footer}`
  assert.throws(() => validateOverlayModeLog(good.replace('operator_exit_status=0', 'operator_exit_status=1'), expected), /failed/)
  assert.throws(() => validateOverlayModeLog(good.replace('mode=priority cap_seconds', 'mode=resize cap_seconds'), expected), /footer/)
  assert.throws(() => validateOverlayModeLog(good.replace('"mode":"priority"', '"mode":"resize"'), expected), /summary does not match/)
  assert.throws(() => validateOverlayModeLog(good.replace('096-context-palette-priority.json', 'receipt.json'), expected), /summary does not match/)
  assert.throws(() => validateOverlayModeLog(`${good}\n${summary}`, expected), /exactly one receipt-validator/)
  assert.throws(() => validateOverlayModeLog(good, { ...expected, receiptSha256: 'c'.repeat(64) }), /summary does not match/)
})
