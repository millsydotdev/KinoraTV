import test from 'node:test'
import assert from 'node:assert/strict'
import { addFixtureOnce, buildEasyPath, validateExampleAddress } from '../src/flow.mjs'

test('the guided path includes only selected interests and requested household/accessibility branches', () => {
  assert.deepEqual(buildEasyPath({ interests: ['live-tv'], household: false, accessibility: false }), [
    'interests', 'source:live-tv', 'review',
  ])
  assert.deepEqual(buildEasyPath({ interests: ['books', 'films'], household: true, accessibility: true }), [
    'interests', 'source:films', 'source:books', 'household', 'accessibility', 'review',
  ])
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
