import {describe,it,expect} from 'vitest'
import {opticalExteriorProfiles,opticalExteriorRim} from './prismOpticalSurfaceMath'
import {shadeSegmentPixel,type SegmentPalette} from './segmentedTabsMaterial'

describe('shared first-party exterior rim profiles',()=>{
  it('places the button and input crescent on the measured right edge',()=>{
    const buttonRight=opticalExteriorRim(.5,1,0,'button')
    const buttonLeft=opticalExteriorRim(.5,-1,0,'button')
    const inputRight=opticalExteriorRim(.5,1,0,'input')
    const inputLeft=opticalExteriorRim(.5,-1,0,'input')
    expect(buttonRight).toBeGreaterThan(95)
    expect(buttonRight).toBeGreaterThan(buttonLeft*8)
    expect(inputRight).toBeGreaterThan(65)
    expect(inputRight).toBeGreaterThan(inputLeft*8)
  })
  it('keeps card and panel light at the upper contour, not the lateral edge',()=>{
    expect(opticalExteriorRim(.5,0,-1,'card')).toBeGreaterThan(opticalExteriorRim(.5,1,0,'card')*2)
    expect(opticalExteriorRim(.5,0,-1,'panel')).toBeGreaterThan(opticalExteriorRim(.5,0,1,'panel')*5)
  })
  it('uses separate narrow measured bands and has finite short falloff',()=>{
    expect(opticalExteriorProfiles.checkbox.width).toBeGreaterThan(opticalExteriorProfiles.button.width)
    expect(opticalExteriorRim(0,1,0,'button')).toBeGreaterThan(opticalExteriorRim(4,1,0,'button')*50)
    expect(opticalExteriorRim(-1,1,0,'button')).toBe(0)
    expect(opticalExteriorRim(Number.NaN,1,0,'button')).toBe(0)
  })
  it('keeps the checkbox exterior band distinct from the input crescent',()=>{
    expect(opticalExteriorProfiles.checkbox.width).toBeGreaterThan(opticalExteriorProfiles.input.width)
  })
})

describe('segmented tab outer rim and selected inset role',()=>{
  const palette:SegmentPalette={track:[44,48,56,255],lens:[105,112,124,255],edge:[230,235,245,255],selectedInset:true}
  const source={width:80,height:40,data:new Uint8ClampedArray(80*40*4)}
  for(let i=0;i<source.data.length;i+=4){source.data[i]=44;source.data[i+1]=48;source.data[i+2]=56;source.data[i+3]=255}
  it('keeps the selected capsule below track luminance instead of raising it',()=>{
    const px=40,py=20,lens={left:20,top:4,width:40,height:32}
    const selected=shadeSegmentPixel(source,px,py,1,1,lens,palette,.8,false)
    const trackL=44*.2126+48*.7152+56*.0722
    const selectedL=selected[0]*.2126+selected[1]*.7152+selected[2]*.0722
    expect(selectedL).toBeLessThan(trackL-10)
  })
})
