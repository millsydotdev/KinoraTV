import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sampleInkPair} from './setup-ink-differential.mjs'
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

test('the third restored normal crop must be byte-identical through glyphs and guard',()=>{
 const data=fixture()
 data.write(data.restored,2,2,[244,245,245])
 const result=sampleInkPair(data)
 assert.equal(result.restoredDrift,1);assert.equal(result.valid,false)
})
