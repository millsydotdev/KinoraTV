/**
 * External Metadata Provider Integrations for Kinora.
 *
 * Implements a unified multi-provider metadata and artwork abstraction supporting:
 * - The Movie Database (TMDB): movies, TV series, posters, backdrops, logos, seasons, episode stills, cast/crew, external IDs.
 * - TVmaze: free public television database (no API key required) for series, backdrops, seasons, episodes, episode stills, broadcast info.
 * - TheTVDB v4: optional television/movie provider requiring user-supplied API key (and subscriber PIN where applicable).
 * - IMDb cross-provider identifier matching (lookup by tt-ID without scraping IMDb pages).
 *
 * Security and privacy guarantees:
 * - Strict opt-in control: external providers are disabled by default with zero outbound calls until enabled.
 * - API keys are stored in the encrypted Rust vault in native builds and never written to logs, errors, or screenshots.
 * - Privacy protection: only normalised titles and standard public external IDs are queried; never stream URLs or user identity.
 * - Token-bucket rate limiting and automatic fallback when a provider is unavailable, rate-limited, or unauthenticated.
 *
 * Strictly adheres to typography standard: zero em-dashes across all comments and text.
 */

import {
  clearMetadataCredentialsVault,
  fetchMetadata,
  inNativeShell,
  loadMetadataCredentialsVault,
  postMetadata,
  saveMetadataCredentialsVault,
  setNativeMetadataPortraitConsent,
  isNativePersonPortraitHandle,
  type NativePersonPortraitOwner,
  type MetadataCredentials as VaultCredentials,
} from '../lib/native'
import { canonicalizeTitle, scoreArtworkMatch } from './artworkMatch'
import type { ArtworkAspectRatio, ArtworkType } from './artworkEngine'
import { htmlToText } from '../lib/htmlText'

export type ExternalProviderId = 'tmdb' | 'tvmaze' | 'tvdb'
export type ArtworkSourcePreference = 'local-first' | 'metadata-first' | 'provider-first'
/** Canonical default only. Existing valid saved choices are deliberate
 * user overrides and are never overwritten by default selection. */
export const DEFAULT_ARTWORK_SOURCE_PREFERENCE:ArtworkSourcePreference='metadata-first'
export function getArtworkSourcePreference(value:unknown,fallback:ArtworkSourcePreference=DEFAULT_ARTWORK_SOURCE_PREFERENCE):ArtworkSourcePreference{
  return value==='metadata-first'||value==='local-first'||value==='provider-first'?value:fallback
}

export interface MetadataConfig {
  tmdbEnabled: boolean
  tmdbApiKey: string
  tvmazeEnabled: boolean
  tvdbEnabled?: boolean
  tvdbApiKey?: string
  tvdbPin?: string
  opensubtitlesApiKey?: string
  autoEnrichEpg: boolean
  preferHighResPosters: boolean
  language?: string
  movieProviderPriority?: Array<'tmdb' | 'tvdb'>
  seriesProviderPriority?: Array<'tmdb' | 'tvmaze' | 'tvdb'>
  artworkSourcePreference?: ArtworkSourcePreference
}

export const DEFAULT_METADATA_CONFIG: MetadataConfig = {
  tmdbEnabled: false,
  tmdbApiKey: '',
  tvmazeEnabled: false,
  tvdbEnabled: false,
  tvdbApiKey: '',
  tvdbPin: '',
  opensubtitlesApiKey: '',
  autoEnrichEpg: false,
  preferHighResPosters: true,
  language: 'en-US',
  movieProviderPriority: ['tmdb', 'tvdb'],
  seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
  artworkSourcePreference: DEFAULT_ARTWORK_SOURCE_PREFERENCE,
}

export interface ProviderCapabilities {
  movies: boolean
  series: boolean
  seasons: boolean
  episodes: boolean
  posters: boolean
  backdrops: boolean
  logos: boolean
  episodeStills: boolean
  externalIdLookup: boolean
  languageSupport: boolean
  requiresCredentials: boolean
  credentialKind: 'none' | 'api-key' | 'api-key-and-pin'
  licensingSummary: string
}

export interface ProviderDescriptor {
  id: ExternalProviderId
  name: string
  shortName: string
  description: string
  websiteUrl: string
  attributionText: string
  licensing: string
  privacyNote: string
  capabilities: ProviderCapabilities
}

export interface ProviderHealthStatus {
  provider: ExternalProviderId
  lastError?: string
  rateLimitedUntil?: number
  lastCheckedAt?: number
  lastOk?: boolean
}

const STORAGE_KEY = 'kinora.metadataConfig.v1'
let metadataProviderConfigRevision = 0
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY || event.key === null) metadataProviderConfigRevision += 1
  })
}
let memoryConfig: MetadataConfig | null = null
let vaultMemoryCreds: VaultCredentials | null = null
export type MetadataCredentialSaveStatus = 'unknown' | 'encrypted' | 'session-only' | 'failed'
let metadataCredentialSaveStatus: MetadataCredentialSaveStatus = 'unknown'
let metadataCredentialRevision = 0
let metadataCredentialWriteQueue = Promise.resolve()
// Native portrait authority is session-only. Persisted metadata may contain
// historical handles, but they cannot be reused across this publication ledger.
let portraitGeneration=0
let portraitConsent={tmdbEnabled:false,tvmazeEnabled:false}
let portraitConsentQueue=Promise.resolve()
let nativeMetadataHydration:Promise<void>|null=null
let nativeMetadataHydrationSettled=false
let nextNativeMetadataRetry=0
let portraitConsentChecked=false
let portraitConsentMismatch=false
// Live exact provider-result claims cannot survive serialization/cold restart.
type PortraitLegacyCredit={name:string;role:'Cast'|'Director'}
type PortraitWorkIdentity={title:string;year?:number;imdbId?:string}
type PortraitCreditPublication={people:MetadataPersonCredit[];legacy:PortraitLegacyCredit[];work:PortraitWorkIdentity}
function samePortraitWork(a:PortraitWorkIdentity,b:PortraitWorkIdentity):boolean{
  const ai=normalizeArtworkImdbId(a.imdbId),bi=normalizeArtworkImdbId(b.imdbId)
  if(ai||bi)return Boolean(ai&&bi&&ai===bi)
  const normalize=(title:string)=>title.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
  return typeof a.title==='string'&&typeof b.title==='string'&&Boolean(a.title.trim())&&Number.isInteger(a.year)&&a.year===b.year&&normalize(a.title)===normalize(b.title)
}
const portraitCreditPublications=new Map<string,PortraitCreditPublication>()
const portraitCreditListClaims=new WeakMap<MetadataPersonCredit[],{generation:number;key:string;work:PortraitWorkIdentity}>()
const portraitDetailFlights=new Map<string,Promise<unknown>>()
const portraitCreditClaims=new WeakMap<object,{generation:number;work:PortraitWorkIdentity;identity:Omit<NativePersonPortraitOwner,'artworkKey'>}>()
const portraitRequests=new Map<string,object>()
const portraitPublications=new Map<string,Map<string,NativePersonPortraitOwner>>()
const notifyPortraitChange=()=>{if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('kinora:metadata-person-portrait-changed'))}
function refreshNativePortraitConsent(enable:boolean):Promise<void>{
  if(!inNativeShell())return Promise.resolve()
  const generation=++portraitGeneration
  portraitConsent={tmdbEnabled:false,tvmazeEnabled:false};portraitConsentChecked=false;portraitConsentMismatch=false
  portraitPublications.clear();portraitRequests.clear();portraitCreditPublications.clear();portraitDetailFlights.clear()
  notifyPortraitChange()
  const snapshot=loadMetadataConfig()
  const desired={tmdbEnabled:enable&&snapshot.tmdbEnabled===true&&Boolean(snapshot.tmdbApiKey?.trim())&&metadataCredentialSaveStatus==='encrypted',
    tvmazeEnabled:enable&&snapshot.tvmazeEnabled===true}
  const work=portraitConsentQueue.then(async()=>{
    // Always retire on a queued disable; never apply an obsolete enable.
    if(enable&&generation!==portraitGeneration)return
    const receipt=await setNativeMetadataPortraitConsent(desired.tmdbEnabled,desired.tvmazeEnabled)
    if(generation===portraitGeneration&&receipt){portraitConsent=receipt;portraitConsentChecked=true;portraitConsentMismatch=receipt.tmdbEnabled!==desired.tmdbEnabled||receipt.tvmazeEnabled!==desired.tvmazeEnabled;notifyPortraitChange()}
  })
  portraitConsentQueue=work.catch(()=>undefined)
  return portraitConsentQueue
}
const portraitTitleKey=(provider:string,kind:string,id:number)=>JSON.stringify([provider,kind,id])
export function isCurrentNativePersonPortrait(owner:NativePersonPortraitOwner):boolean{
  const config=loadMetadataConfig()
  if(!inNativeShell()||!(owner.provider==='tmdb'?portraitConsent.tmdbEnabled&&config.tmdbEnabled&&Boolean(config.tmdbApiKey?.trim()):portraitConsent.tvmazeEnabled&&config.tvmazeEnabled))return false
  const stored=portraitPublications.get(portraitTitleKey(owner.provider,owner.titleKind,owner.titleId))?.get(owner.artworkKey)
  return Boolean(stored&&(['artworkKey','provider','titleKind','titleId','personId','role','portraitUrl'] as const).every(k=>stored[k]===owner[k]))
}
/** A live credit occurrence may recover only the currently settled native
 * handle for the same exact provider/title/person/role/photo. Never mint a
 * handle from a name, URL, cached legacy object or a retired consent epoch. */
export function currentNativePersonPortraitForCredit(credit:MetadataPersonCredit,titleKind:'movie'|'series',titleId:number):NativePersonPortraitOwner|undefined{
  const claim=portraitCreditClaims.get(credit)
  if(!claim||claim.generation!==portraitGeneration)return undefined
  const identity=claim.identity
  if(identity.provider!==credit.provider||identity.titleKind!==titleKind||identity.titleId!==titleId||
    identity.personId!==credit.personId||identity.role!==credit.role||identity.portraitUrl!==credit.portraitUrl)return undefined
  const key=portraitTitleKey(identity.provider,titleKind,titleId)
  const publication=portraitCreditPublications.get(key)
  if(!publication||!samePortraitWork(claim.work,publication.work))return undefined
  const current=portraitPublications.get(key)
  const matches=[...(current?.values()??[])].filter(owner=>owner.personId===identity.personId&&owner.role===identity.role&&owner.portraitUrl===identity.portraitUrl&&isCurrentNativePersonPortrait(owner))
  return matches.length===1?matches[0]:undefined
}
/** Current whole credit publication replaces stale people and legacy names,
 * including an explicit empty result, only for a live exact same-title claim. */
export function currentNativeCreditPublication(people:MetadataPersonCredit[]|undefined,provider:ExternalProviderId|undefined,kind:'movie'|'series'|undefined,id:number|undefined):PortraitCreditPublication|undefined{
  if(!inNativeShell()||!people||!provider||!kind||!id)return undefined
  const claim=portraitCreditListClaims.get(people),key=portraitTitleKey(provider,kind,id)
  const config=loadMetadataConfig()
  const permitted=provider==='tmdb'?portraitConsent.tmdbEnabled&&config.tmdbEnabled&&Boolean(config.tmdbApiKey?.trim()):provider==='tvmaze'&&portraitConsent.tvmazeEnabled&&config.tvmazeEnabled
  const publication=portraitCreditPublications.get(key)
  return permitted&&claim?.generation===portraitGeneration&&claim.key===key&&publication&&samePortraitWork(claim.work,publication.work)?publication:undefined
}
async function shareNativePersonTitleDetail<T extends {people?:MetadataPersonCredit[]}>(provider:'tmdb'|'tvmaze',kind:'movie'|'series',id:number,load:(expectedGeneration?:number,expectedLanguage?:string)=>Promise<T|null>):Promise<T|null>{
  if(!inNativeShell())return load()
  await hydrateMetadataCredentialsFromVault();await portraitConsentQueue
  const generation=portraitGeneration
  const language=provider==='tmdb'?nativePortraitLanguage():undefined
  const key=JSON.stringify([generation,provider,kind,id,language])
  const existing=portraitDetailFlights.get(key) as Promise<T|null>|undefined
  // Rich-series callers append their own season/episode results. Do not
  // share mutable detail objects, only the exact live credit list claim.
  const copy=(value:T|null):T|null=>value?{...structuredClone(value),people:value.people}:null
  if(existing)return copy(await existing)
  if(portraitDetailFlights.size>=128)return null
  const pending=load(generation,language)
  portraitDetailFlights.set(key,pending)
  try{return copy(await pending)}finally{if(portraitDetailFlights.get(key)===pending)portraitDetailFlights.delete(key)}
}
function nativePortraitLanguage():string{return (loadMetadataConfig().language||'en-US').trim().toLowerCase()}
async function capturePortraitGeneration(provider:string,kind:string,id:number,expectedGeneration?:number,expectedLanguage?:string):Promise<{generation:number;ticket:object}|null>{
  if(inNativeShell())await hydrateMetadataCredentialsFromVault()
  await portraitConsentQueue
  if((expectedGeneration!==undefined&&expectedGeneration!==portraitGeneration)||(expectedLanguage!==undefined&&expectedLanguage!==nativePortraitLanguage()))return null
  const ticket={}
  const key=portraitTitleKey(provider,kind,id)
  portraitRequests.delete(key);portraitRequests.set(key,ticket)
  // A new exact title read may retire its native handle before its response
  // reaches this renderer. Withhold the prior publication while it settles.
  const hadPeople=portraitCreditPublications.delete(key)
  if(portraitPublications.delete(key)||hadPeople)notifyPortraitChange()
  while(portraitRequests.size>128)portraitRequests.delete(portraitRequests.keys().next().value!)
  return {generation:portraitGeneration,ticket}
}
const providerHealth: Record<ExternalProviderId, ProviderHealthStatus> = {
  tmdb: { provider: 'tmdb' },
  tvmaze: { provider: 'tvmaze' },
  tvdb: { provider: 'tvdb' },
}

export function getProviderHealth(provider: ExternalProviderId): ProviderHealthStatus {
  return { ...providerHealth[provider] }
}

export function isProviderRateLimited(provider: ExternalProviderId): boolean {
  const until = providerHealth[provider].rateLimitedUntil
  return Boolean(until && Date.now() < until)
}

export function getMetadataCredentialSaveStatus(): MetadataCredentialSaveStatus {
  return metadataCredentialSaveStatus
}

function recordProviderStatus(
  provider: ExternalProviderId,
  ok: boolean,
  error?: string,
  rateLimitedMs?: number,
): void {
  providerHealth[provider] = {
    provider,
    lastCheckedAt: Date.now(),
    lastOk: ok,
    lastError: ok ? undefined : error,
    rateLimitedUntil: rateLimitedMs ? Date.now() + rateLimitedMs : ok ? undefined : providerHealth[provider].rateLimitedUntil,
  }
}

