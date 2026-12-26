import test from 'node:test'
import assert from 'node:assert/strict'
import {typedCapacity,validateCapacityUi,verifyCapacityAgreement} from './download-capacity-receipt.mjs'
const policy='Saved files stay on this device until you delete them. Low space never automatically deletes saved downloads.'
const unavailable={current:true,visible:true,statusCount:1,role:'status',status:'unavailable',text:policy+' Download space couldn’t be checked.',
  availableBytes:null,totalBytes:null,availableText:[],warningCount:0,refreshCount:1,refreshEnabled:true}
const available={...unavailable,status:'available',text:policy+' 2.00 GB available for downloads',availableBytes:String(2*1024**3),totalBytes:String(4*1024**3),
  availableText:['2.00 GB available for downloads']}
test('typed UI receipt and separately sampled actual native capacity remain exact without assuming static free bytes',()=>{
  assert.deepEqual(validateCapacityUi(unavailable),{status:'unavailable'})
  assert.equal(verifyCapacityAgreement(available,{status:'available',availableBytes:2*1024**3-1024,totalBytes:4*1024**3}).visible.availableBytes,2*1024**3)
  const zero={...available,availableBytes:'0',availableText:['0 B available for downloads'],warningCount:1}
  assert.equal(validateCapacityUi(zero).availableBytes,0)
  assert.deepEqual(typedCapacity({status:'unsupported'}),{status:'unsupported'})
  assert.equal(typedCapacity({status:'available',availableBytes:8,totalBytes:4}),null)
})
test('reject stale owner, hidden or ambiguous status, counterfeit text/bytes, unavailable mistaken as zero, and wrong filesystem',()=>{
  for(const ui of [
    {...available,current:false},{...available,visible:false},{...available,statusCount:2},{...available,role:'presentation'},
    {...available,availableText:['0 B available for downloads']},{...available,availableBytes:'2.2'},
    {...available,warningCount:1},{...unavailable,availableBytes:'0'},{...unavailable,warningCount:1},{...unavailable,refreshEnabled:false},
  ])assert.throws(()=>validateCapacityUi(ui))
  assert.throws(()=>verifyCapacityAgreement(unavailable,{status:'available',availableBytes:1,totalBytes:4*1024**3}))
  assert.throws(()=>verifyCapacityAgreement(available,{status:'unavailable'}))
  assert.throws(()=>verifyCapacityAgreement(available,{status:'available',availableBytes:1,totalBytes:5*1024**3}))
})
