import { useLayoutEffect, useRef, useState } from 'react'

/** Guide row objects can be replaced by the receipt itself. Only the exact
 * committed ordered raw-member scope, calendar window and actor retire a retry. */
export function guideRetryScopeKey(actor:string,days:readonly number[],ids:readonly string[]):string{
  return JSON.stringify([actor,days,ids])
}

export function useGuideRetryScope(key:string){
  const owner=useRef<symbol|null>(null)
  const [pending,setPending]=useState(false)
  useLayoutEffect(()=>{
    owner.current=null
    setPending(false)
    return ()=>{owner.current=null}
  },[key])
  const retire=()=>{owner.current=null;setPending(false)}
  const start=()=>{
    if(owner.current!==null)return null
    const ticket=Symbol('guide-retry');owner.current=ticket;setPending(true);return ticket
  }
  const current=(ticket:symbol)=>owner.current===ticket
  const finish=(ticket:symbol)=>{if(current(ticket)){owner.current=null;setPending(false)}}
  return {pending,retire,start,current,finish}
}
