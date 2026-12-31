import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateOwnerHandoff091 } from './sleep-owner-handoff-091.mjs'

const base = {
  deadlineMs: 10000,
  observedAtMs: 12000,
  ownerA: { route: '/watch/a', source: 'blob:owner-a' },
  ownerB: { route: '/watch/b', source: 'blob:owner-b', admittedAtMs: 4000 },
  currentRoute: '/watch/b',
  currentSource: 'blob:owner-b',
  beforeTime: 4,
  afterTime: 6,
  trustedEvents: [
    { type: 'timeupdate', at: 9000, route: '/watch/b', source: 'blob:owner-b', time: 5 },
    { type: 'timeupdate', at: 11000, route: '/watch/b', source: 'blob:owner-b', time: 5 },
    { type: 'timeupdate', at: 12000, route: '/watch/b', source: 'blob:owner-b', time: 6 },
  ],
  timerBadgePresent: false,
  fixtureSegmentFetched: true,
}

test('owner B real route and trusted advancement after A deadline passes', () => {
  assert.equal(evaluateOwnerHandoff091(base).passed, true)
})

test('B admitted too late or missing either side of deadline advancement fails', () => {
  assert.equal(evaluateOwnerHandoff091({ ...base, ownerB: { ...base.ownerB, admittedAtMs: 10000 } }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, trustedEvents: base.trustedEvents.slice(1) }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, trustedEvents: [base.trustedEvents[0]] }).passed, false)
})

test('a route-only change without a post-deadline trusted timeupdate fails', () => {
  assert.equal(evaluateOwnerHandoff091({ ...base, trustedEvents: [] }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, trustedEvents: [{ ...base.trustedEvents[0], at: 9000 }] }).passed, false)
})

test('a stale timer pause, surviving badge, or missing owner B media request fails', () => {
  assert.equal(evaluateOwnerHandoff091({ ...base, trustedEvents: [...base.trustedEvents, { type: 'pause', at: 11000, route: '/watch/b', source: 'blob:owner-b' }] }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, timerBadgePresent: true }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, fixtureSegmentFetched: false }).passed, false)
})

test('wrong current route or no actual deadline passage fails', () => {
  assert.equal(evaluateOwnerHandoff091({ ...base, currentRoute: '/watch/a' }).passed, false)
  assert.equal(evaluateOwnerHandoff091({ ...base, observedAtMs: 9999 }).passed, false)
})