export function loadMetadataConfig(): MetadataConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MetadataConfig>
        const tmdbApiKey = vaultMemoryCreds !== null
          ? vaultMemoryCreds.tmdbApiKey
          : typeof parsed.tmdbApiKey === 'string'
            ? parsed.tmdbApiKey
            : ''
        // Credentials are not consent. Missing/corrupt/legacy truthy flags
        // must not silently re-enable a provider whose key still exists.
        const tmdbEnabled = parsed.tmdbEnabled === true
        const tvdbApiKey =
          vaultMemoryCreds !== null
            ? vaultMemoryCreds.tvdbApiKey
            : typeof parsed.tvdbApiKey === 'string'
              ? parsed.tvdbApiKey
              : ''
        const tvdbPin =
          vaultMemoryCreds !== null
            ? vaultMemoryCreds.tvdbPin
            : typeof parsed.tvdbPin === 'string'
              ? parsed.tvdbPin
              : ''
        const opensubtitlesApiKey =
          vaultMemoryCreds !== null
            ? vaultMemoryCreds.opensubtitlesApiKey
            : typeof parsed.opensubtitlesApiKey === 'string'
              ? parsed.opensubtitlesApiKey
              : ''
        return {
          tmdbEnabled,
          tmdbApiKey,
          tvmazeEnabled: parsed.tvmazeEnabled === true,
          tvdbEnabled: parsed.tvdbEnabled === true,
          tvdbApiKey,
          tvdbPin,
          opensubtitlesApiKey,
          autoEnrichEpg: Boolean(parsed.autoEnrichEpg),
          preferHighResPosters: parsed.preferHighResPosters !== false,
          language: typeof parsed.language === 'string' && parsed.language.trim() ? parsed.language.trim() : 'en-US',
          movieProviderPriority:
            Array.isArray(parsed.movieProviderPriority) && parsed.movieProviderPriority.length > 0
              ? (parsed.movieProviderPriority as Array<'tmdb' | 'tvdb'>)
              : ['tmdb', 'tvdb'],
          seriesProviderPriority:
            Array.isArray(parsed.seriesProviderPriority) && parsed.seriesProviderPriority.length > 0
              ? (parsed.seriesProviderPriority as Array<'tmdb' | 'tvmaze' | 'tvdb'>)
              : ['tmdb', 'tvmaze', 'tvdb'],
          artworkSourcePreference: getArtworkSourcePreference(parsed.artworkSourcePreference),
        }
      }
    } else if (memoryConfig) {
      return { ...DEFAULT_METADATA_CONFIG, ...memoryConfig, artworkSourcePreference:getArtworkSourcePreference(memoryConfig.artworkSourcePreference) }
    }
  } catch {
    // Fallback on corrupt or unavailable storage
  }
  if (vaultMemoryCreds !== null) {
    const tmdbApiKey = vaultMemoryCreds.tmdbApiKey
    return {
      ...DEFAULT_METADATA_CONFIG,
      tmdbApiKey,
      tmdbEnabled: false,
      tvdbApiKey: vaultMemoryCreds.tvdbApiKey,
      tvdbPin: vaultMemoryCreds.tvdbPin,
      opensubtitlesApiKey: vaultMemoryCreds.opensubtitlesApiKey,
    }
  }
  return { ...DEFAULT_METADATA_CONFIG }
}

export type MetadataPublicPreferences = Pick<MetadataConfig,
  'tmdbEnabled' | 'tvmazeEnabled' | 'tvdbEnabled' | 'autoEnrichEpg' |
  'preferHighResPosters' | 'language' | 'artworkSourcePreference'>

/** Update a single noncredential setting without touching vault ownership or stale peers. */
export function saveMetadataPublicPreference<K extends keyof MetadataPublicPreferences>(
  key: K, value: NonNullable<MetadataPublicPreferences[K]>,
): boolean {
  const booleanKeys = ['tmdbEnabled', 'tvmazeEnabled', 'tvdbEnabled', 'autoEnrichEpg', 'preferHighResPosters']
  if (booleanKeys.includes(key)) {
    if (typeof value !== 'boolean') return false
  } else if (key === 'language') {
    if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(value)) return false
  } else if (key === 'artworkSourcePreference') {
    if (!['local-first', 'metadata-first', 'provider-first'].includes(value as string)) return false
  } else {
    return false
  }
  let changed=true
  try {
    const old: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!old || typeof old !== 'object' || Array.isArray(old)) return false
    const settings = old as Record<string, unknown>
    if (['tmdbApiKey', 'tvdbApiKey', 'tvdbPin', 'opensubtitlesApiKey']
      .some(field => settings[field] != null && settings[field] !== '')) return false
    changed=settings[key]!==value
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, [key]: value }))
  } catch {
    return false
  }
  if (changed && (key === 'tmdbEnabled' || key === 'tvmazeEnabled' || key === 'tvdbEnabled' ||
    key === 'language' || key === 'preferHighResPosters')) {
    metadataProviderConfigRevision += 1
  }
  if(changed&&(key==='tmdbEnabled'||key==='tvmazeEnabled')){
    const retryHydration=nativeMetadataHydrationSettled&&(metadataCredentialSaveStatus==='failed'||!portraitConsentChecked||portraitConsentMismatch)
    void refreshNativePortraitConsent(false)
    if(retryHydration)void hydrateMetadataCredentialsFromVault(true)
    else void refreshNativePortraitConsent(true)
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed'))
  return true
}

/** Commit only this public preference. Credentials remain with the existing vault owner. */
export function saveSeriesProviderPriority(priority: NonNullable<MetadataConfig['seriesProviderPriority']>): boolean {
  const supported = ['tmdb', 'tvmaze', 'tvdb']
  if (priority.length !== supported.length || new Set(priority).size !== supported.length ||
      !priority.every(provider => supported.includes(provider))) return false
  try {
    const old: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!old || typeof old !== 'object' || Array.isArray(old)) return false
    const settings = old as Record<string, unknown>
    // An independent priority edit must not rewrite or clear unmigrated credential values.
    if (['tmdbApiKey', 'tvdbApiKey', 'tvdbPin', 'opensubtitlesApiKey']
      .some(key => settings[key] != null && settings[key] !== '')) return false
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, seriesProviderPriority: [...priority] }))
  } catch {
    return false
  }
  metadataProviderConfigRevision += 1
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed'))
  return true
}

export async function saveMetadataConfig(config: MetadataConfig): Promise<MetadataCredentialSaveStatus> {
  const normalized: MetadataConfig = {
    ...DEFAULT_METADATA_CONFIG,
    ...config,
    tmdbEnabled:config.tmdbEnabled===true,
    tvmazeEnabled:config.tvmazeEnabled===true,
    tvdbEnabled:config.tvdbEnabled===true,
    // Older callers can omit this optional property. Retain the current
    // valid stored choice rather than committing the new default over it.
    artworkSourcePreference:getArtworkSourcePreference(config.artworkSourcePreference,getArtworkSourcePreference(loadMetadataConfig().artworkSourcePreference)),
    tmdbApiKey: typeof config.tmdbApiKey === 'string' ? config.tmdbApiKey : '',
    tvdbApiKey: typeof config.tvdbApiKey === 'string' ? config.tvdbApiKey : '',
    tvdbPin: typeof config.tvdbPin === 'string' ? config.tvdbPin : '',
    opensubtitlesApiKey: typeof config.opensubtitlesApiKey === 'string' ? config.opensubtitlesApiKey : '',
  }

  const native = inNativeShell()
  const previousConfig=loadMetadataConfig()
  const portraitChanged=normalized.tmdbEnabled!==previousConfig.tmdbEnabled||normalized.tvmazeEnabled!==previousConfig.tvmazeEnabled||normalized.tmdbApiKey!==previousConfig.tmdbApiKey
  if(native&&portraitChanged)void refreshNativePortraitConsent(false)
  const credentials: VaultCredentials = {
    ...vaultMemoryCreds,
    tmdbApiKey: normalized.tmdbApiKey,
    tvdbApiKey: normalized.tvdbApiKey ?? '',
    tvdbPin: normalized.tvdbPin ?? '',
    opensubtitlesApiKey: normalized.opensubtitlesApiKey ?? '',
    traktProfiles: vaultMemoryCreds?.traktProfiles ?? {},
  }
  const previousCredentials = vaultMemoryCreds
  const providerSettingsChanged = normalized.tmdbEnabled !== previousConfig.tmdbEnabled ||
    normalized.tvmazeEnabled !== previousConfig.tvmazeEnabled || normalized.tvdbEnabled !== previousConfig.tvdbEnabled ||
    normalized.tmdbApiKey !== previousConfig.tmdbApiKey || normalized.tvdbApiKey !== previousConfig.tvdbApiKey || normalized.tvdbPin !== previousConfig.tvdbPin ||
    normalized.language !== previousConfig.language || normalized.preferHighResPosters !== previousConfig.preferHighResPosters ||
    normalized.seriesProviderPriority?.join(',') !== previousConfig.seriesProviderPriority?.join(',') ||
    normalized.movieProviderPriority?.join(',') !== previousConfig.movieProviderPriority?.join(',')
  const credentialsChanged = !previousCredentials || Object.keys(credentials).some((key) => credentials[key as keyof typeof credentials] !== previousCredentials[key as keyof typeof previousCredentials])
  vaultMemoryCreds = credentials
  const revision = credentialsChanged ? ++metadataCredentialRevision : metadataCredentialRevision

  let configSaved = true
  try {
    if (typeof localStorage !== 'undefined') {
      // In native shell, never store plaintext API credentials in localStorage; Rust vault owns them.
      const toPersist: MetadataConfig = { ...normalized, tmdbApiKey: '', tvdbApiKey: '', tvdbPin: '', opensubtitlesApiKey: '' }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersist))
    } else {
      memoryConfig = { ...normalized, tmdbApiKey: '', tvdbApiKey: '', tvdbPin: '', opensubtitlesApiKey: '' }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed'))
    }
  } catch {
    configSaved = false
  }
  if (configSaved && providerSettingsChanged) metadataProviderConfigRevision += 1

  if (!credentialsChanged) {if(native&&portraitChanged&&configSaved)await refreshNativePortraitConsent(true);return configSaved ? metadataCredentialSaveStatus : 'failed'}
  if (!native) {
    metadataCredentialSaveStatus = 'session-only'
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kinora:metadata-credential-status-changed'))
  } else {
    const write = metadataCredentialWriteQueue.then(() => saveMetadataCredentialsVault(credentials))
    metadataCredentialWriteQueue = write.then(() => undefined, () => undefined)
    const saved = await write
    if (revision === metadataCredentialRevision) metadataCredentialSaveStatus = saved ? 'encrypted' : 'failed'
    if (typeof window !== 'undefined' && revision === metadataCredentialRevision) window.dispatchEvent(new CustomEvent('kinora:metadata-credential-status-changed'))
    if(revision===metadataCredentialRevision&&saved&&configSaved){
      await refreshNativePortraitConsent(true)
      if(!nativeMetadataHydration){nativeMetadataHydration=Promise.resolve();nativeMetadataHydrationSettled=true;nextNativeMetadataRetry=Date.now()+30000}
    }
    return revision === metadataCredentialRevision
      ? (saved && configSaved ? 'encrypted' : 'failed')
      : metadataCredentialSaveStatus
  }
  if (revision === metadataCredentialRevision) metadataCredentialSaveStatus = 'session-only'
  return configSaved ? 'session-only' : 'failed'
}

/**
 * Loads encrypted metadata provider credentials from the native Rust vault on startup.
 * Automatically migrates any legacy plaintext key found in localStorage into the encrypted vault,
 * Browser credentials stay in memory; native credentials are stored in the Rust vault.
 */
export function hydrateMetadataCredentialsFromVault(explicitRetry=false):Promise<void>{
  if(!inNativeShell())return hydrateMetadataCredentialsImpl()
  // A missing/failed checked credential read must not permanently disable
  // retry. Ordinary keyless browse with valid native consent does not
  // repeatedly retire its working title publications merely to retry a vault.
  if(nativeMetadataHydration&&!nativeMetadataHydrationSettled)return nativeMetadataHydration
  const retry=explicitRetry&&(metadataCredentialSaveStatus==='failed'||!portraitConsentChecked||portraitConsentMismatch)
    || !portraitConsentChecked&&Date.now()>=nextNativeMetadataRetry
  if(nativeMetadataHydration&&!retry)return nativeMetadataHydration
  nativeMetadataHydrationSettled=false
  const task=hydrateMetadataCredentialsImpl().catch(()=>{
    metadataCredentialSaveStatus='failed';portraitConsentChecked=false
  }).finally(()=>{
    if(nativeMetadataHydration===task){nativeMetadataHydrationSettled=true;nextNativeMetadataRetry=Date.now()+30000}
  })
  nativeMetadataHydration=task
  return task
}
async function hydrateMetadataCredentialsImpl(): Promise<void> {
  const native = inNativeShell()
  const initialRevision = metadataCredentialRevision
  if(native)await refreshNativePortraitConsent(false)
  let vault: VaultCredentials | null = null
  if (native) {
    vault = await loadMetadataCredentialsVault()
    if (metadataCredentialRevision === initialRevision && vault) {
      vaultMemoryCreds = vault
      metadataCredentialSaveStatus = 'encrypted'
    } else if (metadataCredentialRevision === initialRevision && vault === null) {
      metadataCredentialSaveStatus = 'failed'
    }
  }

  // Replace plaintext configuration only after secure persistence is confirmed.
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MetadataConfig>
        const legacyTmdb = typeof parsed.tmdbApiKey === 'string' ? parsed.tmdbApiKey.trim() : ''
        const legacyTvdb = typeof parsed.tvdbApiKey === 'string' ? parsed.tvdbApiKey.trim() : ''
        const legacyPin = typeof parsed.tvdbPin === 'string' ? parsed.tvdbPin.trim() : ''
        const legacyOpenSubs = typeof parsed.opensubtitlesApiKey === 'string' ? parsed.opensubtitlesApiKey.trim() : ''
        const hasLegacy = Boolean(legacyTmdb || legacyTvdb || legacyPin || legacyOpenSubs)
        if (hasLegacy && metadataCredentialRevision === initialRevision) {
          const migrated: VaultCredentials = {
            tmdbApiKey: vaultMemoryCreds?.tmdbApiKey || legacyTmdb,
            tvdbApiKey: vaultMemoryCreds?.tvdbApiKey || legacyTvdb,
            tvdbPin: vaultMemoryCreds?.tvdbPin || legacyPin,
            opensubtitlesApiKey: vaultMemoryCreds?.opensubtitlesApiKey || legacyOpenSubs,
            traktProfiles: vaultMemoryCreds?.traktProfiles ?? {},
          }
          const addedLegacy = (!vaultMemoryCreds?.tmdbApiKey && legacyTmdb) ||
            (!vaultMemoryCreds?.tvdbApiKey && legacyTvdb) || (!vaultMemoryCreds?.tvdbPin && legacyPin) ||
            (!vaultMemoryCreds?.opensubtitlesApiKey && legacyOpenSubs)
          if (native && addedLegacy) {
            const write = metadataCredentialWriteQueue.then(() => saveMetadataCredentialsVault(migrated))
            metadataCredentialWriteQueue = write.then(() => undefined, () => undefined)
            const saved = await write
            if (!saved) {
              vaultMemoryCreds = migrated
              metadataCredentialSaveStatus = 'failed'
              return
            }
            vault = migrated
            vaultMemoryCreds = migrated
            metadataCredentialSaveStatus = 'encrypted'
          } else if (!native) {
            vaultMemoryCreds = migrated
            metadataCredentialSaveStatus = 'failed'
          }
        }
        if (native && vault === null) {
          // TVmaze needs no vault key. Checked TMDB remains denied.
          if(initialRevision===metadataCredentialRevision)await refreshNativePortraitConsent(true)
          return
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          tmdbEnabled: parsed.tmdbEnabled === true,
          tvmazeEnabled: parsed.tvmazeEnabled === true,
          tvdbEnabled: parsed.tvdbEnabled === true,
          autoEnrichEpg: Boolean(parsed.autoEnrichEpg),
          preferHighResPosters: parsed.preferHighResPosters !== false,
          language: typeof parsed.language === 'string' ? parsed.language : 'en-US',
          movieProviderPriority: parsed.movieProviderPriority,
          seriesProviderPriority: parsed.seriesProviderPriority,
          artworkSourcePreference: parsed.artworkSourcePreference,
          tmdbApiKey: native ? '' : legacyTmdb,
          tvdbApiKey: native ? '' : legacyTvdb,
          tvdbPin: native ? '' : legacyPin,
          opensubtitlesApiKey: native ? '' : legacyOpenSubs,
        }))
      }
    }
  } catch {
    if (native) metadataCredentialSaveStatus = 'failed'
  }

  if(native&&initialRevision===metadataCredentialRevision)await refreshNativePortraitConsent(true)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed'))
    window.dispatchEvent(new CustomEvent('kinora:metadata-credential-status-changed'))
  }
}

