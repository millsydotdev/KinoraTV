import test from 'node:test'
import assert from 'node:assert/strict'
import { addFixtureOnce, beginEasyDraft, buildEasyPath, cancelDraft, directionalFocusIndex, leaveDraft, patchSourceDraft, resumeDraft, validateExampleAddress } from '../src/flow.mjs'

test('welcome interests go straight to matching source steps; an empty choice goes to review', () => {
  assert.deepEqual(buildEasyPath({ interests: ['live-tv'], household: false, accessibility: false }), [
    'source:live-tv', 'review',
  ])
  assert.deepEqual(buildEasyPath({ interests: ['books', 'films'], household: true, accessibility: true }), [
    'source:films', 'source:books', 'household', 'accessibility', 'review',
  ])
  assert.deepEqual(buildEasyPath({ interests: [], household: false, accessibility: false }), ['review'])
  assert.deepEqual(buildEasyPath({ interests: ['films'], editingInterests: true }), ['interests', 'source:films', 'review'])
})

test('Easy Setup preserves welcome choices and resume restores the route, step and task', () => {
  const started = beginEasyDraft({ route: 'welcome', interests: ['books'], household: false, accessibility: false })
  assert.equal(started.step, 'source:books')
  assert.equal(started.setupStatus, 'in_progress')
  const paused = leaveDraft({ ...started, route: 'task', step: 'source:books', task: 'books' })
  assert.equal(paused.setupStatus, 'paused')
  assert.deepEqual([resumeDraft(paused).route, resumeDraft(paused).step, resumeDraft(paused).task], ['task', 'source:books', 'books'])
  assert.equal(leaveDraft({ route: 'welcome', setupStatus: 'not_started' }).setupStatus, 'deferred')
  const cancelled = cancelDraft({ ...started, route: 'easy', step: 'source:books' })
  assert.equal(cancelled.setupStatus, 'cancelled')
  assert.deepEqual([resumeDraft(cancelled).route, resumeDraft(cancelled).step], ['easy', 'source:books'])
})

test('source drafts stay with their own media family', () => {
  const drafts = patchSourceDraft({ podcasts: { address: 'https://podcast.example/feed.xml' } }, 'books', { address: 'https://books.example/opds' })
  assert.equal(drafts.podcasts.address, 'https://podcast.example/feed.xml')
  assert.equal(drafts.books.address, 'https://books.example/opds')
})

test('fixture addresses accept only reserved example hosts without secret-bearing URL parts', () => {
  assert.equal(validateExampleAddress('https://media.example/library'), '')
  assert.match(validateExampleAddress('https://real-provider.test/playlist'), /reserved \.example/)
  assert.match(validateExampleAddress('https://user:secret@media.example'), /Credentials/)
  assert.match(validateExampleAddress('https://media.example/?token=secret'), /Credentials/)
})

test('navigating back cannot add a simulated import twice', () => {
  const first = addFixtureOnce([], 'fixture-live-tv')
  assert.deepEqual(first, ['fixture-live-tv'])
  assert.equal(addFixtureOnce(first, 'fixture-live-tv'), first)
})

test('TV directional focus chooses the nearest forward control and wraps at an edge', () => {
  const rects = [
    { left: 0, top: 0, width: 80, height: 60 },
    { left: 100, top: 0, width: 80, height: 60 },
    { left: 0, top: 100, width: 80, height: 60 },
    { left: 100, top: 100, width: 80, height: 60 },
  ]
  assert.equal(directionalFocusIndex(rects, 0, 'ArrowRight'), 1)
  assert.equal(directionalFocusIndex(rects, 1, 'ArrowRight'), 0)
  assert.equal(directionalFocusIndex(rects, 0, 'ArrowUp'), 2)
  assert.equal(directionalFocusIndex(rects, 2, 'ArrowDown'), 0)
})

test('TV directional focus returns no target for invalid keys or a single control', () => {
  const rect = [{ left: 0, top: 0, width: 80, height: 60 }]
  assert.equal(directionalFocusIndex(rect, 0, 'Enter'), -1)
  assert.equal(directionalFocusIndex(rect, 0, 'ArrowRight'), -1)
})
