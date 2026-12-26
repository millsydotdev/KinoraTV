import assert from 'node:assert/strict'
import {formatBytes} from '../../src/lib/downloader.ts'

export function typedCapacity(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  if(value.status==='unavailable'||value.status==='unsupported'){
    return Object.keys(value).length===1?{status:value.status}:null
  }
  if(value.status!=='available'||Object.keys(value).sort().join(',')!=='availableBytes,status,totalBytes'||
    !Number.isSafeInteger(value.availableBytes)||!Number.isSafeInteger(value.totalBytes)||
    value.availableBytes<0||value.totalBytes<=0||value.availableBytes>value.totalBytes)return null
  return {status:'available',availableBytes:value.availableBytes,totalBytes:value.totalBytes}
}

export function validateCapacityUi(ui) {
  assert.ok(ui?.current&&ui.visible&&ui.statusCount===1&&ui.role==='status','Exact current visible Downloads storage status is required')
  assert.ok(['checking','available','unavailable','unsupported'].includes(ui.status),'Unknown Downloads storage status')
  assert.ok(ui.text.includes('Low space never automatically deletes saved downloads.'),'Actual retention policy must remain visible')
  if(ui.status==='available'){
    assert.match(ui.availableBytes,/^(0|[1-9]\d*)$/)
    assert.match(ui.totalBytes,/^[1-9]\d*$/)
    const cap=typedCapacity({status:'available',availableBytes:Number(ui.availableBytes),totalBytes:Number(ui.totalBytes)})
    assert.ok(cap,'Actual available UI bytes must be valid')
    assert.deepEqual(ui.availableText,[formatBytes(cap.availableBytes)+' available for downloads'])
    assert.equal(ui.warningCount,cap.availableBytes<512*1024*1024?1:0)
    assert.ok(ui.refreshCount===1&&ui.refreshEnabled,'Actual Refresh must remain available')
    return cap
  }
  assert.equal(ui.availableBytes,null,'No stale or invented available bytes')
  assert.equal(ui.totalBytes,null,'No stale or invented total bytes')
  assert.deepEqual(ui.availableText,[])
  assert.equal(ui.warningCount,0,'An unavailable probe is not a low-storage reading')
  if(ui.status==='checking'){
    assert.ok(ui.text.includes('Checking available download space…')&&ui.refreshCount===1&&!ui.refreshEnabled)
  }else if(ui.status==='unavailable'){
    assert.ok(ui.text.includes('Download space couldn’t be checked.')&&ui.refreshCount===1&&ui.refreshEnabled)
  }else{
    assert.ok(ui.text.includes('Space reporting isn’t supported in this version of Kinora.')&&ui.refreshCount===0)
  }
  return {status:ui.status}
}

export function verifyCapacityAgreement(ui,native) {
  const visible=validateCapacityUi(ui),actual=typedCapacity(native)
  assert.equal(visible.status,'available','Actual manager must display available capacity')
  assert.equal(actual?.status,'available','Same-process native capacity must be available')
  // Availability can legitimately change between two actual probes. The
  // app-owned filesystem total and the rendered UI's own numeric receipt
  // must agree; never fake an equality by writing native bytes to the DOM.
  assert.equal(visible.totalBytes,actual.totalBytes,'Actual visible and same-process native filesystem totals differ')
  return {visible,native:actual}
}