/** A credit occurrence from a provider's exact title response, not a name-search match. */
export interface MetadataPersonCredit {
  provider: 'tmdb' | 'tvmaze'
  personId: number
  name: string
  role: 'Cast' | 'Director'
  portraitUrl?: string
  portraitOwner?: NativePersonPortraitOwner
}

function admitPortraitPublication(people:MetadataPersonCredit[],legacy:PortraitLegacyCredit[],work:PortraitWorkIdentity,raw:unknown,provider:'tmdb'|'tvmaze',titleKind:'movie'|'series',titleId:number,request:{generation:number;ticket:object}):MetadataPersonCredit[]{
  if(!inNativeShell())return people
  const key=portraitTitleKey(provider,titleKind,titleId)
  if(request.generation!==portraitGeneration||!(provider==='tmdb'?portraitConsent.tmdbEnabled:portraitConsent.tvmazeEnabled))return people.map(({portraitUrl:_,...person})=>person)
  const claim=(person:MetadataPersonCredit):MetadataPersonCredit=>{
    if(person.portraitUrl)portraitCreditClaims.set(person,{generation:request.generation,work,identity:{
      provider,titleKind,titleId,personId:person.personId,role:person.role,portraitUrl:person.portraitUrl}})
    return person
  }
  // Native may have superseded this ticket. Its live metadata occurrence is
  // useful only in conjunction with a later exact settled native publication.
  if(portraitRequests.get(key)!==request.ticket){const live=people.map(claim);portraitCreditListClaims.set(live,{generation:request.generation,key,work});return live}
  const admitted=new Map<string,NativePersonPortraitOwner>()
  const rows=Array.isArray(raw)?raw:[]
  const result=people.map(person=>{
    const exact=rows.filter((row):row is NativePersonPortraitOwner=>Boolean(row&&typeof row==='object'&&isNativePersonPortraitHandle(row.artworkKey)&&
      row.provider===provider&&row.titleKind===titleKind&&row.titleId===titleId&&row.personId===person.personId&&row.role===person.role&&
      person.portraitUrl&&row.portraitUrl===person.portraitUrl))
    const exactOwner=exact.length===1?exact[0]:undefined
    if(!exactOwner)return claim(person)
    const owner={artworkKey:exactOwner.artworkKey,provider,titleKind,titleId,personId:person.personId,role:person.role,portraitUrl:person.portraitUrl!}
    admitted.set(owner.artworkKey,owner)
    return claim({...person,portraitOwner:owner})
  })
  // A current denied/empty publication cannot keep displaying a retired
  // portrait from a previous response. Stale tickets were rejected above.
  portraitPublications.delete(key)
  if(admitted.size)portraitPublications.set(key,admitted)
  portraitCreditListClaims.set(result,{generation:request.generation,key,work})
  portraitCreditPublications.delete(key);portraitCreditPublications.set(key,{people:result,legacy,work})
  while(portraitCreditPublications.size>64){const oldest=portraitCreditPublications.keys().next().value!;portraitCreditPublications.delete(oldest);portraitPublications.delete(oldest)}
  notifyPortraitChange()
  return result
}

/** Revalidate this even when a URL was restored from an older metadata cache. */
export function admitMetadataPersonPortraitUrl(provider: MetadataPersonCredit['provider'], raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 512 || raw.trim() !== raw) return undefined
  if (provider === 'tmdb') {
    return /^https:\/\/image\.tmdb\.org\/t\/p\/w185\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(raw) &&
      raw.startsWith('https://image.tmdb.org/t/p/w185/') ? raw : undefined
  }
  if (provider === 'tvmaze') {
    return /^https:\/\/static\.tvmaze\.com\/uploads\/images\/(?:original_untouched|medium_portrait)\/\d+\/\d+\.(?:jpe?g|png|webp)$/i.test(raw) &&
      raw.startsWith('https://static.tvmaze.com/uploads/images/') ? raw : undefined
  }
  return undefined
}

