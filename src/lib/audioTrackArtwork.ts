import { useEffect, useMemo, useReducer, useState, useRef } from 'react'
import { getCustomArtwork, type CustomArtworkType } from '../state/customArtwork'
import { embeddedCoverAdmission, type CoverPriority } from './embeddedCoverAdmission'
import { useLocalMedia } from '../state/localMedia'
import { kstreamOrigin, loadLocalEmbeddedCover, isNativeEmbeddedCoverOwnerId, type LocalMediaCatalogue, type LocalLibrary } from './native'
import type { AudioTrackState } from '../state/mediaLibrary'

const audioArtworkTypes: Partial<Record<NonNullable<AudioTrackState['mediaType']>, CustomArtworkType>> = {
  music: 'album-artwork',
  podcast: 'podcast-artwork',
  audiobook: 'audiobook-cover',
}

function ownerIndex<T extends {id:string}>(rows:readonly T[],cache:WeakMap<readonly T[],Map<string,T|null>>){
  let index=cache.get(rows)
  if(!index){index=new Map();for(const row of rows)index.set(row.id,index.has(row.id)?null:row);cache.set(rows,index)}
  return index
}
const musicIndex=new WeakMap<readonly NonNullable<LocalMediaCatalogue['music']>[number][],Map<string,NonNullable<LocalMediaCatalogue['music']>[number]|null>>()
const libraryIndex=new WeakMap<readonly LocalLibrary[],Map<string,LocalLibrary|null>>()
export function exactEmbeddedCoverOwner(track: AudioTrackState | null, catalogue: LocalMediaCatalogue, libraries: LocalLibrary[]) {
  if (track?.mediaType !== 'music' || !isNativeEmbeddedCoverOwnerId(track.id) ||
      track.streamUrl !== `${kstreamOrigin()}/local/${track.id}/stream`) return null
  const row = catalogue.music ? ownerIndex(catalogue.music,musicIndex).get(track.id) : null
  if(!row)return null
  const owner=ownerIndex(libraries,libraryIndex).get(row.libraryId)
  return row.streamUrl === track.streamUrl && row.format === 'flac' && row.embeddedCoverSha256 &&
    /^[a-f0-9]{64}$/.test(row.embeddedCoverSha256) && owner?.mediaType === 'music' && Array.isArray(owner.folders) && owner.folders.some(folder=>typeof folder==='string'&&folder.trim().length>0) ? row : null
}

/** Uses the exact stored audio identity even when the source did not supply an image. */
export function useAudioTrackArtwork(track: AudioTrackState | null, admitEmbedded=true, priority:CoverPriority='playback') {
  const local = useLocalMedia()
  const isLocal = track?.mediaType === 'music' && /^la_[A-Za-z0-9]{1,32}$/.test(track.id)
  const owner = admitEmbedded && local.catalogueStatus === 'ready' && local.catalogueHasReceipt && local.librariesStatus === 'ready'
    ? exactEmbeddedCoverOwner(track,local.catalogue,local.libraries) : null
  const coverKey = owner ? JSON.stringify([owner.id,owner.libraryId,owner.embeddedCoverSha256,local.catalogueRevision]) : ''
  const request = useMemo(() => ({key:coverKey}),[coverKey])
  const [cover,setCover] = useState<{request:{key:string};src:string|null}|null>(null)
  useEffect(() => {
    setCover(null)
    if (!owner?.embeddedCoverSha256 || !request.key) return
    let current = true
    let release=()=>{},cancelWait=()=>{},cancelEviction=()=>{}
    const obtain=()=>{
      if(!current)return
      const lease=embeddedCoverAdmission.acquire(request.key,()=>loadLocalEmbeddedCover(owner.id,owner.embeddedCoverSha256!),priority)
      release=lease.release
      let retired=false
      const awaitCapacity=(needed:number)=>{
        if(retired||!current)return
        retired=true;cancelEviction();lease.release();setCover(null)
        cancelWait=embeddedCoverAdmission.waitForCapacity(priority,needed,obtain)
      }
      cancelEviction=lease.onEviction(()=>awaitCapacity(lease.capacityNeeded()))
      void lease.promise.then(src=>{
        if(!current||retired)return
        const needed=lease.capacityNeeded()
        if(needed>=0)awaitCapacity(needed)
        else setCover({request,src})
      })
    }
    obtain()
    return () => {current=false;cancelWait();cancelEviction();release()}
  },[request,priority])
  const contentId = track ? `audio:${track.id}` : undefined
  const artworkType = track?.mediaType ? audioArtworkTypes[track.mediaType] : undefined
  const [revision, refresh] = useReducer((previous: number) => previous + 1, 0)

  useEffect(() => {
    if (!contentId || !artworkType) return
    window.addEventListener('kinora:custom-artwork-changed', refresh)
    // Also read any saved artwork hydrated between the initial render and this subscription.
    refresh()
    return () => window.removeEventListener('kinora:custom-artwork-changed', refresh)
  }, [contentId, artworkType])

  const assignment = useMemo(() => {
    if (!contentId || !artworkType) return undefined
    return getCustomArtwork(contentId, artworkType)
  }, [contentId, artworkType, revision])
  const custom = assignment?.dataUrl || ''
  const embedded = cover?.request === request ? cover.src || '' : ''
  // Saved/queued stale URLs are not an alternate local-track owner.
  const source = isLocal ? embedded : track?.artworkUrl || ''

  return {
    contentId,
    src: custom || source,
    candidateSrcs: custom && source ? [source] : [],
    embeddedSrc: embedded,
    imageKey: `${coverKey}:${contentId ?? ''}:${artworkType ?? ''}:${assignment?.updatedAt ?? 'auto'}`,
  }
}


// Browsing does not bulk-read offscreen 5 MiB covers. Keyboard focus is
// an admission signal too, and is the only fallback on older engines.
export function useVisibleCover(){
  const ref=useRef<HTMLSpanElement|null>(null)
  const [visible,setVisible]=useState(false)
  const [focusedState,setFocused]=useState(false)
  useEffect(()=>{
    const target=ref.current?.closest('.local-music-track-identity')?.parentElement ?? ref.current?.closest('.result') ?? ref.current
    if(!target)return
    let intersecting=false,focused=target.contains(document.activeElement)
    const update=()=>{setVisible(intersecting||focused);setFocused(focused)}
    const focus=()=>{focused=true;update()}
    const blur=(event:Event)=>{focused=target.contains((event as FocusEvent).relatedTarget as Node|null);update()}
    target.addEventListener('focusin',focus);target.addEventListener('focusout',blur)
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
      intersecting=entries.some(entry=>entry.target===target&&entry.isIntersecting&&entry.intersectionRatio>0);update()
    }):null
    observer?.observe(target);update()
    return()=>{observer?.disconnect();target.removeEventListener('focusin',focus);target.removeEventListener('focusout',blur)}
  },[])
  return {ref,visible,focused:focusedState}
}
