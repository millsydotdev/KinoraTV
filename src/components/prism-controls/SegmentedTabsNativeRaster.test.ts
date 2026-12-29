import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {drawSegmentMaterial,type SegmentPalette} from './segmentedTabsMaterial'
const palette:SegmentPalette={track:[30,30,36,200],lens:[43,43,48,120],edge:[255,255,255,255]}
test('actual local and external cap raster refuses stale previous frame if clear/write do not happen',()=>{
 const width=120,height=40,rect={left:40,top:4,width:64,height:32}
 const out=createCanvas(width,height).getContext('2d'),background=createCanvas(width,height).getContext('2d')
 background.fillStyle='#25282e';background.fillRect(0,0,width,height);background.fillStyle='#a0b0c0';background.fillRect(55,0,2,height)
 const scene=background.getImageData(0,0,width,height) as unknown as ImageData
 const draw=(external?:ImageData)=>drawSegmentMaterial(out as unknown as CanvasRenderingContext2D,1,1,width,height,20,palette,rect,.8,external)
 expect(draw()).toBe(true)
 const clear=out.clearRect.bind(out),put=out.putImageData.bind(out),previous=Array.from(out.getImageData(0,0,width,height).data)
 out.clearRect=()=>{};out.putImageData=()=>{}
 expect(draw()).toBe(false);expect(Array.from(out.getImageData(0,0,width,height).data)).toEqual(previous)
 out.clearRect=clear;out.putImageData=put
 expect(draw(scene)).toBe(true)
 const previousExternal=Array.from(out.getImageData(0,0,width,height).data)
 out.clearRect=()=>{};out.putImageData=()=>{}
 expect(draw(scene)).toBe(false);expect(Array.from(out.getImageData(0,0,width,height).data)).toEqual(previousExternal)
})
