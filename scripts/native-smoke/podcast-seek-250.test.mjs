import test from 'node:test'
import assert from 'node:assert/strict'
import {validateManualSeekGesture} from './podcast-seek-250.mjs'

const baseline={positionMs:2400,isFinished:false,updatedAt:'2026-12-26T00:00:00.000Z'}
const after={positionMs:15000,isFinished:false,updatedAt:'2026-12-26T00:00:02.000Z'}
const input={type:'input',trusted:true,value:15}
const seeked={type:'seeked',trusted:true,time:15,seeking:false,paused:true,ended:false,error:null}
const write={type:'write',before:baseline,after,readbackMatches:true,siblingsUnchanged:true}
const trace=(...events)=>events.map((e,i)=>({n:i+1,sameOwner:true,...e}))
const options={minTarget:10,maxTarget:20}
test('exact native seek receipt admits only an actual post-seeked checkpoint',()=>{
 const proof=validateManualSeekGesture(trace(input,{type:'seeking',trusted:true,time:2.4},seeked,write),baseline,options)
 assert.equal(proof.checkpoint.positionMs,15000);assert.equal(proof.seekedSequence,3);assert.equal(proof.writeSequence,4)
})
test('historical early 2-second checkpoint, untrusted/wrong landing, foreign owner and duplicate write cannot pass',()=>{
 const bad=[
  trace(input,{...write,after:{...after,positionMs:2000}},seeked),
  trace(input,{...seeked,trusted:false},write),
  trace(input,{...seeked,time:14.8},write),
  trace(input,{...seeked,sameOwner:false},write),
  trace(input,seeked,{...write,readbackMatches:false}),
  trace(input,seeked,{...write,before:{...baseline,positionMs:2000}}),
  trace(input,seeked,{...write,after:{...after,positionMs:14900}}),
  trace(input,seeked,write,write),
 ]
 for(const rows of bad)assert.throws(()=>validateManualSeekGesture(rows,baseline,options))
})
