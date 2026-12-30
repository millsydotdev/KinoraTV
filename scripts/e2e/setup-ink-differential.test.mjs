import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pairedInkCrop,sampleInkPair,settleInkFrames} from './setup-ink-differential.mjs'
function fixture(backing=[23,25,28],ink=[245,245,245]){
 const width=8,height=8,inner={x:1,y:1,w:6,h:6}
 const hidden=Array.from({length:width*height},()=>[...backing,255]).flat()
 const normal=hidden.slice()
 const write=(data,x,y,rgb)=>data.splice((y*width+x)*4,3,...rgb)
 // The measured white glyph occupies the majority of the target: a
 // dominant-colour histogram would incorrectly report white backing.
 for(let y=1;y<=6;y++)for(let x=1;x<=6;x++)if(x<=4)write(normal,x,y,ink)
 return{normal,hidden,restored:normal.slice(),width,height,inner,ink,write}
}
test('white ink dominates the original crop but exact paired dark backing passes',()=>{
 const result=sampleInkPair(fixture())
 assert.equal(result.valid,true)
 assert.equal(result.core,24)
 assert.ok(result.contrast>=4.5)
})
test('dark actual ink on light backing also passes',()=>{
 const result=sampleInkPair(fixture([255,255,255],[20,20,20]))
 assert.equal(result.valid,true);assert.ok(result.contrast>=4.5)
})
test('even one core glyph over low contrast backing fails the same 4.5 gate',()=>{
 const data=fixture();data.write(data.hidden,2,2,[220,220,220])
 const result=sampleInkPair(data)
 assert.equal(result.valid,true);assert.ok(result.contrast<4.5)
 assert.deepEqual(result.worst.backing,[220,220,220])
})
test('unchanged paint cannot be accepted as actual ink',()=>{
 const data=fixture();data.normal=data.hidden.slice();data.restored=data.normal.slice()
 assert.equal(sampleInkPair(data).valid,false)
})
test('backing movement outside target or implausible changed pixel invalidates evidence',()=>{
 const data=fixture();data.write(data.hidden,0,0,[100,100,100])
 assert.equal(sampleInkPair(data).guardChanged,1);assert.equal(sampleInkPair(data).valid,false)
 const another=fixture();another.write(another.normal,6,6,[230,20,70])
 assert.equal(sampleInkPair(another).invalidBlend,1);assert.equal(sampleInkPair(another).valid,false)
})

test('captured Chromium subpixel text fringe is accepted only at its observed left edge',()=>{
 const data=fixture([23,15,8],[245,245,245])
 // One interior glyph pixel and one exact captured-style LCD fringe pixel.
 data.write(data.normal,1,2,[245,245,245])
 data.write(data.normal,0,2,[23,15,30])
 data.restored=data.normal.slice()
 const result=sampleInkPair({...data,subpixelText:true})
 assert.equal(result.subpixelFringe,1)
 assert.equal(result.guardChanged,0)
 assert.equal(result.invalidBlend,0)
 assert.equal(result.valid,true)

 // A changed cell outside that observed one-pixel horizontal footprint is
 // still guard failure, even when its color exactly matches the intended ink.
 const outside={...data,normal:data.normal.slice(),restored:data.normal.slice()}
 outside.write(outside.normal,0,0,outside.ink);outside.restored=outside.normal.slice()
 assert.equal(sampleInkPair({...outside,subpixelText:true}).guardChanged,1)
 assert.equal(sampleInkPair({...outside,subpixelText:true}).valid,false)

 // The captured case proves only a left-edge fringe. The right edge remains
 // in the ordinary guard until an independent capture establishes otherwise.
 const right={...data,normal:data.normal.slice(),restored:data.normal.slice()}
 right.write(right.normal,right.inner.x+right.inner.w,2,[23,15,30]);right.restored=right.normal.slice()
 assert.equal(sampleInkPair({...right,subpixelText:true}).guardChanged,1)
 assert.equal(sampleInkPair({...right,subpixelText:true}).valid,false)

 // A wrong-hue sample within the footprint is not text coverage.
 const wrongHue={...data,normal:data.normal.slice(),restored:data.normal.slice()}
 wrongHue.write(wrongHue.normal,0,2,[22,15,30]);wrongHue.restored=wrongHue.normal.slice()
 assert.equal(sampleInkPair({...wrongHue,subpixelText:true}).guardChanged,1)
 assert.equal(sampleInkPair({...wrongHue,subpixelText:true}).valid,false)
})