function creditName(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const name = (raw as Record<string, unknown>).name
  return typeof name === 'string' && name.length <= 2048 && name.trim() ? name.trim() : undefined
}
function creditPersonId(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? raw : undefined
}
function collectPersonCredits(credits: MetadataPersonCredit[]): MetadataPersonCredit[] {
  const seen = new Set<string>()
  return credits.filter(credit => {
    const key = JSON.stringify([credit.provider, credit.personId, credit.role])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
function tmdbPersonCredits(cast: unknown, crew: unknown): MetadataPersonCredit[] {
  const entries: MetadataPersonCredit[] = []
  const add = (raw: unknown, role: MetadataPersonCredit['role']) => {
    if (!raw || typeof raw !== 'object') return
    const person = raw as Record<string, unknown>
    const name = creditName(person), personId = creditPersonId(person.id)
    if (!name || personId === undefined) return
    const profile = typeof person.profile_path === 'string' ? person.profile_path : ''
    const portraitUrl = /^\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(profile)
      ? admitMetadataPersonPortraitUrl('tmdb', 'https://image.tmdb.org/t/p/w185' + profile) : undefined
    entries.push({provider:'tmdb',personId,name,role,...(portraitUrl ? {portraitUrl} : {})})
  }
  if (Array.isArray(crew)) for (const raw of crew.slice(0, 100)) {
    if (raw && typeof raw === 'object' && (raw as Record<string, unknown>).job === 'Director') add(raw,'Director')
  }
  if (Array.isArray(cast)) for (const raw of cast.slice(0, 10)) add(raw,'Cast')
  return collectPersonCredits(entries)
}
function tvmazePersonCredits(cast: unknown): MetadataPersonCredit[] {
  if (!Array.isArray(cast)) return []
  const entries: MetadataPersonCredit[] = []
  for (const raw of cast.slice(0, 8)) {
    if (!raw || typeof raw !== 'object') continue
    const person = (raw as Record<string, unknown>).person
    if (!person || typeof person !== 'object') continue
    const p = person as Record<string, unknown>
    const name = creditName(p), personId = creditPersonId(p.id)
    if (!name || personId === undefined) continue
    const image = p.image && typeof p.image === 'object' ? p.image as Record<string, unknown> : {}
    const portraitUrl = admitMetadataPersonPortraitUrl('tvmaze', image.original) ||
      admitMetadataPersonPortraitUrl('tvmaze', image.medium)
    // Never substitute the corresponding character's image for the person.
    entries.push({provider:'tvmaze',personId,name,role:'Cast',...(portraitUrl ? {portraitUrl} : {})})
  }
  return collectPersonCredits(entries)
}

export interface MovieMetadataDetails {
  id: string
  provider?: ExternalProviderId
  tmdbId: number
  title: string
  originalTitle?: string
  releaseDate?: string
  year?: number
  runtime?: number
  overview?: string
  genres: string[]
  voteAverage?: number
  cast: string[]
  people?: MetadataPersonCredit[]
  director?: string
  posterUrl?: string
  cardPosterUrl?: string
  backdropUrl?: string
  logoUrl?: string
  imdbId?: string
  status?: string
}

export interface EpisodeMetadataDetails {
  id: string
  seasonNumber: number
  episodeNumber: number
  title: string
  airDate?: string
  runtime?: number
  overview?: string
  stillUrl?: string
  voteAverage?: number
}

export interface SeasonMetadataDetails {
  seasonNumber: number
  name: string
  overview?: string
  posterUrl?: string
  episodeCount: number
  episodes: EpisodeMetadataDetails[]
}

export interface SeriesMetadataDetails {
  id: string
  provider: ExternalProviderId
  providerId: number
  title: string
  originalTitle?: string
  firstAirDate?: string
  year?: number
  overview?: string
  genres: string[]
  voteAverage?: number
  cast: string[]
  people?: MetadataPersonCredit[]
  network?: string
  broadcastSchedule?: string
  posterUrl?: string
  cardPosterUrl?: string
  backdropUrl?: string
  logoUrl?: string
  imdbId?: string
  thetvdbId?: number
  tmdbId?: number
  tvmazeId?: number
  status?: string
  seasons: SeasonMetadataDetails[]
}

export interface MetadataSearchResult {
  provider: ExternalProviderId
  providerId: string
  numericId?: number
  title: string
  year?: number
  overview?: string
  posterUrl?: string
  cardPosterUrl?: string
  backdropUrl?: string
  logoUrl?: string
  stillUrl?: string
  imdbId?: string
  thetvdbId?: number
  aspectRatio: ArtworkAspectRatio
  confidence: number
  artworkType: ArtworkType
}

/** Sanitized failure boundary for provider search operations. It never carries
 * request URLs, upstream text, response bodies, or credentials. */
export class MetadataProviderRequestError extends Error {
  readonly provider: 'tvmaze' | 'tmdb' | 'tvdb'
  readonly operation: 'searchSeries' | 'searchMovie'
  readonly code: 'request_failed' | 'invalid_response'

  constructor(
    code: 'request_failed' | 'invalid_response',
    identity:
      | { provider: 'tvmaze'; operation: 'searchSeries' }
      | { provider: 'tmdb'; operation: 'searchMovie' | 'searchSeries' }
      | { provider: 'tvdb'; operation: 'searchSeries' } = { provider: 'tvmaze', operation: 'searchSeries' },
  ) {
    const name = identity.provider === 'tvmaze' ? 'TVmaze series search'
      : `TMDB ${identity.operation === 'searchMovie' ? 'movie' : 'series'} search`
    const friendlyName = identity.provider === 'tvdb' ? 'TVDB series search' : name
    super(`${friendlyName} ${code === 'request_failed' ? 'request failed' : 'returned an invalid response'}.`)
    this.name = 'MetadataProviderRequestError'
    this.provider = identity.provider
    this.operation = identity.operation
    this.code = code
  }
}

export type MetadataSeriesProviderSearchOutcome =
  | { status: 'results'; results: MetadataSearchResult[] }
  | { status: 'empty' | 'disabled' | 'rate-limited' | 'retired'; results: [] }
  | { status: 'failed'; results: []; failure: MetadataProviderRequestError }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type MetadataSeriesProviderFailure = {
  provider: 'tvmaze' | 'tmdb' | 'tvdb'
  operation: 'searchSeries'
  code: 'request_failed' | 'invalid_response'
}

export type RichSeriesProviderFailure = {
  provider: 'tmdb' | 'tvmaze'
  operation: 'searchSeries'
  code: 'request_failed' | 'invalid_response'
}

export type TvmazeSeriesSearchFailure = MetadataSeriesProviderFailure & { provider: 'tvmaze' }
export type TvdbSeriesSearchFailure = MetadataSeriesProviderFailure & { provider: 'tvdb' }

export interface TvmazeAwareSeriesSearchOutcome {
  results: MetadataSearchResult[]
  tvmazeFailure: TvmazeSeriesSearchFailure | null
  retired: boolean
}

/** Enabled series providers failed and none yielded a result for this current request. */
export class MetadataSeriesSearchError extends Error {
  readonly operation = 'searchSeriesMetadata'
  readonly providerFailures: MetadataSeriesProviderFailure[]

  constructor(providerFailures: MetadataSeriesProviderFailure[]) {
    super('Enabled series providers failed and no provider returned a result.')
    this.name = 'MetadataSeriesSearchError'
    this.providerFailures = providerFailures.map(failure => ({ ...failure }))
  }
}

/** Backward-compatible named error when an aggregate includes a TVmaze failure. */
export class TvmazeSeriesSearchError extends MetadataSeriesSearchError {
  readonly tvmazeFailure: TvmazeSeriesSearchFailure

  constructor(tvmazeFailure: TvmazeSeriesSearchFailure, providerFailures: MetadataSeriesProviderFailure[] = [tvmazeFailure]) {
    super(providerFailures)
    this.name = 'TvmazeSeriesSearchError'
    this.tvmazeFailure = { ...tvmazeFailure }
  }
}

export interface RichSeriesResolutionOutcome {
  status: 'resolved' | 'no-match' | 'retired' | 'cancelled'
  details: SeriesMetadataDetails | null
  providerFailures: RichSeriesProviderFailure[]
}

export class RichSeriesResolutionError extends Error {
  readonly operation = 'resolveRichSeriesDetails'
  readonly providerFailures: RichSeriesProviderFailure[]

  constructor(providerFailures: RichSeriesProviderFailure[]) {
    super('Enabled series providers failed and no rich series details were resolved.')
    this.name = 'RichSeriesResolutionError'
    this.providerFailures = providerFailures.map(({ provider, operation, code }) => ({ provider, operation, code }))
  }
}

export interface ConnectionTestReport {
  ok: boolean
  provider: ExternalProviderId
  latencyMs?: number
  message: string
}

export const METADATA_ATTRIBUTIONS = {
  tmdb: {
    name: 'The Movie Database (TMDB)',
    attributionText: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    licensing: 'Content metadata and promotional imagery sourced via TMDB API (free non-commercial registration required).',
    privacyNote: 'Enabling TMDB will transmit search titles to api.themoviedb.org. Kinora never shares playlist streams or user identity.',
    websiteUrl: 'https://www.themoviedb.org',
  },
  tvmaze: {
    name: 'TVmaze',
    attributionText: 'Television schedule data and episode stills provided by TVmaze under Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0).',
    licensing: 'Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0). Free public API; no key required.',
    privacyNote: 'Enabling TVmaze will transmit television show queries to api.tvmaze.com. No account or API key required.',
    websiteUrl: 'https://www.tvmaze.com',
  },
  tvdb: {
    name: 'TheTVDB (v4)',
    attributionText: 'Television and film metadata provided by TheTVDB.com.',
    licensing: 'Requires a registered TheTVDB v4 API key (and subscriber PIN for user-supported plans).',
    privacyNote: 'Enabling TheTVDB transmits search titles and external IDs to api4.thetvdb.com. Kinora never shares stream URLs.',
    websiteUrl: 'https://www.thetvdb.com',
  },
}

export const METADATA_PROVIDERS_REGISTRY: ProviderDescriptor[] = [
  {
    id: 'tmdb',
    name: METADATA_ATTRIBUTIONS.tmdb.name,
    shortName: 'TMDB',
    description: 'Primary movie and television metadata provider with theatrical posters, landscape backdrops, logos, season art, episode stills, cast, and IMDb cross-matching.',
    websiteUrl: METADATA_ATTRIBUTIONS.tmdb.websiteUrl,
    attributionText: METADATA_ATTRIBUTIONS.tmdb.attributionText,
    licensing: METADATA_ATTRIBUTIONS.tmdb.licensing,
    privacyNote: METADATA_ATTRIBUTIONS.tmdb.privacyNote,
    capabilities: {
      movies: true,
      series: true,
      seasons: true,
      episodes: true,
      posters: true,
      backdrops: true,
      logos: true,
      episodeStills: true,
      externalIdLookup: true,
      languageSupport: true,
      requiresCredentials: true,
      credentialKind: 'api-key',
      licensingSummary: 'Free registration API key or Read Access Bearer Token required.',
    },
  },
  {
    id: 'tvmaze',
    name: METADATA_ATTRIBUTIONS.tvmaze.name,
    shortName: 'TVmaze',
    description: 'Open television metadata provider for series posters, landscape backgrounds, season artwork, episode lists, episode stills, and broadcast schedules.',
    websiteUrl: METADATA_ATTRIBUTIONS.tvmaze.websiteUrl,
    attributionText: METADATA_ATTRIBUTIONS.tvmaze.attributionText,
    licensing: METADATA_ATTRIBUTIONS.tvmaze.licensing,
    privacyNote: METADATA_ATTRIBUTIONS.tvmaze.privacyNote,
    capabilities: {
      movies: false,
      series: true,
      seasons: true,
      episodes: true,
      posters: true,
      backdrops: true,
      logos: false,
      episodeStills: true,
      externalIdLookup: true,
      languageSupport: false,
      requiresCredentials: false,
      credentialKind: 'none',
      licensingSummary: 'Works immediately without credentials (CC BY-SA 4.0).',
    },
  },
  {
    id: 'tvdb',
    name: METADATA_ATTRIBUTIONS.tvdb.name,
    shortName: 'TheTVDB',
    description: 'Specialist television and anime metadata provider offering multilingual series posters, season artwork, and episode metadata.',
    websiteUrl: METADATA_ATTRIBUTIONS.tvdb.websiteUrl,
    attributionText: METADATA_ATTRIBUTIONS.tvdb.attributionText,
    licensing: METADATA_ATTRIBUTIONS.tvdb.licensing,
    privacyNote: METADATA_ATTRIBUTIONS.tvdb.privacyNote,
    capabilities: {
      movies: true,
      series: true,
      seasons: true,
      episodes: true,
      posters: true,
      backdrops: true,
      logos: false,
      episodeStills: true,
      externalIdLookup: true,
      languageSupport: true,
      requiresCredentials: true,
      credentialKind: 'api-key-and-pin',
      licensingSummary: 'Requires registered v4 API key and optional subscriber PIN.',
    },
  },
]

// A queued lookup must still belong to the same opt-in when it leaves the
// limiter and when its result arrives. A disable/re-enable also retires it.
function captureLookupConsent(provider: 'tmdb' | 'tvmaze' | 'tvdb', config: MetadataConfig): () => boolean {
  const revision = metadataProviderConfigRevision
  return () => {
    if (revision !== metadataProviderConfigRevision) return false
    const current = loadMetadataConfig()
    switch (provider) {
      case 'tmdb': return current.tmdbEnabled === true && current.tmdbApiKey === config.tmdbApiKey
      case 'tvdb': return current.tvdbEnabled === true && current.tvdbApiKey === config.tvdbApiKey && current.tvdbPin === config.tvdbPin
      case 'tvmaze': return current.tvmazeEnabled === true
    }
  }
}

/** Token bucket rate limiter to adhere to third-party API rate limits. */
class RateLimiter {
  private lastCall = 0
  constructor(private readonly minIntervalMs: number) {}

  async throttle(): Promise<void> {
    const now = Date.now()
    const elapsed = now - this.lastCall
    if (elapsed < this.minIntervalMs) {
      const waitTime = this.minIntervalMs - elapsed
      await new Promise((resolve) => setTimeout(resolve, waitTime))
    }
    this.lastCall = Date.now()
  }
}

// TVmaze rate limit: 20 calls per 10 seconds -> 500ms between calls
const tvmazeLimiter = new RateLimiter(500)
// TMDB rate limit: ~4 calls per second -> 250ms between calls
const tmdbLimiter = new RateLimiter(250)
// TVDB rate limit: ~3 calls per second -> 350ms between calls
const tvdbLimiter = new RateLimiter(350)

function tmdbImageUrl(path: string | null | undefined, size: string): string | undefined {
  if (!path || typeof path !== 'string' || !path.startsWith('/')) return undefined
  return `https://image.tmdb.org/t/p/${size}${path}`
}

export class TmdbProvider {
  readonly id = 'tmdb' as const
  readonly name = METADATA_ATTRIBUTIONS.tmdb.name

  private getAuthHeader(apiKey: string): string | null {
    if (!apiKey) return null
    if (apiKey.startsWith('eyJ') || apiKey.length > 64) {
      return `Bearer ${apiKey.trim()}`
    }
    return null
  }

  private getUrlWithKey(baseUrl: string, apiKey: string): string {
    if (!apiKey) return baseUrl
    if (this.getAuthHeader(apiKey)) {
      return baseUrl
    }
    const sep = baseUrl.includes('?') ? '&' : '?'
    return `${baseUrl}${sep}api_key=${encodeURIComponent(apiKey.trim())}`
  }

  private withLanguage(url: string, config: MetadataConfig): string {
    const lang = config.language?.trim() || 'en-US'
    const sep = url.includes('?') ? '&' : '?'
    return `${url}${sep}language=${encodeURIComponent(lang)}`
  }

  async testConnection(apiKey?: string): Promise<ConnectionTestReport> {
    const key = (apiKey ?? loadMetadataConfig().tmdbApiKey).trim()
    if (!key) {
      return {
        ok: false,
        provider: 'tmdb',
        message: 'TMDB API key is missing. Enter a valid API key or Bearer token.',
      }
    }
    const authHeader = this.getAuthHeader(key)
    const url = this.getUrlWithKey('https://api.themoviedb.org/3/configuration', key)
    const start = performance.now()
    try {
      await tmdbLimiter.throttle()
      const raw = await fetchMetadata(url, authHeader)
      const latencyMs = Math.round(performance.now() - start)
      if (!raw) {
        recordProviderStatus('tmdb', false, 'Connection failed or credentials rejected.')
        return {
          ok: false,
          provider: 'tmdb',
          latencyMs,
          message: 'Connection failed or returned empty response.',
        }
      }
      const data = JSON.parse(raw) as { images?: { base_url?: string } }
      if (data.images?.base_url) {
        recordProviderStatus('tmdb', true)
        return {
          ok: true,
          provider: 'tmdb',
          latencyMs,
          message: `Connected successfully (${latencyMs}ms). API key verified.`,
        }
      }
      recordProviderStatus('tmdb', false, 'Invalid response format from TMDB API.')
      return {
        ok: false,
        provider: 'tmdb',
        latencyMs,
        message: 'Invalid response format from TMDB API.',
      }
    } catch {
      const latencyMs = Math.round(performance.now() - start)
      recordProviderStatus('tmdb', false, 'Unable to reach TMDB API.')
      return {
        ok: false,
        provider: 'tmdb',
        latencyMs,
        message: 'Unable to reach TMDB API. Check credentials and network.',
      }
    }
  }

  /**
   * Deterministic lookup by external ID (IMDb tt-ID or TheTVDB ID) via TMDB /3/find.
   * Prevents title collisions and remake ambiguity by returning confidence 1.0 matches.
   */
  async findByExternalId(
    externalId: string,
    source: 'imdb_id' | 'tvdb_id' = 'imdb_id',
    mediaHint?: 'movie' | 'series',
    strict = false,
  ): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tmdb', config)
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim() || isProviderRateLimited('tmdb')) return []
    const cleanId = externalId.trim()
    if (!cleanId || (strict && (source !== 'imdb_id' || !mediaHint || !normalizeArtworkImdbId(cleanId)))) return []

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    let url = `https://api.themoviedb.org/3/find/${encodeURIComponent(cleanId)}?external_source=${source}`
    url = this.withLanguage(url, config)
    url = this.getUrlWithKey(url, key)

    try {
      await tmdbLimiter.throttle()
      if (!admitted()) return []
      const raw = await fetchMetadata(url, authHeader)
      if (!admitted()) return []
      if (!raw) return []
      const data = JSON.parse(raw) as {
        movie_results?: Array<{
          id: number
          title: string
          release_date?: string
          poster_path?: string | null
          backdrop_path?: string | null
          overview?: string
        }>
        tv_results?: Array<{
          id: number
          name: string
          first_air_date?: string
          poster_path?: string | null
          backdrop_path?: string | null
          overview?: string
        }>
      }

      if (strict) {
        const matches = mediaHint === 'movie' ? data.movie_results : data.tv_results
        if (!Array.isArray(matches) || matches.length !== 1 || !Number.isSafeInteger(matches[0]?.id) || matches[0]!.id <= 0) return []
      }

      const posterSize = config.preferHighResPosters ? 'w500' : 'w342'
      const backdropSize = config.preferHighResPosters ? 'w1280' : 'w780'
      const results: MetadataSearchResult[] = []

      if (mediaHint !== 'series' && Array.isArray(data.movie_results)) {
        for (const m of data.movie_results.slice(0, 2)) {
          const itemYear = m.release_date ? Number.parseInt(m.release_date.slice(0, 4), 10) : undefined
          const posterUrl = tmdbImageUrl(m.poster_path, posterSize)
          const cardPosterUrl = tmdbImageUrl(m.poster_path, 'w342')
          const backdropUrl = tmdbImageUrl(m.backdrop_path, backdropSize)
          if (posterUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:m:${m.id}`,
              numericId: m.id,
              title: m.title,
              year: itemYear,
              overview: m.overview,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              imdbId: source === 'imdb_id' ? cleanId : undefined,
              aspectRatio: '2:3',
              confidence: 1.0,
              artworkType: 'movie-poster',
            })
          }
          if (backdropUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:m:${m.id}:backdrop`,
              numericId: m.id,
              title: m.title,
              year: itemYear,
              overview: m.overview,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              imdbId: source === 'imdb_id' ? cleanId : undefined,
              aspectRatio: '16:9',
              confidence: 1.0,
              artworkType: 'movie-backdrop',
            })
          }
        }
      }

      if (mediaHint !== 'movie' && Array.isArray(data.tv_results)) {
        for (const tv of data.tv_results.slice(0, 2)) {
          const itemYear = tv.first_air_date ? Number.parseInt(tv.first_air_date.slice(0, 4), 10) : undefined
          const posterUrl = tmdbImageUrl(tv.poster_path, posterSize)
          const cardPosterUrl = tmdbImageUrl(tv.poster_path, 'w342')
          const backdropUrl = tmdbImageUrl(tv.backdrop_path, backdropSize)
          if (posterUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:tv:${tv.id}`,
              numericId: tv.id,
              title: tv.name,
              year: itemYear,
              overview: tv.overview,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              imdbId: source === 'imdb_id' ? cleanId : undefined,
              aspectRatio: '2:3',
              confidence: 1.0,
              artworkType: 'series-poster',
            })
          }
          if (backdropUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:tv:${tv.id}:backdrop`,
              numericId: tv.id,
              title: tv.name,
              year: itemYear,
              overview: tv.overview,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              imdbId: source === 'imdb_id' ? cleanId : undefined,
              aspectRatio: '16:9',
              confidence: 1.0,
              artworkType: 'series-backdrop',
            })
          }
        }
      }

      recordProviderStatus('tmdb', true)
      return results
    } catch {
      return []
    }
  }

  async searchMovie(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim() || isProviderRateLimited('tmdb')) return []
    const requestConfigRevision = metadataProviderConfigRevision

    const { cleanTitle, extractedYear } = canonicalizeTitle(rawTitle)
    const targetYear = queryYear ?? extractedYear
    if (!cleanTitle) return []

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    let url = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(cleanTitle)}`
    if (targetYear) {
      url += `&year=${targetYear}`
    }
    url = this.withLanguage(url, config)
    url = this.getUrlWithKey(url, key)

    try {
      await tmdbLimiter.throttle()
      const currentBeforeRequest = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentBeforeRequest.tmdbEnabled || currentBeforeRequest.tmdbApiKey.trim() !== key) return []
      const raw = await fetchMetadata(url, authHeader)
      const currentAfterResponse = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentAfterResponse.tmdbEnabled || currentAfterResponse.tmdbApiKey.trim() !== key) return []
      if (raw === null) {
        recordProviderStatus('tmdb', false, 'TMDB movie search request failed.')
        throw new MetadataProviderRequestError('request_failed', { provider: 'tmdb', operation: 'searchMovie' })
      }
      let data: unknown
      try {
        data = JSON.parse(raw)
      } catch {
        recordProviderStatus('tmdb', false, 'TMDB movie search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tmdb', operation: 'searchMovie' })
      }
      if (!isPlainRecord(data) || !Array.isArray(data.results) || data.results.some((item) => {
        if (!isPlainRecord(item)) return true
        if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.title !== 'string') return true
        if (item.release_date != null && typeof item.release_date !== 'string') return true
        if (item.poster_path != null && typeof item.poster_path !== 'string') return true
        if (item.backdrop_path != null && typeof item.backdrop_path !== 'string') return true
        if (item.overview != null && typeof item.overview !== 'string') return true
        return false
      })) {
        recordProviderStatus('tmdb', false, 'TMDB movie search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tmdb', operation: 'searchMovie' })
      }
      const shows = data.results as Array<{
        id: number
        title: string
        release_date?: string | null
        poster_path?: string | null
        backdrop_path?: string | null
        overview?: string | null
      }>

      const posterSize = config.preferHighResPosters ? 'w500' : 'w342'
      const backdropSize = config.preferHighResPosters ? 'w1280' : 'w780'
      const results: MetadataSearchResult[] = []
      for (const item of shows.slice(0, 5)) {
        const itemYear = item.release_date ? Number.parseInt(item.release_date.slice(0, 4), 10) : undefined
        const match = scoreArtworkMatch(cleanTitle, targetYear, item.title, itemYear)
        if (match.status === 'verified' && match.confidence >= 0.65) {
          const posterUrl = tmdbImageUrl(item.poster_path, posterSize)
          const cardPosterUrl = tmdbImageUrl(item.poster_path, 'w342')
          const backdropUrl = tmdbImageUrl(item.backdrop_path, backdropSize)

          if (posterUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:m:${item.id}`,
              numericId: item.id,
              title: item.title,
              year: itemYear,
              overview: item.overview ?? undefined,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              aspectRatio: '2:3',
              confidence: match.confidence,
              artworkType: 'movie-poster',
            })
          }
          if (backdropUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:m:${item.id}:backdrop`,
              numericId: item.id,
              title: item.title,
              year: itemYear,
              overview: item.overview ?? undefined,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              aspectRatio: '16:9',
              confidence: match.confidence,
              artworkType: 'movie-backdrop',
            })
          }
        }
      }
      recordProviderStatus('tmdb', true)
      return results
    } catch (error) {
      if (error instanceof MetadataProviderRequestError && error.provider === 'tmdb' && error.operation === 'searchMovie') throw error
      const current = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !current.tmdbEnabled || current.tmdbApiKey.trim() !== key) return []
      recordProviderStatus('tmdb', false, 'TMDB movie search request failed.')
      throw new MetadataProviderRequestError('request_failed', { provider: 'tmdb', operation: 'searchMovie' })
    }
  }

  async searchSeriesWithOutcome(rawTitle: string, queryYear?: number): Promise<MetadataSeriesProviderSearchOutcome> {
    const config = loadMetadataConfig()
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim()) return { status: 'disabled', results: [] }
    if (isProviderRateLimited('tmdb')) return { status: 'rate-limited', results: [] }
    const requestRevision = metadataProviderConfigRevision
    try {
      const results = await this.searchSeriesChecked(rawTitle, queryYear)
      if (metadataProviderConfigRevision !== requestRevision) return { status: 'retired', results: [] }
      return results.length ? { status: 'results', results } : { status: 'empty', results: [] }
    } catch (error) {
      if (error instanceof MetadataProviderRequestError && error.provider === 'tmdb' && error.operation === 'searchSeries') {
        return { status: 'failed', results: [], failure: error }
      }
      throw error
    }
  }

  async searchSeries(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    return (await this.searchSeriesWithOutcome(rawTitle, queryYear)).results
  }

  private async searchSeriesChecked(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim() || isProviderRateLimited('tmdb')) return []
    const requestConfigRevision = metadataProviderConfigRevision

    const { cleanTitle, extractedYear } = canonicalizeTitle(rawTitle)
    const targetYear = queryYear ?? extractedYear
    if (!cleanTitle) return []

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    let url = `https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent(cleanTitle)}`
    if (targetYear) {
      url += `&first_air_date_year=${targetYear}`
    }
    url = this.withLanguage(url, config)
    url = this.getUrlWithKey(url, key)

    try {
      await tmdbLimiter.throttle()
      const currentBeforeRequest = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentBeforeRequest.tmdbEnabled || currentBeforeRequest.tmdbApiKey.trim() !== key) return []
      const raw = await fetchMetadata(url, authHeader)
      const currentAfterResponse = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentAfterResponse.tmdbEnabled || currentAfterResponse.tmdbApiKey.trim() !== key) return []
      if (raw === null) {
        recordProviderStatus('tmdb', false, 'TMDB series search request failed.')
        throw new MetadataProviderRequestError('request_failed', { provider: 'tmdb', operation: 'searchSeries' })
      }
      let data: unknown
      try {
        data = JSON.parse(raw)
      } catch {
        recordProviderStatus('tmdb', false, 'TMDB series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tmdb', operation: 'searchSeries' })
      }
      if (!isPlainRecord(data) || !Array.isArray(data.results) || data.results.some((item) => {
        if (!isPlainRecord(item)) return true
        if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.name !== 'string') return true
        if (item.first_air_date != null && typeof item.first_air_date !== 'string') return true
        if (item.poster_path != null && typeof item.poster_path !== 'string') return true
        if (item.backdrop_path != null && typeof item.backdrop_path !== 'string') return true
        if (item.overview != null && typeof item.overview !== 'string') return true
        return false
      })) {
        recordProviderStatus('tmdb', false, 'TMDB series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tmdb', operation: 'searchSeries' })
      }
      const shows = data.results as Array<{
        id: number
        name: string
        first_air_date?: string | null
        poster_path?: string | null
        backdrop_path?: string | null
        overview?: string | null
      }>

      const posterSize = config.preferHighResPosters ? 'w500' : 'w342'
      const backdropSize = config.preferHighResPosters ? 'w1280' : 'w780'
      const results: MetadataSearchResult[] = []
      for (const item of shows.slice(0, 5)) {
        const itemYear = item.first_air_date ? Number.parseInt(item.first_air_date.slice(0, 4), 10) : undefined
        const match = scoreArtworkMatch(cleanTitle, targetYear, item.name, itemYear)
        if (match.status === 'verified' && match.confidence >= 0.65) {
          const posterUrl = tmdbImageUrl(item.poster_path, posterSize)
          const cardPosterUrl = tmdbImageUrl(item.poster_path, 'w342')
          const backdropUrl = tmdbImageUrl(item.backdrop_path, backdropSize)

          if (posterUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:tv:${item.id}`,
              numericId: item.id,
              title: item.name,
              year: itemYear,
              overview: item.overview ?? undefined,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              aspectRatio: '2:3',
              confidence: match.confidence,
              artworkType: 'series-poster',
            })
          }
          if (backdropUrl) {
            results.push({
              provider: 'tmdb',
              providerId: `tmdb:tv:${item.id}:backdrop`,
              numericId: item.id,
              title: item.name,
              year: itemYear,
              overview: item.overview ?? undefined,
              posterUrl,
              cardPosterUrl,
              backdropUrl,
              aspectRatio: '16:9',
              confidence: match.confidence,
              artworkType: 'series-backdrop',
            })
          }
        }
      }
      recordProviderStatus('tmdb', true)
      return results
    } catch (error) {
      if (error instanceof MetadataProviderRequestError && error.provider === 'tmdb' && error.operation === 'searchSeries') throw error
      const current = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !current.tmdbEnabled || current.tmdbApiKey.trim() !== key) return []
      recordProviderStatus('tmdb', false, 'TMDB series search request failed.')
      throw new MetadataProviderRequestError('request_failed', { provider: 'tmdb', operation: 'searchSeries' })
    }
  }

  async getMovieDetails(movieId: number): Promise<MovieMetadataDetails | null> {
    return shareNativePersonTitleDetail('tmdb','movie',movieId,(generation,language)=>this.getMovieDetailsOwned(movieId,generation,language))
  }
  private async getMovieDetailsOwned(movieId:number,expectedGeneration?:number,expectedLanguage?:string):Promise<MovieMetadataDetails|null>{
    if(inNativeShell())await hydrateMetadataCredentialsFromVault()
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tmdb', config)
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim()) return null

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    const langPrefix = (config.language || 'en-US').split('-')[0] || 'en'
    const url = this.getUrlWithKey(
      `https://api.themoviedb.org/3/movie/${movieId}?append_to_response=credits,external_ids,images&include_image_language=${encodeURIComponent(langPrefix)},en,null&language=${encodeURIComponent(config.language || 'en-US')}`,
      key,
    )

    try {
      await tmdbLimiter.throttle()
      const portraitRequestGeneration=await capturePortraitGeneration('tmdb','movie',movieId,expectedGeneration,expectedLanguage)
      if(!portraitRequestGeneration)return null
      if (!admitted()) return null
      const raw = await fetchMetadata(url, authHeader)
      if (!admitted()) return null
      if (!raw || (expectedLanguage!==undefined&&expectedLanguage!==nativePortraitLanguage())) return null
      const data = JSON.parse(raw) as {
        kinoraPersonPortraits?:unknown
        id: number
        title: string
        original_title?: string
        release_date?: string
        runtime?: number
        overview?: string
        genres?: Array<{ id: number; name: string }>
        vote_average?: number
        poster_path?: string | null
        backdrop_path?: string | null
        status?: string
        credits?: {
          cast?: Array<{ id?: number; name: string; profile_path?: string | null }>
          crew?: Array<{ id?: number; name: string; job: string; profile_path?: string | null }>
        }
        external_ids?: {
          imdb_id?: string
        }
        images?: {
          logos?: Array<{ file_path?: string; iso_639_1?: string | null }>
        }
      }

      if (data.id !== movieId) return null
      const releaseYear = data.release_date ? Number.parseInt(data.release_date.slice(0, 4), 10) : undefined
      const director = Array.isArray(data.credits?.crew)
        ? creditName(data.credits.crew.find((c) => c?.job === 'Director')) : undefined
      const logoEntry = data.images?.logos?.find((l) => l.iso_639_1 === langPrefix || l.iso_639_1 === 'en') ?? data.images?.logos?.[0]

      return {
        id: `tmdb:m:${data.id}`,
        provider: 'tmdb',
        tmdbId: data.id,
        title: data.title,
        originalTitle: data.original_title,
        releaseDate: data.release_date,
        year: releaseYear,
        runtime: data.runtime,
        overview: data.overview,
        genres: Array.isArray(data.genres) ? data.genres.map((g) => g.name) : [],
        voteAverage: data.vote_average,
        cast: Array.isArray(data.credits?.cast) ? data.credits.cast.slice(0, 10).flatMap(c => creditName(c) ?? []) : [],
        people: admitPortraitPublication(tmdbPersonCredits(data.credits?.cast, data.credits?.crew),[...(director?[{name:director,role:'Director' as const}]:[]),...(Array.isArray(data.credits?.cast)?data.credits.cast.slice(0,10).flatMap(c=>{const name=creditName(c);return name?[{name,role:'Cast' as const}]:[]}):[])],{title:data.title,year:releaseYear,imdbId:data.external_ids?.imdb_id},data.kinoraPersonPortraits,'tmdb','movie',movieId,portraitRequestGeneration),
        director,
        posterUrl: tmdbImageUrl(data.poster_path, 'w500'),
        cardPosterUrl: tmdbImageUrl(data.poster_path, 'w342'),
        backdropUrl: tmdbImageUrl(data.backdrop_path, 'w1280'),
        logoUrl: tmdbImageUrl(logoEntry?.file_path, 'w500'),
        imdbId: data.external_ids?.imdb_id,
        status: data.status,
      }
    } catch {
      return null
    }
  }

  async getSeriesDetails(seriesId: number): Promise<SeriesMetadataDetails | null> {
    return shareNativePersonTitleDetail('tmdb','series',seriesId,(generation,language)=>this.getSeriesDetailsOwned(seriesId,generation,language))
  }
  private async getSeriesDetailsOwned(seriesId:number,expectedGeneration?:number,expectedLanguage?:string):Promise<SeriesMetadataDetails|null>{
    if(inNativeShell())await hydrateMetadataCredentialsFromVault()
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tmdb', config)
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim()) return null

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    const langPrefix = (config.language || 'en-US').split('-')[0] || 'en'
    const url = this.getUrlWithKey(
      `https://api.themoviedb.org/3/tv/${seriesId}?append_to_response=credits,external_ids,images&include_image_language=${encodeURIComponent(langPrefix)},en,null&language=${encodeURIComponent(config.language || 'en-US')}`,
      key,
    )

    try {
      await tmdbLimiter.throttle()
      const portraitRequestGeneration=await capturePortraitGeneration('tmdb','series',seriesId,expectedGeneration,expectedLanguage)
      if(!portraitRequestGeneration)return null
      if (!admitted()) return null
      const raw = await fetchMetadata(url, authHeader)
      if (!admitted()) return null
      if (!raw || (expectedLanguage!==undefined&&expectedLanguage!==nativePortraitLanguage())) return null
      const data = JSON.parse(raw) as {
        kinoraPersonPortraits?:unknown
        id: number
        name: string
        original_name?: string
        first_air_date?: string
        overview?: string
        genres?: Array<{ id: number; name: string }>
        vote_average?: number
        poster_path?: string | null
        backdrop_path?: string | null
        status?: string
        networks?: Array<{ name: string }>
        seasons?: Array<{
          season_number: number
          name: string
          overview?: string
          poster_path?: string | null
          episode_count: number
        }>
        credits?: {
          cast?: Array<{ id?: number; name: string; profile_path?: string | null }>
          crew?: Array<{ id?: number; name: string; job: string; profile_path?: string | null }>
        }
        external_ids?: {
          imdb_id?: string
          tvdb_id?: number
        }
        images?: {
          logos?: Array<{ file_path?: string; iso_639_1?: string | null }>
        }
      }

      if (data.id !== seriesId) return null
      const year = data.first_air_date ? Number.parseInt(data.first_air_date.slice(0, 4), 10) : undefined
      const logoEntry = data.images?.logos?.find((l) => l.iso_639_1 === langPrefix || l.iso_639_1 === 'en') ?? data.images?.logos?.[0]
      const seasons: SeasonMetadataDetails[] = Array.isArray(data.seasons)
        ? data.seasons
            .filter((s) => s.season_number > 0)
            .map((s) => ({
              seasonNumber: s.season_number,
              name: s.name,
              overview: s.overview,
              posterUrl: tmdbImageUrl(s.poster_path, 'w500'),
              episodeCount: s.episode_count,
              episodes: [],
            }))
        : []

      return {
        id: `tmdb:tv:${data.id}`,
        provider: 'tmdb',
        providerId: data.id,
        tmdbId: data.id,
        title: data.name,
        originalTitle: data.original_name,
        firstAirDate: data.first_air_date,
        year,
        overview: data.overview,
        genres: Array.isArray(data.genres) ? data.genres.map((g) => g.name) : [],
        voteAverage: data.vote_average,
        cast: Array.isArray(data.credits?.cast) ? data.credits.cast.slice(0, 10).flatMap(c => creditName(c) ?? []) : [],
        people: admitPortraitPublication(tmdbPersonCredits(data.credits?.cast, data.credits?.crew),Array.isArray(data.credits?.cast)?data.credits.cast.slice(0,10).flatMap(c=>{const name=creditName(c);return name?[{name,role:'Cast' as const}]:[]}):[],{title:data.name,year,imdbId:data.external_ids?.imdb_id},data.kinoraPersonPortraits,'tmdb','series',seriesId,portraitRequestGeneration),
        network: data.networks?.[0]?.name,
        posterUrl: tmdbImageUrl(data.poster_path, 'w500'),
        cardPosterUrl: tmdbImageUrl(data.poster_path, 'w342'),
        backdropUrl: tmdbImageUrl(data.backdrop_path, 'w1280'),
        logoUrl: tmdbImageUrl(logoEntry?.file_path, 'w500'),
        imdbId: data.external_ids?.imdb_id,
        thetvdbId: data.external_ids?.tvdb_id,
        status: data.status,
        seasons,
      }
    } catch {
      return null
    }
  }

  async getSeasonDetails(seriesId: number, seasonNumber: number): Promise<SeasonMetadataDetails | null> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tmdb', config)
    if (!config.tmdbEnabled || !config.tmdbApiKey.trim()) return null

    const key = config.tmdbApiKey.trim()
    const authHeader = this.getAuthHeader(key)
    const url = this.getUrlWithKey(
      `https://api.themoviedb.org/3/tv/${seriesId}/season/${seasonNumber}?language=${encodeURIComponent(config.language || 'en-US')}`,
      key,
    )

    try {
      await tmdbLimiter.throttle()
      if (!admitted()) return null
      const raw = await fetchMetadata(url, authHeader)
      if (!admitted()) return null
      if (!raw) return null
      const data = JSON.parse(raw) as {
        season_number: number
        name: string
        overview?: string
        poster_path?: string | null
        episodes?: Array<{
          season_number: number
          episode_number: number
          name: string
          overview?: string
          air_date?: string
          runtime?: number
          still_path?: string | null
          vote_average?: number
        }>
      }

      const episodes: EpisodeMetadataDetails[] = Array.isArray(data.episodes)
        ? data.episodes.map((e) => ({
            id: `tmdb:ep:${seriesId}:${e.season_number}:${e.episode_number}`,
            seasonNumber: e.season_number,
            episodeNumber: e.episode_number,
            title: e.name,
            airDate: e.air_date,
            runtime: e.runtime,
            overview: e.overview,
            stillUrl: tmdbImageUrl(e.still_path, 'w780'),
            voteAverage: e.vote_average,
          }))
        : []

      return {
        seasonNumber: data.season_number,
        name: data.name,
        overview: data.overview,
        posterUrl: tmdbImageUrl(data.poster_path, 'w500'),
        episodeCount: episodes.length,
        episodes,
      }
    } catch {
      return null
    }
  }
}

