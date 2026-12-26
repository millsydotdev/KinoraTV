import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useProfileFeedbackOwner } from './useProfileFeedbackOwner'
import { useProfiles } from '../state/profiles'
import { getClipboardHostFlight, subscribeClipboardHost, tryAcquireClipboardHost, releaseClipboardHost, writeClipboardText } from './clipboard'

/** Context menus close after selection; that is not cancellation. Keep the
 * exact item/route and live profile admission until the actual host result.
 * Only the currently open menu subscribes to another surface's busy state.
 */
export function useMenuClipboardAction(scope: string, menuOpen: boolean) {
  const captureOwner = useProfileFeedbackOwner()
  const profiles=useProfiles()
  const profileId=profiles.activeProfile.id,createdAt=profiles.activeProfile.createdAt
  const epoch=profiles.getProfileOwnershipSnapshot()?.epoch??null
  const admitted=profiles.isProfileOwnershipCurrent()
  const generation = useMemo(()=>Symbol('clipboard-menu-owner'),[scope,profileId,createdAt,epoch,admitted])
  const current = useRef<symbol|null>(null)
  useLayoutEffect(()=>{
    current.current=generation
    return ()=>{if(current.current===generation)current.current=null}
  },[generation])
  const subscribe=useCallback((listener:()=>void)=>menuOpen?subscribeClipboardHost(listener):()=>{},[menuOpen])
  const snapshot=useCallback(()=>menuOpen?getClipboardHostFlight():null,[menuOpen])
  const busy=!!useSyncExternalStore(subscribe,snapshot,()=>null)
  const copy=useCallback(async(text:string,onStarted:()=>void,onOutcome:(success:boolean)=>void)=>{
    const owner=captureOwner()
    const isCurrent=()=>{
      if(!admitted||current.current!==generation||!owner())return false
      const latest=profiles.getProfileOwnershipSnapshot()
      return profiles.activeProfile.id===profileId&&profiles.activeProfile.createdAt===createdAt&&
        (epoch===null?latest===null:latest?.profileId===profileId&&latest.epoch===epoch)
    }
    if(!text||!isCurrent())return
    const lease=tryAcquireClipboardHost('copy')
    if(!lease)return
    try{
      if(!isCurrent())return
      const outcome=writeClipboardText(text,lease)
      try{if(isCurrent())onStarted()}catch{/* Never retire an admitted host call early. */}
      const success=await outcome
      if(isCurrent())onOutcome(success)
    }finally{releaseClipboardHost(lease)}
  },[captureOwner,generation,profiles,profileId,createdAt,epoch,admitted])
  return {busy,copy}
}