test('the third restored normal crop must be byte-identical through glyphs and guard',()=>{
 const data=fixture()
 data.write(data.restored,2,2,[244,245,245])
 const result=sampleInkPair(data)
 assert.equal(result.restoredDrift,1);assert.equal(result.valid,false)
})


test('fractional DOM box includes the intersecting unit cells and keeps two full outer guard cells',()=>{
 const rect={x:132.421875,y:100.65625,w:17.640625,h:12.234375}
 assert.deepEqual(pairedInkCrop(rect,320,640,true),{x:130,y:98,w:23,h:17,inner:{x:2,y:2,w:19,h:13}})
 assert.deepEqual(pairedInkCrop(rect,320,640,false),{x:131,y:99,w:21,h:15,inner:{x:2,y:2,w:17,h:11}})
 // The two hosted outliers occupied the left partially covered cell, not
 // an actual wholly external guard cell. They remain subject to ink blend.
 const data=fixture();data.inner=pairedInkCrop({x:1.4,y:1.6,w:5,h:5},8,8,true).inner
 data.write(data.normal,1,1,[106,100,95]);data.write(data.hidden,1,1,[27,18,10]);data.restored=data.normal.slice()
 const result=sampleInkPair(data);assert.equal(result.guardChanged,0);assert.equal(result.invalidBlend,0);assert.equal(result.valid,true)
 // A matching-colour change wholly outside is STILL illegal. The guard
 // was moved outward around the entire measured cell mask, not discarded.
 data.write(data.normal,0,1,data.ink);data.restored=data.normal.slice()
 assert.equal(sampleInkPair(data).guardChanged,1);assert.equal(sampleInkPair(data).valid,false)
 data.write(data.normal,0,1,[23,25,28]);data.write(data.normal,1,1,[255,0,0]);data.restored=data.normal.slice()
 assert.equal(sampleInkPair(data).invalidBlend,1);assert.equal(sampleInkPair(data).valid,false)
})

test('integral boxes and viewport clipping retain precise geometry without extra padding',()=>{
 assert.deepEqual(pairedInkCrop({x:2,y:2,w:3,h:4},8,8,true),pairedInkCrop({x:2,y:2,w:3,h:4},8,8,false))
 assert.deepEqual(pairedInkCrop({x:-.5,y:1.5,w:3,h:2},8,8,true),{x:0,y:0,w:5,h:6,inner:{x:0,y:1,w:3,h:3}})
 assert.throws(()=>pairedInkCrop({x:9,y:1,w:2,h:2},8,8,true),/Empty/)
})

test('stable capture needs two consecutive identical frames and does not accept a drifting scene',async()=>{
 const pixels=(value)=>Uint8Array.of(0,value,0,255)
 const exact=(a,b)=>a.every((value,index)=>value===b[index])
 const sequence=[pixels(1),pixels(2),pixels(1),pixels(1)]
 let taken=0
 const settled=await settleInkFrames(async()=>sequence[taken++],exact)
 assert.equal(settled.stable,true);assert.equal(taken,4)
 assert.equal(settled.frames.length,4)
 let drift=0
 const rejected=await settleInkFrames(async()=>pixels(++drift),exact)
 assert.equal(rejected.stable,false);assert.equal(drift,5)
 assert.equal(rejected.frames.length,5)
})
