import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {drawRangeMaterial,type RangePalette} from './prismRangeSliderMaterial'
const palette:RangePalette={rail:[44,44,48,200],fill:[34,145,250,255],cap:[255,255,255,255],edge:[220,220,225,255]}
const rail={x:30,y:50,width:220,height:12}
const lens={x:140,y:56,width:50,height:26,hold:1,blur:2,opacity:.94,strength:.61,saturation:1.28}
test.each([1,2])('real DPR %i backing detects dropped source fill and final write, then recovers exactly',(scale)=>{
 const ctx=createCanvas(280*scale,112*scale).getContext('2d')
 const draw=()=>drawRangeMaterial(ctx as unknown as CanvasRenderingContext2D,scale,rail,palette,.5,false,lens)
 expect(draw()).toBe(true)
 const prior=Array.from(ctx.getImageData(0,0,280*scale,112*scale).data)
 const fill=ctx.fillRect.bind(ctx),put=ctx.putImageData.bind(ctx)
 ctx.fillRect=()=>{}
 expect(draw()).toBe(false)
 ctx.fillRect=fill;ctx.putImageData=()=>{}
 expect(draw()).toBe(false)
 expect(ctx.getImageData(0,0,280*scale,112*scale).data.every(v=>v===0)).toBe(true)
 ctx.putImageData=put;expect(draw()).toBe(true)
 expect(Array.from(ctx.getImageData(0,0,280*scale,112*scale).data)).toEqual(prior)
})
