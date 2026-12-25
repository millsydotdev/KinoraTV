// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { OwnedStalkerSourceReceipt } from './native'
import { publishOwnedStalkerVod, retireOwnedStalkerVod } from './stalker'
import { useOwnedStalkerVodItems } from './useOwnedStalkerVodItems'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const receipt=(owner:string,publication:number):OwnedStalkerSourceReceipt=>({
  source:{id:owner,name:owner,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:[]},
  catalogue:{ownerId:owner,publication,name:owner,genres:[],channels:[],
    vod:[{id:'7',name:'Same title',hasPoster:true,year:null,categoryId:null}]}
})

it('recovers publication and retirement between render and passive subscription for distinct same-ID owners',async()=>{
  const a='pl-snapshot-a',b='pl-snapshot-b'
  const host=document.body.appendChild(document.createElement('div'))
  const root=createRoot(host)
  const Probe=()=> <>{useOwnedStalkerVodItems().map(row=><span key={row.id}>{row.poster}</span>)}</>
  function PublishDuringCommit(){
    useLayoutEffect(()=>{
      publishOwnedStalkerVod(receipt(a,1))
      publishOwnedStalkerVod(receipt(b,2))
    },[])
    return null
  }
  try{
    await act(async()=>root.render(<><Probe/><PublishDuringCommit/></>))
    expect(Array.from(host.querySelectorAll('span'),el=>el.textContent)).toEqual([
      'stalker-art://'+a+'/1/poster/7','stalker-art://'+b+'/2/poster/7'])
    await act(async()=>{publishOwnedStalkerVod(receipt(a,3));retireOwnedStalkerVod(b)})
    expect(Array.from(host.querySelectorAll('span'),el=>el.textContent)).toEqual(['stalker-art://'+a+'/3/poster/7'])
    await act(async()=>{retireOwnedStalkerVod(a)})
    expect(host.querySelector('span')).toBeNull()
  } finally{
    await act(async()=>{root.unmount();retireOwnedStalkerVod(a);retireOwnedStalkerVod(b)})
    host.remove()
  }
})
