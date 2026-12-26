import test from 'node:test'
import assert from 'node:assert/strict'
import { measureCaptionRaster } from './caption-raster.mjs'

// Authored in-memory shape fixtures check the analyzer, never native rendering.
const width=640,height=360
function authoredShapes({background=15,foreground=240,left=220,right=420,top=285,bottom=300,specks=[]}={}){
  const rgb=Buffer.alloc(width*height*3,background)
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    if((x-left)%14>=8)continue
    const i=(y*width+x)*3
    rgb[i]=rgb[i+1]=rgb[i+2]=foreground
  }
  for(const [x,y,r,g,b] of specks){const i=(y*width+x)*3;rgb[i]=r;rgb[i+1]=g;rgb[i+2]=b}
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
test('one remote chromatic resampling speck is excluded without changing genuine glyph geometry or contrast',()=>{
  const baseline=authoredShapes()
  const result=authoredShapes({specks:[[320,250,225,228,236]]})
  assert.equal(result.pass,true)
  assert.equal(result.rawWhitePixels,baseline.whitePixels+1)
  assert.equal(result.whitePixels,baseline.whitePixels)
  assert.equal(result.isolatedWhitePixels,1)
  assert.deepEqual(result.ignoredIsolatedWhitePixel,{x:320,y:250,rgb:[225,228,236]})
  assert.deepEqual(result.extent,baseline.extent)
  assert.equal(result.edgeFraction,baseline.edgeFraction)
})
test('multiple remote specks, a connected cluster or a neutral white pixel are not excused',()=>{
  const cases=[
    [[320,250,225,228,236],[350,250,225,228,236]],
    [[320,250,225,228,236],[321,250,225,228,236]],
    [[320,250,240,240,240]],
  ]
  for(const specks of cases){
    const result=authoredShapes({specks})
    assert.equal(result.pass,false)
    assert.equal(result.ignoredIsolatedWhitePixel,null)
    assert.equal(result.rawWhitePixels,result.whitePixels)
    assert.ok(result.extent.height>height*.12)
  }
})
test('fixture speck filtering cannot rescue true excessive glyph height, unsafe inset or low contrast',()=>{
  for(const shape of [{top:270,bottom:327},{top:338,bottom:353},{background:190}]){
    const result=authoredShapes({...shape,specks:[[320,250,225,228,236]]})
    assert.equal(result.pass,false)
    assert.ok(result.ignoredIsolatedWhitePixel)
  }
})
test('invalid raster bytes fail closed',()=>{
  assert.throws(()=>measureCaptionRaster(Buffer.alloc(10),width,height),/Invalid screenshot dimensions/)
})