export class TvmazeProvider {
  readonly id = 'tvmaze' as const
  readonly name = METADATA_ATTRIBUTIONS.tvmaze.name

  async testConnection(): Promise<ConnectionTestReport> {
    const url = 'https://api.tvmaze.com/shows/1'
    const start = performance.now()
    try {
      await tvmazeLimiter.throttle()
      const raw = await fetchMetadata(url, null)
      const latencyMs = Math.round(performance.now() - start)
      if (!raw) {
        recordProviderStatus('tvmaze', false, 'Connection failed or returned empty response.')
        return {
          ok: false,
          provider: 'tvmaze',
          latencyMs,
          message: 'Connection failed or returned empty response.',
        }
      }
      const data = JSON.parse(raw) as { id?: number; name?: string }
      if (data.id && data.name) {
        recordProviderStatus('tvmaze', true)
        return {
          ok: true,
          provider: 'tvmaze',
          latencyMs,
          message: `Connected successfully (${latencyMs}ms). TVmaze API accessible.`,
        }
      }
      recordProviderStatus('tvmaze', false, 'Invalid response format from TVmaze API.')
      return {
        ok: false,
        provider: 'tvmaze',
        latencyMs,
        message: 'Invalid response format from TVmaze API.',
      }
    } catch {
      const latencyMs = Math.round(performance.now() - start)
      recordProviderStatus('tvmaze', false, 'Unable to reach TVmaze API.')
      return {
        ok: false,
        provider: 'tvmaze',
        latencyMs,
        message: 'Unable to reach TVmaze API. Check network connection.',
      }
    }
  }

