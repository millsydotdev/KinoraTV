import { useCallback, useState, useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { Art, type RenderedArtwork } from './ui'
import { admitMetadataPersonPortraitUrl, currentNativeCreditPublication, currentNativePersonPortraitForCredit, isCurrentNativePersonPortrait, loadMetadataConfig, type ExternalProviderId, type MetadataPersonCredit } from '../data/metadataProviders'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import {inNativeShell,loadNativePersonPortrait,type NativePersonPortraitOwner} from '../lib/native'
import {createEmbeddedCoverAdmission} from '../lib/embeddedCoverAdmission'
import './PersonCreditList.css'

// Separate portrait pool: do not consume native audio cover reservations.
// The shared proven queue admits a single browse IPC, bounds retained URI
// payloads and wakes current rows after an offscreen lease is released.
const portraitAdmission=createEmbeddedCoverAdmission(2,13,64*1024*1024,0)
let portraitTicket=0

type LegacyCredit = { name: string; role: MetadataPersonCredit['role'] }
type Credit = LegacyCredit & { provider?: MetadataPersonCredit['provider']; personId?: number; portraitUrl?: string;portraitOwner?:NativePersonPortraitOwner }
type CreditTitleIdentity = { title: string; year?: number; imdbId?: string }

/** Do not grant a person image to a merely similar title or remake. */
export function matchesCreditTitleOwner(identity: CreditTitleIdentity, details: CreditTitleIdentity | null | undefined): boolean {
  if (!details) return false
  if (identity.imdbId) return /^tt\d+$/.test(identity.imdbId) && details.imdbId === identity.imdbId
  const normalize = (title: string) => title.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
  return typeof details.title === 'string' && Boolean(identity.title.trim()) &&
    identity.year !== undefined && details.year === identity.year && normalize(details.title) === normalize(identity.title)
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2048
}
function validRole(value: unknown): value is MetadataPersonCredit['role'] {
  return value === 'Cast' || value === 'Director'
}
function readCredits(people: unknown, legacy: LegacyCredit[], provider?: ExternalProviderId,titleKind?:'movie'|'series',titleId?:number): Credit[] {
  const config = loadMetadataConfig()
  const eligible = provider === 'tmdb' ? config.tmdbEnabled === true && Boolean(config.tmdbApiKey?.trim())
    : provider === 'tvmaze' ? config.tvmazeEnabled === true : false
  const result: Credit[] = []
  const ids = new Set<string>()
  const knownNames = new Set<string>()
  for (const row of Array.isArray(people) ? people : []) {
    if (!eligible || !row || typeof row !== 'object') continue
    const p = row as Partial<MetadataPersonCredit>
    if ((p.provider !== 'tmdb' && p.provider !== 'tvmaze') || p.provider !== provider ||
      typeof p.personId !== 'number' || !Number.isSafeInteger(p.personId) || p.personId <= 0 ||
      !validName(p.name) || !validRole(p.role)) continue
    const name = p.name.trim(), key = JSON.stringify([p.provider,p.personId,p.role])
    if (ids.has(key)) continue
    ids.add(key)
    knownNames.add(JSON.stringify([name,p.role]))
    const portraitUrl=admitMetadataPersonPortraitUrl(p.provider,p.portraitUrl)
    const binding=p.portraitOwner
    const portraitOwner=binding&&binding.provider===p.provider&&binding.personId===p.personId&&binding.role===p.role&&
      binding.titleKind===titleKind&&binding.titleId===titleId&&binding.portraitUrl===portraitUrl&&isCurrentNativePersonPortrait(binding)?binding:
        titleKind&&titleId?currentNativePersonPortraitForCredit(p as MetadataPersonCredit,titleKind,titleId):undefined
    result.push({name,role:p.role,provider:p.provider,personId:p.personId,
      portraitUrl:inNativeShell()?undefined:portraitUrl,portraitOwner:inNativeShell()?portraitOwner:undefined})
  }
  for (const entry of legacy) {
    if (!validName(entry.name) || !validRole(entry.role)) continue
    const name = entry.name.trim(), key = JSON.stringify([name,entry.role])
    if (knownNames.has(key)) continue
    knownNames.add(key)
    result.push({name,role:entry.role})
  }
  return result
}

function PersonPortrait({ credit, owner }: { credit: Credit; owner: string }) {
  const nativeOwner=credit.portraitOwner
  const anchor=useRef<HTMLSpanElement|null>(null)
  const [visible,setVisible]=useState(false)
  useEffect(()=>{
    if(!nativeOwner)return
    const row=anchor.current?.closest('.person-credit-link')
    if(!row)return
    let intersecting=false,focused=row.contains(document.activeElement)
    const update=()=>setVisible(intersecting||focused)
    const focus=()=>{focused=true;update()}
    const blur=(e:Event)=>{focused=row.contains((e as FocusEvent).relatedTarget as Node|null);update()}
    row.addEventListener('focusin',focus);row.addEventListener('focusout',blur)
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
      intersecting=entries.some(entry=>entry.target===row&&entry.isIntersecting&&entry.intersectionRatio>0);update()
    }):null
    observer?.observe(row);update()
    return()=>{observer?.disconnect();row.removeEventListener('focusin',focus);row.removeEventListener('focusout',blur)}
  },[Boolean(nativeOwner)])
  const sourceKey=JSON.stringify([owner,nativeOwner,credit.portraitUrl,nativeOwner?visible:true])
  // A→B→A, exit/re-entry and different credit roles cannot reuse an in-flight
  // authorization by URL (even for the same person photo).
  const request=useMemo(()=>({key:sourceKey,ticket:++portraitTicket}),[sourceKey])
  const [receipt,setReceipt]=useState<{request:typeof request;dataUrl:string|null}>()
  const [decoded,setDecoded]=useState<{request:typeof request;url:string;state:'pending'|'portrait'|'unavailable'}>()
  useEffect(()=>{
    setReceipt(undefined);setDecoded(undefined)
    if(!nativeOwner||!visible)return
    let active=true,release=()=>{},cancelWait=()=>{},cancelEviction=()=>{}
    const obtain=()=>{
      if(!active||!isCurrentNativePersonPortrait(nativeOwner))return
      const lease=portraitAdmission.acquire(JSON.stringify([request.key,request.ticket]),async()=>{
        if(!active||!isCurrentNativePersonPortrait(nativeOwner))return null
        const result=await loadNativePersonPortrait(nativeOwner)
        return active&&isCurrentNativePersonPortrait(nativeOwner)?result?.dataUrl??null:null
      },'browse')
      release=lease.release
      let retired=false
      const awaitCapacity=(needed:number)=>{
        if(retired||!active)return
        retired=true;cancelEviction();lease.release();setReceipt(undefined);setDecoded(undefined)
        cancelWait=portraitAdmission.waitForCapacity('browse',needed,obtain)
      }
      cancelEviction=lease.onEviction(()=>awaitCapacity(lease.capacityNeeded()))
      void lease.promise.then(dataUrl=>{
        if(!active||retired||!isCurrentNativePersonPortrait(nativeOwner))return
        const needed=lease.capacityNeeded()
        if(needed>=0)awaitCapacity(needed)
        else setReceipt({request,dataUrl})
      })
    }
    obtain()
    return()=>{active=false;cancelWait();cancelEviction();release()}
  },[request])
  const source=nativeOwner?(visible&&receipt?.request===request&&isCurrentNativePersonPortrait(nativeOwner)?receipt.dataUrl:null):credit.portraitUrl
  const checking=Boolean(nativeOwner&&receipt?.request!==request)
  const state=source?(decoded?.request===request&&decoded.url===source?decoded.state:'pending'):checking?'pending':'unavailable'
  const observe = useCallback((report: RenderedArtwork) => {
    if(!source||(nativeOwner&&!isCurrentNativePersonPortrait(nativeOwner)))return
    const next=report.status==='loaded'&&report.sourceUrl===source&&report.width>0&&report.height>report.width?'portrait':
      report.status==='unavailable'||report.status==='loaded'?'unavailable':'pending'
    setDecoded({request,url:source,state:next})
  },[request,source])
  const creditLabel = credit.provider === 'tmdb' ? 'TMDB' : credit.provider === 'tvmaze' ? 'TVmaze' : ''
  const identity = JSON.stringify([owner,credit.provider,credit.personId,credit.role,credit.portraitUrl,credit.portraitOwner?.artworkKey])
  return <>
    <span ref={anchor} className="person-credit-portrait" data-portrait-state={state} aria-hidden="true">
      {source && <Art src={source} contentId={nativeOwner?undefined:`person:${identity}`} alt="" fitMode="contain" fallbackIcon="user" onArtworkState={observe} className="person-credit-art" />}
      {state !== 'portrait' && <span className="person-credit-neutral"><Icon name="user" size={26} /></span>}
    </span>
    {state === 'portrait' && <span className="person-credit-attribution faint">Portrait: {creditLabel}</span>}
  </>
}

