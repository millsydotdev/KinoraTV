import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useProfiles, isProfileStoreMutationAllowed } from './profiles'
import { DEFAULT_SUBTITLE_APPEARANCE, readSubtitleAppearance, writeSubtitleAppearance, subtitleAppearanceStorageEvent,
  isSubtitleAppearanceStorageKey, type SubtitleAppearance, type SubtitleAppearanceRead } from '../lib/subtitleAppearance'

const unavailable: SubtitleAppearanceRead = {status:'unavailable'}
const read = (profileId: string): SubtitleAppearanceRead => {
  try { return readSubtitleAppearance(localStorage,profileId) } catch { return unavailable }
}
export function useSubtitleAppearance(profileId: string) {
  const {getProfileOwnershipSnapshot} = useProfiles()
  const admitted = getProfileOwnershipSnapshot()
  const owner = admitted?.profileId === profileId ? JSON.stringify(admitted) : null
  const currentOwner = () => {
    const live = getProfileOwnershipSnapshot()
    return owner !== null && live?.profileId === profileId && JSON.stringify(live) === owner && isProfileStoreMutationAllowed()
  }
  const [state,setState] = useState(() => ({ owner, receipt: owner === null ? unavailable : read(profileId), error:false }))
  const latest = useRef(state)
  const alive = useRef(false)
  const publish = (receipt: SubtitleAppearanceRead,error=false) => {
    if (!alive.current || !currentOwner()) return
    const next = {owner,receipt,error}
    latest.current=next
    setState(next)
  }
  useLayoutEffect(() => {
    alive.current=true
    const next = {owner,receipt:currentOwner() ? read(profileId) : unavailable,error:false}
    latest.current=next
    setState(next)
    return () => { alive.current=false }
  }, [owner,profileId])
  const retry = () => { if(currentOwner())publish(read(profileId)) }
  useEffect(() => {
    const onStorage=(event:StorageEvent)=>{if(isSubtitleAppearanceStorageKey(event.key,profileId))retry()}
    const onReceipt=(event:Event)=>{if((event as CustomEvent).detail?.profileId===profileId)retry()}
    window.addEventListener('storage',onStorage)
    window.addEventListener(subtitleAppearanceStorageEvent,onReceipt)
    return () => {window.removeEventListener('storage',onStorage);window.removeEventListener(subtitleAppearanceStorageEvent,onReceipt)}
  }, [owner,profileId])
  const commit = (change: Partial<SubtitleAppearance>): boolean => {
    if (!alive.current || !currentOwner() || latest.current.owner!==owner || latest.current.error || latest.current.receipt.status!=='ready') return false
    const before=latest.current.receipt
    let next: SubtitleAppearanceRead
    try {next=writeSubtitleAppearance(localStorage,profileId,before,{...before.value,...change},currentOwner)} catch { next=unavailable }
    if(!currentOwner())return false
    if(next.status!=='ready'){
      // Keep the last confirmed display and disable subsequent edits until
      // the owner explicitly reloads the current durable record.
      publish(before,true)
      return false
    }
    publish(next)
    if(next.raw!==before.raw)window.dispatchEvent(new CustomEvent(subtitleAppearanceStorageEvent,{detail:{profileId}}))
    return true
  }
  const receipt=state.owner===owner&&owner!==null?state.receipt:unavailable
  const error=state.owner===owner&&state.error
  return {appearance:receipt.status==='ready'?receipt.value:DEFAULT_SUBTITLE_APPEARANCE,
    available:receipt.status==='ready'&&!error,
    error:error?'Could not save subtitle appearance or confirm the storage outcome. The last confirmed appearance is shown. Reload subtitle appearance before trying again.'
      :receipt.status==='unavailable'?'Subtitle appearance could not be read. Defaults are shown, not saved. Reload subtitle appearance to retry.':null,
    legacyNotice:receipt.status==='ready'&&receipt.raw===null&&receipt.legacyPresent
      ? 'Earlier subtitle appearance was shared by profiles and has no verified owner. Choose your colour and opacity again for this profile. Earlier settings were kept.' : null,
    commit,retry}
}
