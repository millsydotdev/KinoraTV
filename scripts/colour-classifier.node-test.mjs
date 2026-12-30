import assert from 'node:assert/strict'
import test from 'node:test'
import { isColorDeclaration } from './colour-classifier.mjs'

test('ordinary CSS color declarations remain in the inventory', () => {
  assert.equal(isColorDeclaration('color', '#fff'), true)
  assert.equal(isColorDeclaration('background-color', 'rgb(0 0 0)'), true)
})

test('color-valued glass-blur custom properties remain in the inventory', () => {
  assert.equal(isColorDeclaration('--glass-blur-tint', '#fff'), true)
  assert.equal(isColorDeclaration('--glass-blur-tint', 'var(--accent)'), true)
})

test('recognized blur lengths are excluded as non-color declarations', () => {
  for (const value of ['0px', '0', '12px', '1.25rem', 'var(--material-blur-effective-global)', 'calc(var(--material-blur-effective-global) * .67)']) {
    assert.equal(isColorDeclaration('--glass-blur', value), false, value)
  }
})

test('unknown blur custom-property values remain visible to review', () => {
  for (const value of ['var(--unknown)', 'blur(4px)', 'none']) {
    assert.equal(isColorDeclaration('--glass-blur-tint', value), true, value)
  }
})