  /**
   * Deterministic lookup by IMDb or TheTVDB ID via TVmaze /lookup/shows.
   */
  async lookupByExternalId(ids: { imdb?: string; thetvdb?: number }, strict = false): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled || isProviderRateLimited('tvmaze')) return []

    if (strict && !normalizeArtworkImdbId(ids.imdb)) return []
    let url = ''
    if (ids.imdb && ids.imdb.trim()) {
      url = `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(ids.imdb.trim())}`
    } else if (ids.thetvdb) {
      url = `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(String(ids.thetvdb))}`
    } else {
      return []
    }

    try {
      await tvmazeLimiter.throttle()
      if (!admitted()) return []
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return []
      if (!raw) return []
      const show = JSON.parse(raw) as {
        id: number
        name: string
        premiered?: string
        summary?: string
        image?: { medium?: string; original?: string } | null
        externals?: { imdb?: string; thetvdb?: number }
      }
      if (!show?.id || (strict && (!Number.isSafeInteger(show.id) || show.id <= 0 ||
        normalizeArtworkImdbId(show.externals?.imdb) !== normalizeArtworkImdbId(ids.imdb)))) return []
      const showYear = show.premiered ? Number.parseInt(show.premiered.slice(0, 4), 10) : undefined
      const posterUrl = show.image?.original || show.image?.medium
      const cardPosterUrl = show.image?.medium || show.image?.original
      const images = await this.getShowImages(show.id)
      if (!admitted()) return []
      const results: MetadataSearchResult[] = []

      if (posterUrl || images.posterUrl) {
        results.push({
          provider: 'tvmaze',
          providerId: `tvmaze:${show.id}`,
          numericId: show.id,
          title: show.name,
          year: showYear,
          overview: show.summary ? htmlToText(show.summary) : undefined,
          posterUrl: posterUrl || images.posterUrl,
          cardPosterUrl: cardPosterUrl || images.posterUrl,
          backdropUrl: images.backdropUrl,
          imdbId: show.externals?.imdb,
          thetvdbId: show.externals?.thetvdb,
          aspectRatio: '2:3',
          confidence: 1.0,
          artworkType: 'series-poster',
        })
      }
      if (images.backdropUrl) {
        results.push({
          provider: 'tvmaze',
          providerId: `tvmaze:${show.id}:backdrop`,
          numericId: show.id,
          title: show.name,
          year: showYear,
          overview: show.summary ? htmlToText(show.summary) : undefined,
          posterUrl: posterUrl || images.posterUrl,
          backdropUrl: images.backdropUrl,
          imdbId: show.externals?.imdb,
          thetvdbId: show.externals?.thetvdb,
          aspectRatio: '16:9',
          confidence: 1.0,
          artworkType: 'series-backdrop',
        })
      }
      recordProviderStatus('tvmaze', true)
      return results
    } catch {
      return []
    }
  }

  /**
   * Fetches distinct poster, landscape background (16:9), and banner images from TVmaze /shows/{id}/images.
   */
  async getShowImages(showId: number): Promise<{ posterUrl?: string; backdropUrl?: string; bannerUrl?: string }> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled) return {}

    const url = `https://api.tvmaze.com/shows/${showId}/images`
    try {
      await tvmazeLimiter.throttle()
      if (!admitted()) return {}
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return {}
      if (!raw) return {}
      const data = JSON.parse(raw) as Array<{
        type?: string
        main?: boolean
        resolutions?: {
          original?: { url?: string; width?: number; height?: number }
          medium?: { url?: string; width?: number; height?: number }
        }
      }>
      if (!Array.isArray(data)) return {}

      const pick = (type: string): string | undefined => {
        const matches = data.filter((im) => im.type === type && (im.resolutions?.original?.url || im.resolutions?.medium?.url))
        const preferred = matches.find((im) => im.main) ?? matches[0]
        return preferred?.resolutions?.original?.url || preferred?.resolutions?.medium?.url
      }

      return {
        posterUrl: pick('poster'),
        backdropUrl: pick('background'),
        bannerUrl: pick('banner'),
      }
    } catch {
      return {}
    }
  }

  async getShowSeasons(showId: number): Promise<SeasonMetadataDetails[]> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled) return []

    const url = `https://api.tvmaze.com/shows/${showId}/seasons`
    try {
      await tvmazeLimiter.throttle()
      if (!admitted()) return []
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return []
      if (!raw) return []
      const data = JSON.parse(raw) as Array<{
        number: number
        name?: string
        summary?: string
        episodeOrder?: number
        image?: { medium?: string; original?: string } | null
      }>
      if (!Array.isArray(data)) return []

      return data
        .filter((s) => s.number > 0)
        .map((s) => ({
          seasonNumber: s.number,
          name: s.name?.trim() || `Season ${s.number}`,
          overview: s.summary ? htmlToText(s.summary) : undefined,
          posterUrl: s.image?.original || s.image?.medium,
          episodeCount: s.episodeOrder ?? 0,
          episodes: [],
        }))
    } catch {
      return []
    }
  }

  async searchSeries(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    if (!config.tvmazeEnabled || isProviderRateLimited('tvmaze')) return []
    const requestConfigRevision = metadataProviderConfigRevision

    const { cleanTitle, extractedYear } = canonicalizeTitle(rawTitle)
    const targetYear = queryYear ?? extractedYear
    if (!cleanTitle) return []

    const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanTitle)}`
    try {
      await tvmazeLimiter.throttle()
      if (metadataProviderConfigRevision !== requestConfigRevision || !loadMetadataConfig().tvmazeEnabled) return []
      const raw = await fetchMetadata(url, null)
      // A retired provider configuration must not publish a late response or
      // failure into the current provider health state.
      if (metadataProviderConfigRevision !== requestConfigRevision || !loadMetadataConfig().tvmazeEnabled) return []
      if (raw === null) {
        recordProviderStatus('tvmaze', false, 'TVmaze series search request failed.')
        throw new MetadataProviderRequestError('request_failed')
      }
      let data: unknown
      try {
        data = JSON.parse(raw)
      } catch {
        recordProviderStatus('tvmaze', false, 'TVmaze series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response')
      }
      if (!Array.isArray(data)) {
        recordProviderStatus('tvmaze', false, 'TVmaze series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response')
      }
      if (data.some((item) => {
        if (!isPlainRecord(item) || !isPlainRecord(item.show)) return true
        const show = item.show
        if (typeof show.id !== 'number' || !Number.isSafeInteger(show.id) || show.id <= 0 || typeof show.name !== 'string') return true
        if (show.premiered != null && typeof show.premiered !== 'string') return true
        if (show.summary != null && typeof show.summary !== 'string') return true
        if (show.image != null && (!isPlainRecord(show.image) ||
          (show.image.medium != null && typeof show.image.medium !== 'string') ||
          (show.image.original != null && typeof show.image.original !== 'string'))) return true
        if (show.externals != null && (!isPlainRecord(show.externals) ||
          (show.externals.imdb != null && typeof show.externals.imdb !== 'string') ||
          (show.externals.thetvdb != null && (typeof show.externals.thetvdb !== 'number' ||
            !Number.isSafeInteger(show.externals.thetvdb) || show.externals.thetvdb <= 0)))) return true
        return false
      })) {
        recordProviderStatus('tvmaze', false, 'TVmaze series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response')
      }
      const shows = data as Array<{
        score: number
        show: {
          id: number
          name: string
          premiered?: string | null
          summary?: string | null
          externals?: { imdb?: string | null; thetvdb?: number | null } | null
          image?: { medium?: string | null; original?: string | null } | null
        }
      }>

      const results: MetadataSearchResult[] = []
      for (const item of shows.slice(0, 5)) {
        const show = item.show
        const showYear = show.premiered ? Number.parseInt(show.premiered.slice(0, 4), 10) : undefined
        const match = scoreArtworkMatch(cleanTitle, targetYear, show.name, showYear)
        if (match.status === 'verified' && match.confidence >= 0.65) {
          const posterUrl = show.image?.original || show.image?.medium
          // Provider nulls become omission at the domain model boundary.
          const cardPosterUrl = show.image?.medium || show.image?.original || undefined
          if (posterUrl) {
            results.push({
              provider: 'tvmaze',
              providerId: `tvmaze:${show.id}`,
              numericId: show.id,
              title: show.name,
              year: showYear,
              overview: show.summary ? htmlToText(show.summary) : undefined,
              posterUrl,
              cardPosterUrl,
              imdbId: show.externals?.imdb ?? undefined,
              thetvdbId: show.externals?.thetvdb ?? undefined,
              aspectRatio: '2:3',
              confidence: match.confidence,
              artworkType: 'series-poster',
            })
          }
        }
      }
      recordProviderStatus('tvmaze', true)
      return results
    } catch (error) {
      if (error instanceof MetadataProviderRequestError) throw error
      if (metadataProviderConfigRevision !== requestConfigRevision || !loadMetadataConfig().tvmazeEnabled) return []
      recordProviderStatus('tvmaze', false, 'TVmaze series search request failed.')
      throw new MetadataProviderRequestError('request_failed')
    }
  }

  async searchEpisodeStill(
    seriesTitle: string,
    seasonNumber: number,
    episodeNumber: number,
  ): Promise<string | null> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled) return null

    const { cleanTitle } = canonicalizeTitle(seriesTitle)
    if (!cleanTitle) return null

    const url = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(cleanTitle)}&embed=episodes`
    try {
      await tvmazeLimiter.throttle()
      if (!admitted()) return null
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return null
      if (!raw) return null
      const data = JSON.parse(raw) as {
        _embedded?: {
          episodes?: Array<{
            season: number
            number: number
            image?: { medium?: string; original?: string } | null
          }>
        }
      }
      const episodes = data._embedded?.episodes
      if (!Array.isArray(episodes)) return null

      const found = episodes.find((e) => e.season === seasonNumber && e.number === episodeNumber)
      if (found?.image) {
        return found.image.original || found.image.medium || null
      }
      return null
    } catch {
      return null
    }
  }

  async getSeriesDetails(showId: number): Promise<SeriesMetadataDetails | null> {
    return shareNativePersonTitleDetail('tvmaze','series',showId,generation=>this.getSeriesDetailsOwned(showId,generation))
  }
  private async getSeriesDetailsOwned(showId:number,expectedGeneration?:number):Promise<SeriesMetadataDetails|null>{
    if(inNativeShell())await hydrateMetadataCredentialsFromVault()
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled) return null

    const url = `https://api.tvmaze.com/shows/${showId}?embed=cast`
    try {
      await tvmazeLimiter.throttle()
      const portraitRequestGeneration=await capturePortraitGeneration('tvmaze','series',showId,expectedGeneration)
      if(!portraitRequestGeneration)return null
      if (!admitted()) return null
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return null
      if (!raw) return null
      const data = JSON.parse(raw) as {
        kinoraPersonPortraits?:unknown
        id: number
        name: string
        premiered?: string
        summary?: string
        genres?: string[]
        rating?: { average?: number }
        network?: { name?: string }
        schedule?: { time?: string; days?: string[] }
        image?: { medium?: string; original?: string } | null
        status?: string
        externals?: { imdb?: string; thetvdb?: number }
        _embedded?: {
          cast?: Array<{ person: { id?: number; name: string; image?: { original?: string; medium?: string } | null } }>
        }
      }

      if (data.id !== showId) return null
      const year = data.premiered ? Number.parseInt(data.premiered.slice(0, 4), 10) : undefined
      const overview = data.summary ? htmlToText(data.summary) : undefined
      const cast = Array.isArray(data._embedded?.cast)
        ? data._embedded.cast.slice(0, 8).flatMap(c => creditName(c?.person) ?? [])
        : []
      const broadcastSchedule =
        data.schedule?.days && data.schedule.days.length > 0
          ? `${data.schedule.days.join(', ')}${data.schedule.time ? ` at ${data.schedule.time}` : ''}`
          : undefined

      return {
        id: `tvmaze:${data.id}`,
        provider: 'tvmaze',
        providerId: data.id,
        tvmazeId: data.id,
        title: data.name,
        firstAirDate: data.premiered,
        year,
        overview,
        genres: Array.isArray(data.genres) ? data.genres : [],
        voteAverage: data.rating?.average,
        cast,
        people: admitPortraitPublication(tvmazePersonCredits(data._embedded?.cast),cast.map(name=>({name,role:'Cast' as const})),{title:data.name,year,imdbId:data.externals?.imdb},data.kinoraPersonPortraits,'tvmaze','series',showId,portraitRequestGeneration),
        network: data.network?.name,
        broadcastSchedule,
        posterUrl: data.image?.original || data.image?.medium,
        cardPosterUrl: data.image?.medium || data.image?.original,
        imdbId: data.externals?.imdb,
        thetvdbId: data.externals?.thetvdb,
        status: data.status,
        seasons: [],
      }
    } catch {
      return null
    }
  }

  async getSeriesEpisodes(showId: number): Promise<EpisodeMetadataDetails[]> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvmaze', config)
    if (!config.tvmazeEnabled) return []

    const url = `https://api.tvmaze.com/shows/${showId}/episodes`
    try {
      await tvmazeLimiter.throttle()
      if (!admitted()) return []
      const raw = await fetchMetadata(url, null)
      if (!admitted()) return []
      if (!raw) return []
      const data = JSON.parse(raw) as Array<{
        id: number
        season: number
        number: number
        name: string
        airdate?: string
        runtime?: number
        summary?: string
        image?: { medium?: string; original?: string } | null
      }>
      if (!Array.isArray(data)) return []

      return data.map((e) => ({
        id: `tvmaze:ep:${e.id}`,
        seasonNumber: e.season,
        episodeNumber: e.number,
        title: e.name,
        airDate: e.airdate,
        runtime: e.runtime,
        overview: e.summary ? htmlToText(e.summary) : undefined,
        stillUrl: e.image?.original || e.image?.medium,
      }))
    } catch {
      return []
    }
  }
}

