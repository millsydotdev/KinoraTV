import { describe, expect, it } from 'vitest'
import { playSourceLayerProps } from './playSourceOpticalFace'

describe('stock Play comparison layer', () => {
  it('matches the pinned clear GlassButton demo inputs and leaves press/rim defaults to GlassLayer', () => {
    const props = playSourceLayerProps('.kp-lab-optical-stage')
    expect(props).toEqual({
      material: 'clear',
      surface: 'liquid',
      tint: 0,
      backdrop: '.kp-lab-optical-stage',
    })
    expect(props).not.toHaveProperty('blur')
    expect(props).not.toHaveProperty('optics')
    expect(props).not.toHaveProperty('flash')
    expect(props).not.toHaveProperty('swell')
    expect(props).not.toHaveProperty('fixedPressLift')
  })
})
