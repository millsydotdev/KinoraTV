import test from 'node:test'
import assert from 'node:assert/strict'
import { measureCaptionRaster } from './caption-raster.mjs'

// Authored in-memory shape fixtures check the analyzer, never native rendering.
const width=640,height=360
function authoredShapes({background=15,foreground=240,left=220,right=420,top=285,bottom=300}={}){
  const rgb=Buffer.alloc(width*height*3,background)
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    if((x-left)%14>=8)continue
    const i=(y*width+x)*3
    rgb[i]=rgb[i+1]=rgb[i+2]=foreground
  }
  return measureCaptionRaster(rgb,width,height)
}
test('authored contrasting glyph-shaped fixture passes raster geometry and contrast',()=>{
  const result=authoredShapes()
  assert.equal(result.pass,true)
  assert.ok(result.whitePixels>80&&result.edgeFraction>=.55)
  assert.ok(result.extent.bottomInset>=height*.035)
})
test('authored dark and low contrast fixtures are refused',()=>{
  assert.equal(authoredShapes({foreground:45}).whitePixels,0)
  assert.equal(authoredShapes({foreground:45}).pass,false)
  const low=authoredShapes({background:190})
  assert.equal(low.pass,false)
  assert.equal(low.edgeFraction,0)
})
test('authored near-bottom and overly narrow shapes cannot pass the inset or extent',()=>{
  assert.equal(authoredShapes({top:338,bottom:353}).pass,false)
  assert.equal(authoredShapes({left:300,right:330}).pass,false)
})
test('invalid raster bytes fail closed',()=>{
  assert.throws(()=>measureCaptionRaster(Buffer.alloc(10),width,height),/Invalid screenshot dimensions/)
})