export class TvdbProvider {
  readonly id = 'tvdb' as const
  readonly name = METADATA_ATTRIBUTIONS.tvdb.name
  // Tie reuse to the current in-memory vault object. Explicit connection
  // tests must always check the supplied credentials and never seed runtime auth.
  private readonly tokens = new WeakMap<VaultCredentials, { token: string; revision: number; expiresAt: number }>()

  private async authenticate(apiKey: string, pin?: string, probe = false): Promise<string | null> {
    const key = apiKey.trim()
    if (!key) return null
    const credentials = probe ? null : vaultMemoryCreds
    const revision = metadataProviderConfigRevision
    const admitted = captureLookupConsent('tvdb', loadMetadataConfig())
    const cached = credentials ? this.tokens.get(credentials) : undefined
    if (cached && cached.revision === revision && Date.now() < cached.expiresAt) return cached.token

    const payload: Record<string, string> = { apikey: key }
    if (pin && pin.trim()) payload.pin = pin.trim()

    await tvdbLimiter.throttle()
    if (!probe && !admitted()) return null
    const raw = await postMetadata('https://api4.thetvdb.com/v4/login', JSON.stringify(payload), null)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as { data?: { token?: string } }
      const token = parsed.data?.token
      if (!token) return null
      // TVDB v4 tokens remain valid for ~30 days; refresh every 12 hours in memory
      if (!probe && !admitted()) return null
      if (credentials) this.tokens.set(credentials, { token, revision, expiresAt: Date.now() + 12 * 3600 * 1000 })
      return token
    } catch {
      return null
    }
  }

  async testConnection(apiKey?: string, pin?: string): Promise<ConnectionTestReport> {
    const cfg = loadMetadataConfig()
    const key = (apiKey ?? cfg.tvdbApiKey ?? '').trim()
    const resolvedPin = (pin ?? cfg.tvdbPin ?? '').trim()
    if (!key) {
      return {
        ok: false,
        provider: 'tvdb',
        message: 'TheTVDB v4 API key is missing. Enter your registered API key (and subscriber PIN if required).',
      }
    }
    const start = performance.now()
    try {
      const token = await this.authenticate(key, resolvedPin, true)
      const latencyMs = Math.round(performance.now() - start)
      if (token) {
        recordProviderStatus('tvdb', true)
        return {
          ok: true,
          provider: 'tvdb',
          latencyMs,
          message: `Connected successfully (${latencyMs}ms). TheTVDB v4 token issued.`,
        }
      }
      recordProviderStatus('tvdb', false, 'TheTVDB v4 authentication failed.')
      return {
        ok: false,
        provider: 'tvdb',
        latencyMs,
        message: 'TheTVDB v4 refused authentication. Verify your API key and subscriber PIN.',
      }
    } catch {
      const latencyMs = Math.round(performance.now() - start)
      recordProviderStatus('tvdb', false, 'Unable to reach TheTVDB v4 API.')
      return {
        ok: false,
        provider: 'tvdb',
        latencyMs,
        message: 'Unable to reach TheTVDB v4 API. Check credentials and network.',
      }
    }
  }

  async searchSeriesWithOutcome(rawTitle: string, queryYear?: number): Promise<MetadataSeriesProviderSearchOutcome> {
    const config = loadMetadataConfig()
    if (!config.tvdbEnabled || !config.tvdbApiKey?.trim()) return { status: 'disabled', results: [] }
    if (isProviderRateLimited('tvdb')) return { status: 'rate-limited', results: [] }
    const requestRevision = metadataProviderConfigRevision
    try {
      const results = await this.searchSeriesChecked(rawTitle, queryYear)
      if (metadataProviderConfigRevision !== requestRevision) return { status: 'retired', results: [] }
      return results.length ? { status: 'results', results } : { status: 'empty', results: [] }
    } catch (error) {
      if (error instanceof MetadataProviderRequestError && error.provider === 'tvdb' && error.operation === 'searchSeries') {
        return { status: 'failed', results: [], failure: error }
      }
      throw error
    }
  }

  async searchSeries(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    return (await this.searchSeriesWithOutcome(rawTitle, queryYear)).results
  }

  private async searchSeriesChecked(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    if (!config.tvdbEnabled || !config.tvdbApiKey?.trim() || isProviderRateLimited('tvdb')) return []
    const requestConfigRevision = metadataProviderConfigRevision
    const key = config.tvdbApiKey.trim()
    const pin = config.tvdbPin?.trim() ?? ''

    const { cleanTitle, extractedYear } = canonicalizeTitle(rawTitle)
    const targetYear = queryYear ?? extractedYear
    if (!cleanTitle) return []

    try {
      const token = await this.authenticate(key, pin)
      const currentAfterAuth = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentAfterAuth.tvdbEnabled ||
        currentAfterAuth.tvdbApiKey?.trim() !== key || (currentAfterAuth.tvdbPin?.trim() ?? '') !== pin) return []
      if (!token) {
        recordProviderStatus('tvdb', false, 'TVDB series search request failed.')
        throw new MetadataProviderRequestError('request_failed', { provider: 'tvdb', operation: 'searchSeries' })
      }

      let url = `https://api4.thetvdb.com/v4/search?query=${encodeURIComponent(cleanTitle)}&type=series`
      if (targetYear) url += `&year=${targetYear}`
      await tvdbLimiter.throttle()
      const currentBeforeRequest = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentBeforeRequest.tvdbEnabled ||
        currentBeforeRequest.tvdbApiKey?.trim() !== key || (currentBeforeRequest.tvdbPin?.trim() ?? '') !== pin) return []
      const raw = await fetchMetadata(url, `Bearer ${token}`)
      const currentAfterResponse = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !currentAfterResponse.tvdbEnabled ||
        currentAfterResponse.tvdbApiKey?.trim() !== key || (currentAfterResponse.tvdbPin?.trim() ?? '') !== pin) return []
      if (raw === null) {
        recordProviderStatus('tvdb', false, 'TVDB series search request failed.')
        throw new MetadataProviderRequestError('request_failed', { provider: 'tvdb', operation: 'searchSeries' })
      }
      let data: unknown
      try {
        data = JSON.parse(raw)
      } catch {
        recordProviderStatus('tvdb', false, 'TVDB series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tvdb', operation: 'searchSeries' })
      }
      if (!isPlainRecord(data) || !Array.isArray(data.data) || data.data.some(item => {
        if (!isPlainRecord(item)) return true
        if (item.tvdb_id != null && (typeof item.tvdb_id !== 'string' || !/^\d+$/.test(item.tvdb_id) || !Number.isSafeInteger(Number(item.tvdb_id)) || Number(item.tvdb_id) <= 0)) return true
        if (item.name != null && typeof item.name !== 'string') return true
        if (item.year != null && typeof item.year !== 'string') return true
        if (item.overview != null && typeof item.overview !== 'string') return true
        if (item.image_url != null && typeof item.image_url !== 'string') return true
        return false
      })) {
        recordProviderStatus('tvdb', false, 'TVDB series search returned an invalid response.')
        throw new MetadataProviderRequestError('invalid_response', { provider: 'tvdb', operation: 'searchSeries' })
      }
      const shows = data.data as Array<{
        tvdb_id?: string | null
        name?: string | null
        year?: string | null
        overview?: string | null
        image_url?: string | null
      }>

      const results: MetadataSearchResult[] = []
      for (const item of shows.slice(0, 5)) {
        if (!item.name || !item.tvdb_id) continue
        const itemYear = item.year ? Number.parseInt(item.year, 10) || undefined : undefined
        const match = scoreArtworkMatch(cleanTitle, targetYear, item.name, itemYear)
        if (match.status === 'verified' && match.confidence >= 0.65 && item.image_url) {
          results.push({
            provider: 'tvdb',
            providerId: `tvdb:tv:${item.tvdb_id}`,
            numericId: Number(item.tvdb_id),
            title: item.name,
            year: itemYear,
            overview: item.overview ?? undefined,
            posterUrl: item.image_url,
            thetvdbId: Number(item.tvdb_id),
            aspectRatio: '2:3',
            confidence: match.confidence,
            artworkType: 'series-poster',
          })
        }
      }
      recordProviderStatus('tvdb', true)
      return results
    } catch (error) {
      if (error instanceof MetadataProviderRequestError && error.provider === 'tvdb' && error.operation === 'searchSeries') throw error
      const current = loadMetadataConfig()
      if (metadataProviderConfigRevision !== requestConfigRevision || !current.tvdbEnabled ||
        current.tvdbApiKey?.trim() !== key || (current.tvdbPin?.trim() ?? '') !== pin) return []
      recordProviderStatus('tvdb', false, 'TVDB series search request failed.')
      throw new MetadataProviderRequestError('request_failed', { provider: 'tvdb', operation: 'searchSeries' })
    }
  }

  async searchMovie(rawTitle: string, queryYear?: number): Promise<MetadataSearchResult[]> {
    const config = loadMetadataConfig()
    const admitted = captureLookupConsent('tvdb', config)
    if (!config.tvdbEnabled || !config.tvdbApiKey?.trim() || isProviderRateLimited('tvdb')) return []

    const { cleanTitle, extractedYear } = canonicalizeTitle(rawTitle)
    const targetYear = queryYear ?? extractedYear
    if (!cleanTitle) return []

    const token = await this.authenticate(config.tvdbApiKey, config.tvdbPin)
    if (!token) return []

    let url = `https://api4.thetvdb.com/v4/search?query=${encodeURIComponent(cleanTitle)}&type=movie`
    if (targetYear) url += `&year=${targetYear}`

    try {
      await tvdbLimiter.throttle()
      if (!admitted()) return []
      const raw = await fetchMetadata(url, `Bearer ${token}`)
      if (!admitted()) return []
      if (!raw) return []
      const data = JSON.parse(raw) as {
        data?: Array<{
          tvdb_id?: string
          name?: string
          year?: string
          overview?: string
          image_url?: string
        }>
      }
      if (!Array.isArray(data.data)) return []

      const results: MetadataSearchResult[] = []
      for (const item of data.data.slice(0, 5)) {
        if (!item.name || !item.tvdb_id) continue
        const itemYear = item.year ? Number.parseInt(item.year, 10) || undefined : undefined
        const match = scoreArtworkMatch(cleanTitle, targetYear, item.name, itemYear)
        if (match.status === 'verified' && match.confidence >= 0.65 && item.image_url) {
          results.push({
            provider: 'tvdb',
            providerId: `tvdb:m:${item.tvdb_id}`,
            numericId: Number.parseInt(item.tvdb_id, 10) || undefined,
            title: item.name,
            year: itemYear,
            overview: item.overview,
            posterUrl: item.image_url,
            aspectRatio: '2:3',
            confidence: match.confidence,
            artworkType: 'movie-poster',
          })
        }
      }
      recordProviderStatus('tvdb', true)
      return results
    } catch {
      return []
    }
  }
}

export const tmdbProvider = new TmdbProvider()
export const tvmazeProvider = new TvmazeProvider()
export const tvdbProvider = new TvdbProvider()

/**
 * Searches external metadata providers for movie artwork respecting configured priority and fallback.
 * Uses IMDb external ID first when provided for deterministic matching.
 * Strictly respects user configuration: returns empty array if no provider is enabled.
 */
export function normalizeArtworkImdbId(value?: string | null): string | undefined {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^tt\d{7,12}$/.test(normalized) ? normalized : undefined
}

/** No title fallback is permitted for an independently sourced owner. */
export async function searchExactArtworkMetadata(type: 'movie' | 'series', imdbId: string): Promise<MetadataSearchResult[]> {
  const id = normalizeArtworkImdbId(imdbId)
  if (!id) return []
  const revision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  const priority = type === 'movie' ? config.movieProviderPriority ?? ['tmdb', 'tvdb']
    : config.seriesProviderPriority ?? ['tmdb', 'tvmaze', 'tvdb']
  const result: MetadataSearchResult[] = []
  for (const provider of priority) {
    const found = provider === 'tmdb' && config.tmdbEnabled && config.tmdbApiKey.trim()
      ? await tmdbProvider.findByExternalId(id, 'imdb_id', type, true)
      : provider === 'tvmaze' && type === 'series' && config.tvmazeEnabled
        ? await tvmazeProvider.lookupByExternalId({ imdb: id }, true) : []
    if (revision !== metadataProviderConfigRevision) return []
    for (const item of found) {
      if (item.provider !== provider || normalizeArtworkImdbId(item.imdbId) !== id ||
          (item.artworkType !== type + '-poster' && item.artworkType !== type + '-backdrop') ||
          result.some(existing => existing.artworkType === item.artworkType)) continue
      result.push(item)
    }
    if (result.length === 2) break
  }
  return result
}

export async function searchMovieMetadata(
  title: string,
  year?: number,
  externalIds?: { imdbId?: string },
): Promise<MetadataSearchResult[]> {
  const revision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  const priority = config.movieProviderPriority ?? ['tmdb', 'tvdb']

  for (const prov of priority) {
    if (revision !== metadataProviderConfigRevision) return []
    if (prov === 'tmdb' && config.tmdbEnabled && config.tmdbApiKey.trim()) {
      if (externalIds?.imdbId) {
        const exact = await tmdbProvider.findByExternalId(externalIds.imdbId, 'imdb_id', 'movie')
        if (revision !== metadataProviderConfigRevision) return []
        if (exact.length > 0) return exact
      }
      let found: MetadataSearchResult[] = []
      try {
        found = await tmdbProvider.searchMovie(title, year)
        if (revision !== metadataProviderConfigRevision) return []
      } catch (error) {
        if (!(error instanceof MetadataProviderRequestError) || error.provider !== 'tmdb' || error.operation !== 'searchMovie') throw error
      }
      if (found.length > 0) return found
    }
    if (prov === 'tvdb' && config.tvdbEnabled && config.tvdbApiKey?.trim()) {
      const found = await tvdbProvider.searchMovie(title, year)
      if (revision !== metadataProviderConfigRevision) return []
      if (found.length > 0) return found
    }
  }
  return []
}

/**
 * Searches external metadata providers for television series artwork respecting configured priority and fallback.
 * Uses external IDs (IMDb / TheTVDB) before falling back to normalised title + year matching.
 * Combines results when a primary provider lacks landscape backdrops and a secondary provider supplies them.
 */
/** Detailed TVmaze search status plus successful fallback results. A current
 * TVDB failure is raised as a sanitized aggregate error only when no provider
 * returns results; TMDB adapter failures remain array-only here. Provider-setting
 * retirement applies to this aggregate call; direct rich-series resolution has
 * its own revision and cancellation contract. */