/** The existing links perform a name search, not a provider-person navigation. */
export function PersonCreditList({ owner, provider, people, legacy = [], onNavigate,titleKind,titleId }: {
  owner: string
  provider?: ExternalProviderId
  titleKind?:'movie'|'series'
  titleId?:number
  people?: MetadataPersonCredit[]
  legacy?: LegacyCredit[]
  onNavigate?: () => void
}) {
  useArtworkRegistryRevision()
  const [,refresh]=useState(0)
  useEffect(()=>{const update=()=>refresh(v=>v+1);window.addEventListener('kinora:metadata-person-portrait-changed',update);return()=>window.removeEventListener('kinora:metadata-person-portrait-changed',update)},[])
  const current=currentNativeCreditPublication(people,provider,titleKind,titleId)
  const credits = readCredits(current?.people??people,current?.legacy??legacy,provider,titleKind,titleId)
  if (credits.length === 0) return null
  return <ul className="person-credit-list">
    {credits.map(credit => {
      const key=JSON.stringify([owner,credit.provider,credit.personId ?? credit.name,credit.role,credit.portraitUrl,credit.portraitOwner?.artworkKey])
      return <li key={key} className="person-credit-item">
        <Link to={`/search?q=${encodeURIComponent(credit.name)}`} onClick={onNavigate}
          className="card person-credit-link material-surface" data-material-surface="mediaCard"
          title={`Search for titles involving ${credit.name}`}>
          <PersonPortrait key={key} credit={credit} owner={owner}/>
          <span className="person-credit-label">
            <strong>{credit.name}</strong>
            <span className="faint">{credit.role}</span>
            <span className="sr-only">Search titles by name</span>
          </span>
          <Icon name="search" size={15} />
        </Link>
      </li>
    })}
  </ul>
}
