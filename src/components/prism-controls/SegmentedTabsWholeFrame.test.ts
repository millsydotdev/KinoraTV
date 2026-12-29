import {test,expect} from 'vitest'
import {createCanvas} from '@napi-rs/canvas'
import {drawSegmentMaterial,type SegmentPalette} from './segmentedTabsMaterial'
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
const segmentPalette:SegmentPalette={track:[30,30,36,200],lens:[43,43,48,120],edge:[255,255,255,255]}
test.each([1,2])('real Segments DPR %i refuses a mutation that writes only the two previously witnessed pixels',scale=>{
 const c=faultCanvas(120*scale,40*scale)
 const draw=()=>drawSegmentMaterial(c.ctx as unknown as CanvasRenderingContext2D,scale,scale,120,40,20,segmentPalette,{left:40,top:4,width:64,height:32},.8)
 expect(draw()).toBe(true);expect(c.coverage()).toBeGreaterThan(1000*scale*scale)
 c.enableFault();expect(draw()).toBe(false);expect(c.coverage()).toBe(2)
})

test('local Tabs rim is composed after the lens loop; owned-scene mode leaves the outer contour to its one optical owner',()=>{
 const width=80,height=28,lens={left:38,top:2,width:40,height:24},palette:SegmentPalette={track:[30,30,36,255],lens:[43,43,48,120],edge:[255,255,255,255]}
 const local=createCanvas(width,height).getContext('2d')
 expect(drawSegmentMaterial(local as unknown as CanvasRenderingContext2D,1,1,width,height,14,palette,lens,.8)).toBe(true)
 const edge=local.getImageData(78,14,1,1).data
 expect(edge[0]).toBeGreaterThan(palette.track[0]+5)
 const external=createCanvas(width,height).getContext('2d')
 external.fillStyle='#34353b';external.fillRect(0,0,width,height)
 external.fillStyle='#ffffff';external.fillRect(78,13,1,3)
 const output=createCanvas(width,height).getContext('2d'),scene=external.getImageData(0,0,width,height) as unknown as ImageData
 expect(drawSegmentMaterial(output as unknown as CanvasRenderingContext2D,1,1,width,height,14,palette,lens,.8,scene)).toBe(true)
 expect(output.getImageData(78,14,1,1).data[3]).toBe(0)
})
