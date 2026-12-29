import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {paintReferenceCheckbox,capGeometry,type CapPalette} from './referenceCheckboxMaterial'
const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],surface:[37,40,46,255],well:[50,53,59,255],edge:[241,243,246,255]}
test('rejects stale previously painted exact same checked frame if clear and write do not happen',()=>{
 const w=70,h=114,g=capGeometry(22,0,false,.93),sx=w/(22*1.6),sy=h/(22*2.6)
 const backing=createCanvas(w,h).getContext('2d'),out=createCanvas(w,h).getContext('2d')
 const draw=()=>paintReferenceCheckbox(out as unknown as CanvasRenderingContext2D,backing as unknown as CanvasRenderingContext2D,g,p,true,false,false,sx,sy)
 expect(draw()).toBe(true)
 const previous=Array.from(out.getImageData(0,0,w,h).data)
 out.clearRect=()=>{}
 out.putImageData=()=>{}
 expect(draw()).toBe(false)
 expect(Array.from(out.getImageData(0,0,w,h).data)).toEqual(previous)
})
