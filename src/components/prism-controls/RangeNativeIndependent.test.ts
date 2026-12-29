import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {drawRangeMaterial,type RangePalette} from './prismRangeSliderMaterial'
const palette:RangePalette={rail:[44,44,48,200],fill:[34,145,250,255],cap:[255,255,255,255],edge:[220,220,225,255]}
const rail={x:30,y:50,width:220,height:12}
const lens=(x:number)=>({x,y:56,width:50,height:26,hold:0,blur:2,opacity:.94,strength:.73})
test('no-op clear cannot present a replacement slider with stale previous cap pixels',()=>{
 const ctx=createCanvas(280,112).getContext('2d')
 const draw=(x:number,fraction:number)=>drawRangeMaterial(ctx as unknown as CanvasRenderingContext2D,1,rail,palette,fraction,false,lens(x))
 expect(draw(60,.1)).toBe(true)
 const old=Array.from(ctx.getImageData(60,45,1,1).data);expect(old[3]).toBeGreaterThan(0)
 ctx.clearRect=()=>{}
 const accepted=draw(220,.9)
 const stale=Array.from(ctx.getImageData(60,45,1,1).data)
 console.log({accepted,old,stale})
 expect(accepted).toBe(false)
})
