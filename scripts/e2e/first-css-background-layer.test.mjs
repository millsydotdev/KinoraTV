import assert from 'node:assert/strict'
import test from 'node:test'
import { firstCssBackgroundLayer } from './first-css-background-layer.mjs'

test('extracts the first background layer across nested CSS commas', () => {
  const css = 'linear-gradient(90deg, rgb(1 2 3 / .66) calc(100% - 8px), transparent 100%), linear-gradient(0deg, rgb(4 5 6), transparent), url("/art.png")'
  assert.equal(firstCssBackgroundLayer(css), 'linear-gradient(90deg, rgb(1 2 3 / .66) calc(100% - 8px), transparent 100%)')
})
