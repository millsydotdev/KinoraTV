import { describe,it,expect } from 'vitest'
import type { Recording } from './native'
import { recordingCaptureFeedback, captureActionEligible, recheckRecordingCapture, sameRecordingLogicalOwner } from './recordingCaptureFeedback'
const start: Recording = {
  id:'same', channelId:'source-a-channel', channelName:'Authored', channelLogo:null, programmeId:'programme',
  title:'Authored title', description:null, startTime:200,endTime:300,durationSecs:0,
  scheduledCapture:true,paddingStartMins:0,paddingEndMins:0,status:'recording',errorMessage:null,
  filePath:null,fileSizeBytes:0,isProtected:false,seriesRuleId:null,createdAt:100,
}
const stopped: Recording = {...start,status:'completed',filePath:'/authored/playlist.m3u8',fileSizeBytes:100,durationSecs:15}
describe('exact recording capture feedback',()=>{
  it.each([undefined,[],[stopped,stopped],[{...stopped,createdAt:101}],[{...stopped,channelId:'source-b-channel'}],[{...stopped,programmeId:'other'}],[start]])('refuses absent, ambiguous, stale or conflicting readback %s',rows=>{
    expect(recordingCaptureFeedback(start,'stop',{acknowledged:stopped,readback:rows})).toMatchObject({status:'unconfirmed'})
  })
  it('refuses wrong acknowledgements even when actual current state looks complete',()=>{
    expect(recordingCaptureFeedback(start,'stop',{acknowledged:{...stopped,createdAt:101},readback:[stopped]})).toMatchObject({status:'unconfirmed'})
  })
  it('distinguishes confirmed saved capture, partial warning, missing media warning and failed',()=>{
    const outcome=(r:Recording)=>recordingCaptureFeedback(start,'stop',{acknowledged:r,readback:[r]})
    expect(outcome(stopped)).toMatchObject({status:'completed'})
    expect(outcome({...stopped,fileSizeBytes:0})).toMatchObject({status:'warning',message:expect.stringContaining('no saved media')})
    expect(outcome({...stopped,status:'failed',partialReason:'stopped_early'})).toMatchObject({status:'warning',message:expect.stringContaining('saved portion')})
    expect(outcome({...stopped,status:'failed',partialReason:'interrupted'})).toMatchObject({status:'failed'})
  })
  it('checks exact scheduled owner and unchanged consent geometry for cancellation',()=>{
    const scheduled:Recording={...start,status:'scheduled'}, cancelled:Recording={...scheduled,status:'cancelled'}
    expect(captureActionEligible(scheduled,scheduled,'cancel')).toBe(true)
    expect(captureActionEligible(scheduled,{...scheduled,paddingEndMins:1},'cancel')).toBe(false)
    expect(captureActionEligible(scheduled,start,'cancel')).toBe(false)
    expect(recordingCaptureFeedback(scheduled,'cancel',{acknowledged:cancelled,readback:[cancelled]})).toMatchObject({status:'completed'})
    expect(recordingCaptureFeedback(scheduled,'cancel',{acknowledged:{...cancelled,endTime:400},readback:[cancelled]})).toMatchObject({status:'unconfirmed'})
  })
  it('never treats a typed pending-finish projection as a durable terminal or retry authorization',()=>{
    const projected={...start,status:'failed' as const,finishPending:true,durationSecs:0,partialReason:null}
    expect(recordingCaptureFeedback(start,'stop',{acknowledged:projected,readback:[projected]})).toMatchObject({status:'unconfirmed'})
    expect(recheckRecordingCapture(start,'stop',[projected])).toMatchObject({retry:false,resolved:false,message:expect.stringContaining('not yet saved')})
    expect(captureActionEligible(start,{...start,finishPending:true},'stop')).toBe(false)
    expect(recheckRecordingCapture(projected,'stop',[{...projected,finishPending:false}])).toMatchObject({retry:false,resolved:true,message:expect.stringContaining('earlier request remains unconfirmed')})
    expect(recheckRecordingCapture(start,'stop',[{...projected,finishPending:'invalid' as unknown as boolean}])).toMatchObject({retry:false,resolved:false})
  })
  it('keeps first-segment progress as the same logical original but not the exact prior Stop command',()=>{
    const first={...start,captureStartedAt:210,filePath:'/authored/playlist.m3u8',durationSecs:2,fileSizeBytes:20}
    expect(sameRecordingLogicalOwner(start,first)).toBe(true)
    expect(captureActionEligible(start,first,'stop')).toBe(false)
    expect(recheckRecordingCapture(start,'stop',[first])).toMatchObject({retry:false,resolved:true,message:expect.stringContaining('earlier request remains unconfirmed')})
    expect(recheckRecordingCapture(first,'stop',[first])).toMatchObject({retry:true,resolved:true})
    const saved={...first,status:'failed' as const,partialReason:'interrupted' as const}
    expect(recordingCaptureFeedback(start,'stop',{acknowledged:saved,readback:[saved]})).toMatchObject({status:'unconfirmed'})
    expect(recheckRecordingCapture(start,'stop',[saved])).toMatchObject({retry:false,resolved:true,message:expect.stringContaining('earlier request remains unconfirmed')})
    for(const replacement of [{...first,createdAt:101},{...first,channelId:'source-b-channel'},{...first,captureStartedAt:220},{...first,filePath:'/other/playlist.m3u8'}]) {
      expect(recheckRecordingCapture(first,'stop',[replacement])).toMatchObject({retry:false,resolved:false})
    }
  })
  it('only permits explicit retry after a unique exact current actionable owner read',()=>{
    expect(recheckRecordingCapture(start,'stop',[start])).toMatchObject({retry:true})
    expect(recheckRecordingCapture(start,'stop',[stopped])).toMatchObject({retry:false,message:expect.stringContaining('earlier request remains unconfirmed')})
    expect(recheckRecordingCapture(start,'stop',[start,start])).toMatchObject({retry:false})
    expect(recheckRecordingCapture(start,'stop',undefined)).toMatchObject({retry:false})
  })
})
