import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {drawRangeMaterial,type RangePalette} from './prismRangeSliderMaterial'
import {localOpticalPixelsMatch,presentLocalOpticalFrame} from './localOpticalFramebuffer'
// The test only uses unorm8 reads and three-argument writes; no alteration of
// native overload declarations or assertion that a fault is a real browser.
type NativeImage={width:number;height:number;data:Uint8ClampedArray}
type NativeUnorm={getImageData:(x:number,y:number,w:number,h:number)=>NativeImage;putImageData:(image:NativeImage,x:number,y:number)=>void}
function faultCanvas(width:number,height:number){
 const ctx=createCanvas(width,height).getContext('2d'),wire=ctx as unknown as NativeUnorm
 const read=wire.getImageData.bind(wire),put=wire.putImageData.bind(wire),points=new Set<number>()
 let fault=false
 wire.getImageData=(x,y,w,h)=>{if(w===1&&h===1)points.add((y*width+x)*4);return read(x,y,w,h)}
 wire.putImageData=(img,x,y)=>{
   if(fault){const data=img.data;for(let i=0;i<data.length;i+=4)if(!points.has(i))data.fill(0,i,i+4)}
   put(img,x,y)
 }
 return {ctx,enableFault:()=>{fault=true},coverage:()=>read(0,0,width,height).data.filter((v,i)=>i%4===3&&v>0).length}
}
const rangePalette:RangePalette={rail:[44,44,48,200],fill:[34,145,250,255],cap:[255,255,255,255],edge:[220,220,225,255]}
test.each([1,2])('real Range DPR %i refuses a mutation that writes only the two previously witnessed pixels',scale=>{
 const c=faultCanvas(280*scale,112*scale)
 const draw=()=>drawRangeMaterial(c.ctx as unknown as CanvasRenderingContext2D,scale,{x:30,y:50,width:220,height:12},rangePalette,.5,false,{x:140,y:56,width:50,height:26,hold:1,blur:2})
 expect(draw()).toBe(true);expect(c.coverage()).toBeGreaterThan(1000*scale*scale)
 c.enableFault();expect(draw()).toBe(false);expect(c.coverage()).toBe(2)
})
test('native straight-alpha round trip admits exact coverage and legitimate quantization but rejects every declared channel fault',()=>{
 const width=256,height=256,ctx=createCanvas(width,height).getContext('2d'),wire=ctx as unknown as NativeUnorm
 const read=wire.getImageData.bind(wire),put=wire.putImageData.bind(wire)
 const canvas=ctx as unknown as CanvasRenderingContext2D
 // Exhaust every possible red byte against every alpha; vary green/blue too.
 const create=()=>{
   const img=canvas.createImageData(width,height),data=img.data
   for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set([x,255-x,(x*17)%256,y],(y*width+x)*4)
   return img
 }
 const witness=(200*width+200)*4,centerX=128,centerY=128
 const present=()=>{ctx.clearRect(0,0,width,height);return presentLocalOpticalFrame(canvas,create(),witness,centerX,centerY,65_536)}
 expect(present()).toBe(true)
 const expected=create().data,actual=read(0,0,width,height).data
 expect(localOpticalPixelsMatch(expected,actual)).toBe(true)
 expect(actual.filter((value,index)=>index%4===3&&value>0).length).toBe(65_280)
 expect(Array.from(actual.slice(0,4))).toEqual([0,0,0,0]) // transparent bytes are physically zero
 const opaque=(255*width+25)*4,half=(128*width+77)*4,transparent=15*4
 for(const fault of ['opaque-rgb','coverage-alpha','half-rgb','extra-coverage'] as const){
   wire.putImageData=(image,x,y)=>{
     const data=image.data
     if(fault==='opaque-rgb')data[opaque]=26 // exact opaque channel must not tolerate even 1
     if(fault==='coverage-alpha')data[opaque+3]=254
     if(fault==='half-rgb')data[half]=107 // same alpha, invalid premultiplied colour
     if(fault==='extra-coverage')data[transparent+3]=1
     put(image,x,y)
   }
   expect(present()).toBe(false)
 }
 wire.putImageData=put;expect(present()).toBe(true)
})