export async function searchSeriesMetadataWithTvmazeStatus(
  title: string,
  year?: number,
  externalIds?: { imdbId?: string; thetvdbId?: number },
): Promise<TvmazeAwareSeriesSearchOutcome> {
  const requestConfigRevision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  const priority = config.seriesProviderPriority ?? ['tmdb', 'tvmaze', 'tvdb']
  const collected: MetadataSearchResult[] = []
  let tvmazeFailure: TvmazeSeriesSearchFailure | null = null
  let tvdbFailure: TvdbSeriesSearchFailure | null = null
  const outcome = (): TvmazeAwareSeriesSearchOutcome => metadataProviderConfigRevision === requestConfigRevision
    ? { results: collected, tvmazeFailure, retired: false }
    : { results: [], tvmazeFailure: null, retired: true }

  for (const prov of priority) {
    if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
    if (prov === 'tmdb' && config.tmdbEnabled && config.tmdbApiKey.trim()) {
      let found: MetadataSearchResult[] = []
      if (externalIds?.imdbId) {
        found = await tmdbProvider.findByExternalId(externalIds.imdbId, 'imdb_id', 'series')
        if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
      } else if (externalIds?.thetvdbId) {
        found = await tmdbProvider.findByExternalId(String(externalIds.thetvdbId), 'tvdb_id', 'series')
        if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
      }
      if (found.length === 0) {
        try {
          found = await tmdbProvider.searchSeries(title, year)
        } catch (error) {
          if (!(error instanceof MetadataProviderRequestError) || error.provider !== 'tmdb' || error.operation !== 'searchSeries') throw error
        }
        if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
      }
      if (found.length > 0) {
        collected.push(...found)
        const hasPoster = collected.some((r) => r.artworkType === 'series-poster')
        const hasBackdrop = collected.some((r) => r.artworkType === 'series-backdrop')
        if (hasPoster && hasBackdrop) return outcome()
      }
    }

    if (prov === 'tvmaze' && config.tvmazeEnabled) {
      let found: MetadataSearchResult[] = []
      if (externalIds?.imdbId || externalIds?.thetvdbId) {
        found = await tvmazeProvider.lookupByExternalId({
          imdb: externalIds.imdbId,
          thetvdb: externalIds.thetvdbId,
        })
        if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
      }
      if (found.length === 0) {
        try {
          found = await tvmazeProvider.searchSeries(title, year)
        } catch (error) {
          if (!(error instanceof MetadataProviderRequestError) || error.provider !== 'tvmaze' || error.operation !== 'searchSeries') throw error
          if (metadataProviderConfigRevision === requestConfigRevision && loadMetadataConfig().tvmazeEnabled) {
            tvmazeFailure = { provider: 'tvmaze', operation: 'searchSeries', code: error.code }
          }
          found = []
        }
        if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
        // Enrich top TVmaze search result with landscape background from /shows/{id}/images
        const top = found[0]
        if (top?.numericId) {
          const imgs = await tvmazeProvider.getShowImages(top.numericId)
          if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
          if (imgs.backdropUrl) {
            top.backdropUrl = imgs.backdropUrl
            found.push({
              ...top,
              providerId: `${top.providerId}:backdrop`,
              backdropUrl: imgs.backdropUrl,
              aspectRatio: '16:9',
              artworkType: 'series-backdrop',
            })
          }
        }
      }
      if (found.length > 0) {
        for (const item of found) {
          if (!collected.some((c) => c.artworkType === item.artworkType)) {
            collected.push(item)
          }
        }
        const hasPoster = collected.some((r) => r.artworkType === 'series-poster')
        const hasBackdrop = collected.some((r) => r.artworkType === 'series-backdrop')
        if (hasPoster && hasBackdrop) return outcome()
      }
    }

    if (prov === 'tvdb' && config.tvdbEnabled && config.tvdbApiKey?.trim()) {
      const search = await tvdbProvider.searchSeriesWithOutcome(title, year)
      let found = search.results
      if (search.status === 'failed') {
        if (metadataProviderConfigRevision === requestConfigRevision && loadMetadataConfig().tvdbEnabled) {
          tvdbFailure = { provider: 'tvdb', operation: 'searchSeries', code: search.failure.code }
        }
      }
      if (metadataProviderConfigRevision !== requestConfigRevision) return outcome()
      if (found.length > 0) {
        for (const item of found) {
          if (!collected.some((c) => c.artworkType === item.artworkType)) {
            collected.push(item)
          }
        }
      }
    }
  }

  const finalOutcome = outcome()
  if (!finalOutcome.retired && collected.length === 0 && tvmazeFailure) {
    throw new TvmazeSeriesSearchError(tvmazeFailure,
      tvdbFailure ? [tvmazeFailure, tvdbFailure] : [tvmazeFailure])
  }
  if (!finalOutcome.retired && collected.length === 0 && tvdbFailure) {
    throw new MetadataSeriesSearchError([tvdbFailure])
  }
  return finalOutcome
}

/** Compatibility wrapper: existing consumers retain their array contract.
 * The TMDB and TVDB classes also expose typed outcome methods, but this legacy
 * aggregate still returns a plain array for their existing callers. */
export async function searchSeriesMetadata(
  title: string,
  year?: number,
  externalIds?: { imdbId?: string; thetvdbId?: number },
): Promise<MetadataSearchResult[]> {
  try {
    return (await searchSeriesMetadataWithTvmazeStatus(title, year, externalIds)).results
  } catch (error) {
    if (error instanceof MetadataSeriesSearchError) return []
    throw error
  }
}

// A provider's matching numeric detail ID is not by itself the user's
// title/edition identity. A returned exact IMDb ID, or exact title+year when
// no external ID was supplied, is required before rich artwork is registered.
export function matchesRichMetadataOwner(query:{title:string;year?:number;imdbId?:string},details:{title:string;year?:number;imdbId?:string}|null|undefined):boolean {
  if(!details)return false
  if(query.imdbId){const id=normalizeArtworkImdbId(query.imdbId);return Boolean(id&&normalizeArtworkImdbId(details.imdbId)===id)}
  const normalize=(title:string)=>title.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
  return typeof details.title==='string'&&Boolean(query.title.trim())&&query.year!==undefined&&details.year===query.year&&normalize(details.title)===normalize(query.title)
}

/**
 * Resolves rich movie metadata details (overview, cast, director, genres, poster, backdrop, logo).
 */
export async function resolveRichMovieDetails(query: {
  title: string
  year?: number
  imdbId?: string
  tmdbId?: number
}): Promise<MovieMetadataDetails | null> {
  if(inNativeShell())await hydrateMetadataCredentialsFromVault()
  const revision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  if (!config.tmdbEnabled || !config.tmdbApiKey.trim()) return null

  if (query.tmdbId) {
    const details=await tmdbProvider.getMovieDetails(query.tmdbId)
    if (revision !== metadataProviderConfigRevision) return null
    return matchesRichMetadataOwner(query,details)?details:null
  }
  const results = await searchMovieMetadata(query.title, query.year, { imdbId: query.imdbId })
  if (revision !== metadataProviderConfigRevision) return null
  const top = results.find((r) => r.provider === 'tmdb' && r.numericId)
  if (!top?.numericId) return null
  const details=await tmdbProvider.getMovieDetails(top.numericId)
  if (revision !== metadataProviderConfigRevision) return null
  return matchesRichMetadataOwner(query,details)?details:null
}

/**
 * Resolves rich series metadata details including seasons, episodes, episode stills, cast, and backdrops.
 * Automatically merges complementary data from TMDB and TVmaze when both are enabled.
 */
/** Typed, revision-owned title-search result for rich detail providers TMDB
 * and TVmaze. TVDB has no rich series-detail loader. External-ID/detail calls
 * retain their existing adapters. Signal suppresses publication, not transport. */
export async function resolveRichSeriesDetailsWithOutcome(query: {
  title: string
  year?: number
  imdbId?: string
  tmdbId?: number
  tvmazeId?: number
  thetvdbId?: number
  seasonNumber?: number
}, options: { signal?: AbortSignal } = {}): Promise<RichSeriesResolutionOutcome> {
  if(inNativeShell())await hydrateMetadataCredentialsFromVault()
  const requestConfigRevision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  const priority = config.seriesProviderPriority ?? ['tmdb', 'tvmaze', 'tvdb']
  let primary: SeriesMetadataDetails | null = null
  const providerFailures: RichSeriesProviderFailure[] = []
  const outcome = (details: SeriesMetadataDetails | null): RichSeriesResolutionOutcome => {
    if (options.signal?.aborted) return { status: 'cancelled', details: null, providerFailures: [] }
    if (metadataProviderConfigRevision !== requestConfigRevision) return { status: 'retired', details: null, providerFailures: [] }
    return { status: details ? 'resolved' : 'no-match', details, providerFailures: [...providerFailures] }
  }

  for (const prov of priority) {
    if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
    if (prov === 'tmdb' && config.tmdbEnabled && config.tmdbApiKey.trim()) {
      let tmdbId = query.tmdbId
      if (!tmdbId) {
        let found: MetadataSearchResult[] = []
        if (query.imdbId) {
          found = await tmdbProvider.findByExternalId(query.imdbId, 'imdb_id', 'series')
        } else {
          const search = await tmdbProvider.searchSeriesWithOutcome(query.title, query.year)
          if (search.status === 'retired') return outcome(null)
          if (search.status === 'failed') {
            providerFailures.push({ provider: 'tmdb', operation: 'searchSeries', code: search.failure.code })
          }
          found = search.results
        }
        if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
        tmdbId = found.find((f) => f.provider === 'tmdb' && f.numericId)?.numericId
      }
      if (tmdbId) {
        const details = await tmdbProvider.getSeriesDetails(tmdbId)
        if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
        if (details && matchesRichMetadataOwner(query,details)) {
          if (query.seasonNumber) {
            const season = await tmdbProvider.getSeasonDetails(tmdbId, query.seasonNumber)
            if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
            if (season) {
              const idx = details.seasons.findIndex((s) => s.seasonNumber === season.seasonNumber)
              if (idx >= 0) details.seasons[idx] = season
              else details.seasons.push(season)
            }
          }
          primary = details
          break
        }
      }
    }

    if (prov === 'tvmaze' && config.tvmazeEnabled) {
      let tvmazeId = query.tvmazeId
      if (!tvmazeId) {
        let found: MetadataSearchResult[] = []
        if (query.imdbId || query.thetvdbId) {
          found = await tvmazeProvider.lookupByExternalId({ imdb: query.imdbId, thetvdb: query.thetvdbId })
        } else {
          try {
            found = await tvmazeProvider.searchSeries(query.title, query.year)
          } catch (error) {
            if (!(error instanceof MetadataProviderRequestError) || error.provider !== 'tvmaze' || error.operation !== 'searchSeries') throw error
            if (metadataProviderConfigRevision === requestConfigRevision) providerFailures.push({ provider: 'tvmaze', operation: 'searchSeries', code: error.code })
          }
        }
        if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
        tvmazeId = found.find((f) => f.provider === 'tvmaze' && f.numericId)?.numericId
      }
      if (tvmazeId) {
        const details = await tvmazeProvider.getSeriesDetails(tvmazeId)
        if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
        if (details && matchesRichMetadataOwner(query,details)) {
          const [imgs, seasons, episodes] = await Promise.all([
            tvmazeProvider.getShowImages(tvmazeId),
            tvmazeProvider.getShowSeasons(tvmazeId),
            tvmazeProvider.getSeriesEpisodes(tvmazeId),
          ])
          if (options.signal?.aborted || metadataProviderConfigRevision !== requestConfigRevision) return outcome(null)
          if (imgs.backdropUrl && !details.backdropUrl) details.backdropUrl = imgs.backdropUrl
          if (imgs.posterUrl && !details.posterUrl) details.posterUrl = imgs.posterUrl
          const seasonMap = new Map<number, SeasonMetadataDetails>()
          for (const s of seasons) seasonMap.set(s.seasonNumber, s)
          for (const ep of episodes) {
            let s = seasonMap.get(ep.seasonNumber)
            if (!s) {
              s = { seasonNumber: ep.seasonNumber, name: `Season ${ep.seasonNumber}`, episodeCount: 0, episodes: [] }
              seasonMap.set(ep.seasonNumber, s)
            }
            s.episodes.push(ep)
            s.episodeCount = s.episodes.length
          }
          details.seasons = Array.from(seasonMap.values()).sort((a, b) => a.seasonNumber - b.seasonNumber)
          primary = details
          break
        }
      }
    }

  }

  const finalOutcome = outcome(primary)
  if (finalOutcome.status !== 'retired' && finalOutcome.status !== 'cancelled' &&
    !primary && providerFailures.length > 0) {
    throw new RichSeriesResolutionError(providerFailures)
  }
  return finalOutcome
}

/** Legacy resolver preserves its nullable details contract for current callers. */
export async function resolveRichSeriesDetails(query: {
  title: string
  year?: number
  imdbId?: string
  tmdbId?: number
  tvmazeId?: number
  thetvdbId?: number
  seasonNumber?: number
}, options: { signal?: AbortSignal } = {}): Promise<SeriesMetadataDetails | null> {
  try {
    return (await resolveRichSeriesDetailsWithOutcome(query, options)).details
  } catch (error) {
    if (error instanceof RichSeriesResolutionError) return null
    throw error
  }
}

/**
 * Discovers episode still artwork from enabled television providers (TMDB season details or TVmaze).
 */
export async function searchEpisodeStill(
  seriesTitle: string,
  seasonNumber: number,
  episodeNumber: number,
): Promise<string | null> {
  const revision = metadataProviderConfigRevision
  const config = loadMetadataConfig()
  if (config.tvmazeEnabled) {
    const still = await tvmazeProvider.searchEpisodeStill(seriesTitle, seasonNumber, episodeNumber)
    if (revision !== metadataProviderConfigRevision) return null
    if (still) return still
  }
  if (config.tmdbEnabled && config.tmdbApiKey.trim()) {
    let shows: MetadataSearchResult[] = []
    try {
      shows = await tmdbProvider.searchSeries(seriesTitle)
      if (revision !== metadataProviderConfigRevision) return null
    } catch (error) {
      if (!(error instanceof MetadataProviderRequestError) || error.provider !== 'tmdb' || error.operation !== 'searchSeries') throw error
    }
    const top = shows.find((s) => s.numericId)
    if (top?.numericId) {
      const season = await tmdbProvider.getSeasonDetails(top.numericId, seasonNumber)
      if (revision !== metadataProviderConfigRevision) return null
      const ep = season?.episodes.find((e) => e.episodeNumber === episodeNumber)
      if (ep?.stillUrl) return ep.stillUrl
    }
  }
  return null
}

/**
 * Tests connection to a specific metadata provider.
 */
export async function testProviderConnection(
  provider: ExternalProviderId,
  apiKey?: string,
  pin?: string,
): Promise<ConnectionTestReport> {
  if (provider === 'tmdb') {
    return tmdbProvider.testConnection(apiKey)
  }
  if (provider === 'tvdb') {
    return tvdbProvider.testConnection(apiKey, pin)
  }
  return tvmazeProvider.testConnection()
}

/**
 * Completely revokes and clears saved metadata credentials (TMDB and TVDB).
 */
export async function clearMetadataCredentials(): Promise<void> {
  if(!inNativeShell()){nativeMetadataHydration=null;nativeMetadataHydrationSettled=false;nextNativeMetadataRetry=0;portraitConsentChecked=false;portraitConsentMismatch=false}
  await refreshNativePortraitConsent(false)
  await clearMetadataCredentialsVault()
  const current = loadMetadataConfig()
  vaultMemoryCreds = { ...vaultMemoryCreds, tmdbApiKey: '', tvdbApiKey: '', tvdbPin: '', opensubtitlesApiKey: '' }
  metadataCredentialSaveStatus = 'unknown'
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kinora:metadata-credential-status-changed'))
  await saveMetadataConfig({
    ...current,
    tmdbApiKey: '',
    tmdbEnabled: false,
    tvdbApiKey: '',
    tvdbPin: '',
    tvdbEnabled: false,
    opensubtitlesApiKey: '',
  })
  if(inNativeShell())await refreshNativePortraitConsent(true)
}
