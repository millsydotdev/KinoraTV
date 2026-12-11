import { describe, expect, it } from 'vitest'
import { bundledEditorialStill } from './bundledEditorialStill'

describe('bundledEditorialStill', () => {
  it('permits a root-level bundled sample still', () => {
    expect(bundledEditorialStill('/art/low-orbit.jpg')).toBe('/art/low-orbit.jpg')
  })

  it('does not infer a backdrop from provider URLs, other art classes, or missing art', () => {
    for (const src of ['https://example.test/art/low-orbit.jpg', '/art/poster/low-orbit.jpg', '/art/title.png', '/art/../../poster.jpg', '', null, undefined]) {
      expect(bundledEditorialStill(src)).toBeUndefined()
    }
  })
})
