// encryptedBackup.ts - Secure AES-GCM 256-bit encrypted backup and migration engine for Kinora.
// Encapsulates application preferences, playlists, bouquets, smart collections, watch history,
// custom artwork, EPG mappings, and user settings into an encrypted .kinorabackup container.
// Built strictly on the standard Web Crypto API with zero runtime dependencies.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { hasDuplicateJsonKeys } from './jsonKeys'
import { planBookProgressRestore, readingProgressStorageKey } from './bookParser'
import { aiVoiceConfigStorageKey } from './aiVoiceStorageKey'
import { planPortableMediaServerRestore } from './portableMediaServerBackup'
import { getBouquetStorageKey } from './bouquetManager'
import { getSmartCollectionStorageKey } from './smartCollections'
import { parseBackupBouquets, parseBackupSmartCollections } from './backupCollectionRestore'
import { podcastStorageKey, PODCAST_PROGRESS_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from './podcast/storage'
import { clearPodcastProfileVault, inNativeShell, loadPodcastProfileVault, savePodcastProfileVault } from './native'
import {
  localMusicPlaylistStorageKey, mergeLocalMusicPlaylists, parseLocalMusicPlaylists,
  readLocalMusicPlaylists, writeLocalMusicPlaylists, type LocalMusicPlaylist,
} from './localMusicPlaylists'
import { reloadPodcastProfile } from '../state/podcastSubscriptions'
import { parseCustomArtworkRecords } from '../state/customArtwork'
import { OPDS_CATALOGS_STORAGE_KEY, parseOpdsCatalogues } from '../state/opdsCatalogs'
import { calibrationStorageKey, parseCalibrationDocument, readCalibration, type CalibrationDocument } from './playerCalibration'
import { readSubtitleAppearance, subtitleAppearanceKey, parseSubtitleAppearanceDocument as parseBackupSubtitleAppearance, type SubtitleAppearanceDocument as BackupSubtitleAppearance } from './subtitleAppearance'

const hasNativeShell = () => typeof inNativeShell === 'function' && inNativeShell()

export interface BackupLocalLibrary {
  id: string
  name: string
  path?: string
  kind?: string
  folders?: string[]
  mediaType?: 'movies' | 'tv' | string
  lastScannedAt?: number | null
  autoScan?: boolean
  scanIntervalHours?: number
}

const backupRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Empty preference patches contain nothing to apply; explicit replacement records remain valid. */
export function hasRestorableBackupPreferences(payload: KinoraBackupPayload | null): boolean {
  return Boolean(payload && (
    (backupRecord(payload.prefs) && Object.keys(payload.prefs).length > 0) ||
    backupRecord(payload.userPreferences) || parseCalibrationDocument(payload.playbackCalibration) !== null || parseBackupSubtitleAppearance(payload.subtitleAppearance) !== null || Boolean(payload.platformConfig?.mode || payload.platformConfig?.serverUrl) ||
    backupRecord(payload.aiVoiceConfig) || Array.isArray(payload.whatsNewSeen)
  ))
}

export interface KinoraBackupPayload {
  app: 'Kinora'
  version: 2 | 3
  exportedAt: string
  prefs: Record<string, unknown>
  library: Record<string, unknown>
  userPreferences?: Record<string, unknown>
  playbackCalibration?: CalibrationDocument
  subtitleAppearance?: BackupSubtitleAppearance
  personalMedia?: unknown
  bouquets?: unknown
  xtreamFallback?: unknown
  smartCollections?: unknown
  savedSources?: unknown
  nativeSourcesState?: unknown
  guideMappings?: unknown
  customArtwork?: unknown
  channelOrganization?: unknown
  dvrRules?: unknown
  dvrConfig?: unknown
  localLibraries?: BackupLocalLibrary[]
  localMusicPlaylists?: LocalMusicPlaylist[]
  mediaServers?: unknown
  podcastSubscriptions?: unknown
  podcastProgress?: unknown
  opdsCatalogs?: unknown
  readingProgress?: unknown
  stalkerPortals?: unknown
  platformConfig?: {
    mode?: string
    serverUrl?: string | null
  }
  aiVoiceConfig?: {
    microphoneEnabled?: boolean
    spokenResponsesEnabled?: boolean
    voiceLanguage?: string
    providerKind?: string
    providerEndpoint?: string
    providerModel?: string
  }
  whatsNewSeen?: string[]
  checksum?: string
  deviceInfo?: {
    platform?: string
    version?: string
    arch?: string
  }
}

export interface BackupHistoryEntry {
  id: string
  action: 'export' | 'restore'
  timestamp: string
  version: string
  summary: string
}

export const BACKUP_HISTORY_STORAGE_KEY = 'kinora.backup_history.v1'
const HISTORY_LIMIT=12
const HISTORY_MAX_CHARS=64*1024
const validHistoryProfile=(id:unknown):id is string=>typeof id==='string'&&id.length>=1&&id.length<=80&&!/[^a-zA-Z0-9_-]/.test(id)
const backupHistoryKey=(profileId:string):string|null=>validHistoryProfile(profileId)
  ? profileId==='default'?BACKUP_HISTORY_STORAGE_KEY:`${BACKUP_HISTORY_STORAGE_KEY}.${profileId}`
  : null
const boundedHistoryText=(value:unknown,max:number):value is string=>
  typeof value==='string'&&value.length<=max&&value.trim().length>0&&!/[\u0000-\u001f\u007f]/.test(value)
function parseBackupHistoryRow(value:unknown):BackupHistoryEntry|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const row=value as Record<string,unknown>
  if(typeof row.id!=='string'||!row.id.startsWith('bk-')||row.id.length<4||row.id.length>128||/[^a-zA-Z0-9_-]/.test(row.id)||
    (row.action!=='export'&&row.action!=='restore')||
    typeof row.timestamp!=='string'||row.timestamp.length!==24||
    !boundedHistoryText(row.version,64)||!boundedHistoryText(row.summary,512))return null
  const time=Date.parse(row.timestamp)
  if(!Number.isFinite(time)||new Date(time).toISOString()!==row.timestamp)return null
  // Only retain the actual documented fields; never replay hidden metadata.
  return {id:row.id,action:row.action,timestamp:row.timestamp,version:row.version,summary:row.summary}
}
export function loadBackupHistory(profileId='default'):BackupHistoryEntry[]{
  const key=backupHistoryKey(profileId)
  if(!key||typeof localStorage==='undefined')return []
  try{
    const raw=localStorage.getItem(key)
    if(!raw||raw.length>HISTORY_MAX_CHARS)return []
    const parsed:unknown=JSON.parse(raw)
    if(!Array.isArray(parsed))return []
    const ids=new Set<string>(),rows:BackupHistoryEntry[]=[]
    for(const value of parsed){
      const row=parseBackupHistoryRow(value)
      if(!row||ids.has(row.id))continue
      ids.add(row.id)
      rows.push(row)
      if(rows.length===HISTORY_LIMIT)break
    }
    return rows
  }catch{return []}
}

export function recordBackupHistory(action:'export'|'restore',version:string,summary:string,profileId='default'):void{
  const key=backupHistoryKey(profileId)
  if(!key||typeof localStorage==='undefined')return
  try{
    const current=loadBackupHistory(profileId)
    const baseId=`bk-${crypto.randomUUID()}`
    // Even an improbable collision must not replace a previous receipt.
    let id=baseId,suffix=1
    while(current.some(row=>row.id===id))id=`${baseId}-${suffix++}`
    const row=parseBackupHistoryRow({id,action,timestamp:new Date().toISOString(),version,summary})
    if(!row)return
    localStorage.setItem(key,JSON.stringify([row,...current].slice(0,HISTORY_LIMIT)))
  }catch{/* Best-effort history never grants backup success authority. */}
}

export interface BackupInspectionReport {
  app: 'Kinora'
  version: number
  exportedAt: string
  itemCounts: {
    favourites: number
    watchlist: number
    history: number
    collections: number
    sources: number
    guides: number
    guideMappings: number
    bouquets: number
    smartCollections: number
    customArtwork: number
    dvrRules: number
    localLibraries: number
    localMusicPlaylists?: number
    mediaServers: number
    podcastSubscriptions: number
    opdsCatalogs: number
    readingBooks?: number
    stalkerPortals: number
  }
  compatibility: {
    isCompatible: boolean
    migrationNeeded: boolean
    warnings: string[]
  }
}

export interface RestoreSelectionOptions {
  restorePrefs: boolean
  restoreLibrary: boolean
  restoreSources: boolean
  restoreBouquets: boolean
  restoreSmartCollections: boolean
  restorePersonalMedia: boolean
  restoreCustomArtwork?: boolean
  restoreDvr?: boolean
  restoreMediaServers?: boolean
  restorePodcasts?: boolean
  restoreLocalMusicPlaylists?: boolean
  restoreOpds?: boolean
  restoreStalker?: boolean
}

const MAGIC_HEADER = 'KINORA_BACKUP_V1'
const MAGIC_BYTES = new TextEncoder().encode(MAGIC_HEADER) // 16 bytes
const SALT_LENGTH = 16
const IV_LENGTH = 12
const PBKDF2_ITERATIONS = 100000

/**
 * Derives an AES-GCM 256-bit CryptoKey from a user passphrase and random salt
 * using PBKDF2 with HMAC-SHA-256.
 */
async function deriveEncryptionKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  )

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Computes a SHA-256 hex digest of a JSON string for integrity verification.
 */
export async function computePayloadChecksum(payload: KinoraBackupPayload): Promise<string> {
  const clone = { ...payload }
  delete clone.checksum
  const str = JSON.stringify(clone)
  const bytes = new TextEncoder().encode(str)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const hashArray = Array.from(new Uint8Array(hash))
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Encrypts a Kinora backup payload with a passphrase, producing a binary ArrayBuffer
 * containing the magic header, salt, IV, and AES-GCM ciphertext.
 */
export async function encryptBackupPayload(
  payload: KinoraBackupPayload,
  passphrase: string,
): Promise<ArrayBuffer> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Backup passphrase must be at least 4 characters long.')
  }

  // Calculate and attach tamper-evident checksum
  const checksum = await computePayloadChecksum(payload)
  const finalPayload: KinoraBackupPayload = {
    ...payload,
    version: 3,
    checksum,
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH))
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const key = await deriveEncryptionKey(passphrase, salt)

  const jsonString = JSON.stringify(finalPayload)
  const plaintextBytes = new TextEncoder().encode(jsonString)

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintextBytes,
  )

  const ciphertextBytes = new Uint8Array(ciphertext)
  const totalLength = MAGIC_BYTES.length + SALT_LENGTH + IV_LENGTH + ciphertextBytes.length
  const output = new Uint8Array(totalLength)

  let offset = 0
  output.set(MAGIC_BYTES, offset)
  offset += MAGIC_BYTES.length

  output.set(salt, offset)
  offset += SALT_LENGTH

  output.set(iv, offset)
  offset += IV_LENGTH

  output.set(ciphertextBytes, offset)

  return output.buffer
}

/**
 * Decrypts a binary .kinorabackup container using the provided passphrase.
 * Validates the file header, extracts salt and IV, and decrypts the AES-GCM payload.
 */
export async function decryptBackupPayload(
  buffer: ArrayBuffer,
  passphrase: string,
): Promise<KinoraBackupPayload> {
  if (!passphrase) {
    throw new Error('A passphrase is required to decrypt this backup.')
  }

  const minLength = MAGIC_BYTES.length + SALT_LENGTH + IV_LENGTH + 16 // 16 bytes min tag
  if (buffer.byteLength < minLength) {
    throw new Error('Corrupted or invalid backup file: file too short.')
  }

  const bytes = new Uint8Array(buffer)

  // Verify magic header
  for (let i = 0; i < MAGIC_BYTES.length; i++) {
    if (bytes[i] !== MAGIC_BYTES[i]) {
      throw new Error('Invalid backup file: missing Kinora container signature.')
    }
  }

  let offset = MAGIC_BYTES.length
  const salt = bytes.slice(offset, offset + SALT_LENGTH)
  offset += SALT_LENGTH

  const iv = bytes.slice(offset, offset + IV_LENGTH)
  offset += IV_LENGTH

  const ciphertext = bytes.slice(offset)

  try {
    const key = await deriveEncryptionKey(passphrase, salt)
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext,
    )

    const jsonString = new TextDecoder('utf-8', { fatal: true }).decode(decrypted)
    if (hasDuplicateJsonKeys(jsonString)) throw new Error('Invalid backup contents: ambiguous duplicate JSON keys.')
    const payload = JSON.parse(jsonString) as KinoraBackupPayload

    if (!payload || payload.app !== 'Kinora' || typeof payload.prefs !== 'object') {
      throw new Error('Invalid backup contents.')
    }

    // If checksum exists, verify it
    if (payload.checksum) {
      const computed = await computePayloadChecksum(payload)
      if (computed !== payload.checksum) {
        throw new Error('Integrity validation failed: backup contents have been altered or corrupted.')
      }
    }

    return payload
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes('Invalid backup contents') || err.message.includes('Integrity validation'))) {
      throw err
    }
    throw new Error('Incorrect passphrase or damaged backup file.')
  }
}

/**
 * Inspects a decrypted backup payload and provides a structured pre-flight validation report.
 */
export function inspectBackupPayload(
  payload: KinoraBackupPayload,
  missingLocalPaths: string[] = [],
): BackupInspectionReport {
  const warnings: string[] = []
  let migrationNeeded = false
  let isCompatible = true

  if (!Number.isFinite(payload.version) || payload.version > 3) {
    warnings.push(
      `Incompatible backup schema version (v${payload.version}). Update Kinora to a newer version before restoring this archive.`,
    )
    isCompatible = false
  } else if (payload.version < 3) {
    warnings.push('Legacy backup schema detected (v2). Auto-upgraded to current schema during restore.')
    migrationNeeded = true
  }

  if (payload.playbackCalibration === undefined) {
    warnings.push('Saved playback calibrations are not included in this archive. Current calibrations will be kept.')
  } else if (!parseCalibrationDocument(payload.playbackCalibration)) {
    warnings.push('This archive contains invalid playback calibrations. Deselect Preferences to restore other sections.')
  } else {
    warnings.push('Selecting Preferences replaces saved playback calibrations for the current profile with those included in this archive, including an explicitly empty calibration set. Other profiles and legacy unowned calibrations are not changed.')
  }

  if (payload.subtitleAppearance !== undefined) {
    warnings.push(parseBackupSubtitleAppearance(payload.subtitleAppearance)
      ? 'Selecting Preferences also restores the included saved subtitle appearance for the current profile only.'
      : 'This archive contains invalid subtitle appearance. Deselect Preferences to restore other sections.')
  }

  const lib = payload.library as Record<string, unknown> | undefined
  const favourites = Array.isArray(lib?.favourites) ? lib.favourites.length : 0
  const watchlist = Array.isArray(lib?.watchlist) ? lib.watchlist.length : 0
  const history = Array.isArray(lib?.history) ? lib.history.length : 0
  const collections = Array.isArray(lib?.collections) ? lib.collections.length : 0

  const nativeState = payload.nativeSourcesState as {
    sources?: { origin?: string }[]
    guides?: unknown[]
    mappings?: unknown[]
    xtreamSources?: unknown[]
  } | undefined

  let sources = 0
  if (Array.isArray(nativeState?.sources)) {
    sources = nativeState.sources.length
  } else if (Array.isArray(payload.savedSources) && payload.savedSources.length > 0) {
    sources = payload.savedSources.length
    warnings.push(`${sources} source ${sources === 1 ? 'summary is' : 'summaries are'} present without restorable native source definitions.`)
  }

  const guides = Array.isArray(nativeState?.guides) ? nativeState.guides.length : 0
  const guideMappings = Array.isArray(nativeState?.mappings)
    ? nativeState.mappings.length
    : Array.isArray(payload.guideMappings)
    ? payload.guideMappings.length
    : 0

  if (Array.isArray(nativeState?.xtreamSources) && nativeState.xtreamSources.length > 0) {
    warnings.push(
      `Xtream providers (${nativeState.xtreamSources.length}): provider passwords are excluded from portable backups; reconnect accounts after restore.`,
    )
    migrationNeeded = true
  }

  if (Array.isArray(nativeState?.sources) && nativeState.sources.some((s) => s.origin === 'file')) {
    warnings.push('One or more file-based playlists are included: re-import the local .m3u file if stream URLs need refreshing.')
  }

  const bouquets = parseBackupBouquets(payload.bouquets)?.bouquets.length ?? 0
  const smartCollections = parseBackupSmartCollections(payload.smartCollections)?.collections.length ?? 0

  let customArtwork = 0
  if (payload.customArtwork && typeof payload.customArtwork === 'object') {
    customArtwork = Object.keys(payload.customArtwork as object).length
  }

  const dvrRules = Array.isArray(payload.dvrRules) ? payload.dvrRules.length : 0
  const localLibraries = Array.isArray(payload.localLibraries) ? payload.localLibraries.length : 0
  let localMusicPlaylists: number | undefined
  if (payload.localMusicPlaylists !== undefined) {
    try {
      localMusicPlaylists = parseLocalMusicPlaylists(payload.localMusicPlaylists).length
      if (localMusicPlaylists > 0) warnings.push('Local music playlists contain track references, not audio files. Rescan the same music folders after restoring to make the tracks available.')
    } catch {
      warnings.push('This archive contains invalid local music playlists. Uncheck that section to restore the other data.')
    }
  }
  const mediaServers = Array.isArray(payload.mediaServers) ? payload.mediaServers.length : 0
  const podcastData = payload.podcastSubscriptions as { subscriptions?: unknown } | null
  const podcastSubscriptions = Array.isArray(payload.podcastSubscriptions)
    ? payload.podcastSubscriptions.length
    : Array.isArray(podcastData?.subscriptions) ? podcastData.subscriptions.length : 0
  const opdsCatalogs = Array.isArray(payload.opdsCatalogs) ? payload.opdsCatalogs.length : 0
  const readingBooks =
    payload.readingProgress && typeof payload.readingProgress === 'object'
      ? Object.keys(payload.readingProgress as object).length
      : 0
  const stalkerPortals = Array.isArray(payload.stalkerPortals) ? payload.stalkerPortals.length : 0

  if (payload.platformConfig?.serverUrl) {
    warnings.push('Kinora Server URL is included without device auth tokens: re-pair this device with the server PIN after restore.')
    migrationNeeded = true
  }

  if (mediaServers > 0) {
    warnings.push(`Media servers (${mediaServers}): Configurations only. Existing connections are preserved; newly restored addresses require fresh sign-in. Conflicting identities stop the restore.`)
  }

  if (stalkerPortals > 0) {
    warnings.push(`Stalker portals (${stalkerPortals}): Portal MAC addresses are restored; verify portal authorization on your network.`)
  }

  if (missingLocalPaths.length > 0) {
    warnings.push(
      `Missing local media folder(s) on this device (${missingLocalPaths.length}): ${missingLocalPaths.slice(0, 3).join(', ')}. Selected local folders cannot be restored until these paths are available. Deselect Sources to restore other sections.`,
    )
    migrationNeeded = true
  }

  if (payload.deviceInfo?.platform && typeof window !== 'undefined') {
    const currentPlatform = navigator.userAgent
    if (!currentPlatform.toLowerCase().includes(payload.deviceInfo.platform.toLowerCase())) {
      warnings.push(`Cross-device migration: Created on ${payload.deviceInfo.platform}, restoring on current system.`)
    }
  }

  return {
    app: payload.app,
    version: payload.version,
    exportedAt: payload.exportedAt,
    itemCounts: {
      favourites,
      watchlist,
      history,
      collections,
      sources,
      guides,
      guideMappings,
      bouquets,
      smartCollections,
      customArtwork,
      dvrRules,
      localLibraries,
      localMusicPlaylists,
      mediaServers,
      podcastSubscriptions,
      opdsCatalogs,
      readingBooks,
      stalkerPortals,
    },
    compatibility: {
      isCompatible,
      migrationNeeded,
      warnings,
    },
  }
}

/**
 * Helper to download an encrypted backup file as .kinorabackup.
 */
export function triggerBackupDownload(buffer: ArrayBuffer, filenamePrefix = 'kinora-vault'): void {
  const blob = new Blob([buffer], { type: 'application/octet-stream' })
  const dateStr = new Date().toISOString().slice(0, 10)
  const filename = `${filenamePrefix}-${dateStr}.kinorabackup`

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export interface TransactionalRestoreStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export interface TransactionalRestoreLocalLib {
  id: string
  name: string
  folders: string[]
  mediaType: 'movies' | 'tv' | 'music'
  lastScannedAt: number | null
  autoScan: boolean
  scanIntervalHours: number
}

/** A durable receipt must establish all persisted folder fields, not only IDs.
 * Sort records by identity, retaining folder ordering and exact values. */
function localFolderFingerprint(value: unknown): string | null {
  if(!Array.isArray(value))return null
  const ids=new Set<string>()
  const rows:Array<[string,string,string[],string,number|null,boolean,number]>=[]
  for(const item of value){
    if(!item||typeof item!=='object'||Array.isArray(item))return null
    const r=item as Record<string,unknown>
    if(typeof r.id!=='string'||!r.id.trim()||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||
      !Array.isArray(r.folders)||!r.folders.length||!r.folders.every(path=>typeof path==='string'&&path.trim())||
      typeof r.mediaType!=='string'||!['movies','tv','music'].includes(r.mediaType)||
      !(r.lastScannedAt===null||typeof r.lastScannedAt==='number'&&Number.isSafeInteger(r.lastScannedAt))||
      typeof r.autoScan!=='boolean'||typeof r.scanIntervalHours!=='number'||!Number.isSafeInteger(r.scanIntervalHours)||
      r.scanIntervalHours<0||r.scanIntervalHours>0xffffffff)return null
    ids.add(r.id)
    rows.push([r.id,r.name,[...r.folders],r.mediaType,r.lastScannedAt,r.autoScan,r.scanIntervalHours])
  }
  rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)
  return JSON.stringify(rows)
}

function matchesLocalFolderWrite(receipt:unknown,requested:TransactionalRestoreLocalLib):receipt is TransactionalRestoreLocalLib{
  if(localFolderFingerprint([receipt])===null)return false
  const r=receipt as TransactionalRestoreLocalLib
  // Rust canonicalizes each folder; the same number of ordered paths is
  // expected, but their spelling need not match the imported path.
  return r.id===requested.id&&r.name===requested.name&&r.mediaType===requested.mediaType&&
    r.lastScannedAt===requested.lastScannedAt&&r.autoScan===requested.autoScan&&
    r.scanIntervalHours===requested.scanIntervalHours&&r.folders.length===requested.folders.length
}

/** Stable JSON equality for durable receipt comparisons; array order is semantic. */
function restoreFingerprint(value:unknown):string|null{
  try{
    if(value===undefined)return null
    const ordered=(v:unknown):unknown=>Array.isArray(v)?v.map(ordered):
      v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,ordered(x)])):v
    return JSON.stringify(ordered(value))??null
  }catch{return null}
}
const sameRestoreValue=(a:unknown,b:unknown)=>{
  const first=restoreFingerprint(a),second=restoreFingerprint(b)
  return first!==null&&second!==null&&first===second
}

export interface TransactionalRestoreAdapters<TPrefs, TLibrary, TPersonalMedia, TSavedState, TDvrConfig, TDvrRule extends { id: string }> {
  profileId: string
  /** Refuse mutations when the selected profile or review no longer owns the operation. */
  isCurrentOwner?: () => boolean
  /** Actual renderer mutation lease remains held until rollback finishes. */
  isMutationLeaseCurrent?: () => boolean
  progressStorageKey: string
  aiVoiceStorageKey: string
  storage?: TransactionalRestoreStorage | null
  getPrefs: () => TPrefs
  readPrefsReceipt?: () => unknown
  /** Current profile-owned canonical preference receipt, held through recovery. */
  userPreferenceRestore?: { apply: () => boolean; verifyAndPublish: () => boolean; recover: () => boolean }
  importPrefs: (prefs: TPrefs) => void | boolean
  getLibrary: () => TLibrary
  readLibraryReceipt?: () => unknown
  /** Actual library owner restores the exact prior raw receipt only if the
   * attempted bytes are still owned. It may recover from an uncertain readback. */
  restoreLibraryReceipt?: (previousRaw: unknown, expectedWrittenRaw: unknown) => boolean
  importLibrary: (library: TLibrary) => void | boolean
  prepareLibrary?: (backup: unknown, current: TLibrary) => { ok: true; library: TLibrary | null } | { ok: false }
  exportPersonalMedia?: () => TPersonalMedia | undefined
  importPersonalMedia?: (media: TPersonalMedia) => void | boolean
  loadSources: () => Promise<TSavedState | null>
  saveSources: (saved: TSavedState) => Promise<void>
  /** Actual native adapter normalizes known fields before comparing durable receipts. */
  normalizeSourcesReceipt?: (saved: TSavedState) => TSavedState
  /** Actual native folder IPC must return a typed receipt; void adapters are supported for legacy callers/tests. */
  requireLocalFolderWriteReceipt?: boolean
  getLocalLibraries: () => Promise<TransactionalRestoreLocalLib[]>
  saveLocalLibrary: (lib: TransactionalRestoreLocalLib) => Promise<unknown>
  deleteLocalLibrary: (libraryId: string) => Promise<unknown>
  checkLocalPathsExist: (paths: string[]) => Promise<boolean[]>
  dvrGetConfig: () => Promise<TDvrConfig | null>
  dvrReadCurrentConfig?: () => Promise<TDvrConfig|null>
  dvrReadCurrentRules?: () => Promise<TDvrRule[]>
  dvrSaveConfig: (cfg: TDvrConfig) => Promise<unknown>
  dvrGetRules: () => Promise<TDvrRule[]>
  dvrSaveRule: (rule: TDvrRule) => Promise<unknown>
  dvrDeleteRule: (ruleId: string) => Promise<unknown>
}

export class BackupRestoreError extends Error {
  constructor(cause: unknown, readonly rollbackComplete: boolean) {
    super(cause instanceof Error ? cause.message : 'Restore failed.', { cause })
    this.name = 'BackupRestoreError'
  }
}

/**
 * Executes a transactional restore across React store state, profile-scoped localStorage,
 * and native Rust stores (saved sources, local media libraries, DVR config & rules).
 * Snapshots every affected store before mutation and rolls back every store if any write fails.
 */
export async function executeTransactionalRestore<
  TPrefs,
  TLibrary,
  TPersonalMedia,
  TSavedState,
  TDvrConfig,
  TDvrRule extends { id: string },
>(
  payload: KinoraBackupPayload,
  options: RestoreSelectionOptions,
  adapters: TransactionalRestoreAdapters<TPrefs, TLibrary, TPersonalMedia, TSavedState, TDvrConfig, TDvrRule>,
): Promise<void> {
  const { profileId, progressStorageKey, aiVoiceStorageKey, storage } = adapters
  const assertOwner=()=>{
    if(adapters.isCurrentOwner&&!adapters.isCurrentOwner())throw new Error('The active profile or backup review changed. No changes were made.')
  }
  const assertMutationOwner=()=>{
    if(adapters.isMutationLeaseCurrent&&!adapters.isMutationLeaseCurrent())throw new Error('The restoration owner changed. Further writes were stopped.')
  }
  assertOwner()
  assertMutationOwner()

  if (!Number.isFinite(payload.version) || payload.version > 3) {
    throw new Error(`Unsupported backup schema version (v${payload.version}). Update Kinora before restoring.`)
  }

  if (options.restorePrefs && payload.userPreferences && !adapters.userPreferenceRestore) throw Error('User preference authority unavailable. No changes were made.')
  const restoreCalibration = options.restorePrefs && payload.playbackCalibration !== undefined
  const restoredCalibration = restoreCalibration ? parseCalibrationDocument(payload.playbackCalibration) : null
  if (restoreCalibration && (!restoredCalibration || !storage))
    throw new Error('The selected playback calibrations are invalid or storage is unavailable. No changes were made.')
  const calibrationKey = calibrationStorageKey(profileId)
  const calibrationBaseline = restoreCalibration && storage ? readCalibration(storage, profileId) : null
  if (restoreCalibration && !calibrationBaseline)
    throw new Error('Current profile playback calibrations could not be verified. No changes were made.')

  const restoreSubtitleAppearance=options.restorePrefs && payload.subtitleAppearance!==undefined
  const restoredSubtitleAppearance=restoreSubtitleAppearance ? parseBackupSubtitleAppearance(payload.subtitleAppearance) : null
  if(restoreSubtitleAppearance&&(!restoredSubtitleAppearance||!storage))
    throw new Error('The selected subtitle appearance is invalid or storage is unavailable. No changes were made.')
  const subtitleKey=subtitleAppearanceKey(profileId)
  const subtitleBaseline=restoreSubtitleAppearance&&storage ? readSubtitleAppearance(storage,profileId) : null
  if(restoreSubtitleAppearance&&subtitleBaseline?.status!=='ready')
    throw new Error('Current profile subtitle appearance could not be verified. No changes were made.')

  if (options.restorePrefs && !hasRestorableBackupPreferences(payload))
    throw new Error('The selected preferences contain no restorable settings. No changes were made.')

  const restoreVoice = options.restorePrefs && payload.aiVoiceConfig !== undefined
  if (restoreVoice && (!storage || aiVoiceStorageKey !== aiVoiceConfigStorageKey(profileId) ||
      !adapters.isCurrentOwner || !adapters.isMutationLeaseCurrent || !backupRecord(payload.aiVoiceConfig)))
    throw new Error('Current profile AI preference storage could not be verified. No changes were made.')
  let voiceBaseline:string|null=null
  try { if (restoreVoice) voiceBaseline=storage!.getItem(aiVoiceStorageKey) }
  catch { throw new Error('Current profile AI preferences could not be read safely. No changes were made.') }
  const incomingVoice=restoreVoice?payload.aiVoiceConfig:undefined
  const restoredVoiceRaw=incomingVoice?JSON.stringify({
    microphoneEnabled:false,spokenResponsesEnabled:false,providerKind:'none',
    voiceLanguage:typeof incomingVoice.voiceLanguage==='string'&&incomingVoice.voiceLanguage.trim()&&incomingVoice.voiceLanguage.length<=64?incomingVoice.voiceLanguage:'en-GB',
    providerEndpoint:typeof incomingVoice.providerEndpoint==='string'&&incomingVoice.providerEndpoint.length<=2048?incomingVoice.providerEndpoint:'',
    providerModel:typeof incomingVoice.providerModel==='string'&&incomingVoice.providerModel.length<=256?incomingVoice.providerModel:'',
  }):null

  // Admit the exact serialized bytes with the same parsers used on the next
  // launch. A successful storage readback alone cannot prove a usable restore.
  const artworkRaw = options.restoreCustomArtwork !== false && payload.customArtwork != null
    ? JSON.stringify(payload.customArtwork) : null
  if (artworkRaw !== null && (!storage || !parseCustomArtworkRecords(JSON.parse(artworkRaw))))
    throw new Error('The selected custom artwork is invalid or storage is unavailable. No changes were made.')
  const opdsRaw = options.restoreOpds !== false && payload.opdsCatalogs != null
    ? JSON.stringify(payload.opdsCatalogs) : null
  if (opdsRaw !== null && (!storage || !parseOpdsCatalogues(opdsRaw)))
    throw new Error('The selected OPDS catalogues are invalid or storage is unavailable. No changes were made.')

  const restoreProgress = options.restoreOpds !== false && payload.readingProgress !== undefined
  if (restoreProgress && (!storage || progressStorageKey !== readingProgressStorageKey(profileId)))
    throw new Error('Current profile reading progress storage could not be verified. No changes were made.')
  let progressBaseline: string | null = null
  try { if (restoreProgress) progressBaseline = storage!.getItem(progressStorageKey) }
  catch { throw new Error('Current profile reading progress could not be read safely. No changes were made.') }
  const progressPlan = restoreProgress ? planBookProgressRestore(progressBaseline, payload.readingProgress, profileId) : null
  if (progressPlan && progressPlan.status !== 'ready')
    throw new Error(progressPlan.status === 'conflict'
      ? 'Existing reading progress conflicts with the backup. Deselect OPDS and reading progress to preserve it. No changes were made.'
      : 'Current or backup reading progress could not be read safely. Existing bytes were kept. No changes were made.')

  const playlistsToRestore = options.restoreLocalMusicPlaylists !== false && payload.localMusicPlaylists !== undefined
    ? parseLocalMusicPlaylists(payload.localMusicPlaylists)
    : []
  if (options.restoreLocalMusicPlaylists === true && playlistsToRestore.length === 0)
    throw new Error('The selected backup contains no local music playlists to merge. No changes were made.')
  if (playlistsToRestore.length > 0 && !storage) throw new Error('Local music playlist storage is unavailable.')
  const mergedPlaylists = playlistsToRestore.length > 0 && storage
    ? mergeLocalMusicPlaylists(readLocalMusicPlaylists(storage, profileId), playlistsToRestore)
    : null

  const fallbackKey = 'kinora.xtream_fallback.v1'
  const willTouchXtreamFallback = Boolean(options.restoreSources && payload.xtreamFallback && storage)
  const managedKeys = [
    ...(mergedPlaylists ? [localMusicPlaylistStorageKey(profileId)] : []),
    ...(restoreCalibration ? [calibrationKey] : []),
    ...(restoreSubtitleAppearance ? [subtitleKey] : []),
    getBouquetStorageKey(profileId),
    ...(willTouchXtreamFallback ? [fallbackKey] : []),
    getSmartCollectionStorageKey(profileId),
    'kinora.custom_artwork.v1',
    'kinora.media_servers.v1',
    podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId),
    podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId),
    OPDS_CATALOGS_STORAGE_KEY,
    progressStorageKey,
    'kinora.stalker.portals.v1',
    'kinora.platform.mode.v1',
    'kinora.platform.serverUrl.v1',
    aiVoiceStorageKey,
    'kinora.whats_new_seen.v1',
  ]

  // 1. Snapshot all in-memory, localStorage, and native Rust stores before any mutation
  const prevPrefs = structuredClone(adapters.getPrefs())
  const readPrefsReceipt=adapters.readPrefsReceipt??adapters.getPrefs
  const prevPrefsReceipt=structuredClone(readPrefsReceipt())
  const restoredBouquets = options.restoreBouquets && payload.bouquets != null ? parseBackupBouquets(payload.bouquets) : null
  if (options.restoreBouquets && payload.bouquets != null && !restoredBouquets) throw new Error('Invalid selected bouquet backup. No changes were made.')
  const restoredSmartCollections = options.restoreSmartCollections && payload.smartCollections != null ? parseBackupSmartCollections(payload.smartCollections) : null
  if (options.restoreSmartCollections && payload.smartCollections != null && !restoredSmartCollections) throw new Error('Invalid selected smart collection backup. No changes were made.')
  let restoredMediaServers: ReturnType<typeof planPortableMediaServerRestore> | null = null
  if (options.restoreMediaServers !== false && payload.mediaServers != null) {
    if (!storage) throw new Error('Media server configuration storage is unavailable. No changes were made.')
    let existing: unknown
    try { existing = JSON.parse(storage.getItem('kinora.media_servers.v1') ?? '[]') }
    catch { throw new Error('Could not verify existing media server configurations. No changes were made.') }
    restoredMediaServers = planPortableMediaServerRestore(payload.mediaServers, existing)
    if (!restoredMediaServers.ok) throw new Error(restoredMediaServers.reason === 'conflict'
      ? 'A restored media server conflicts with an existing connection identity. Deselect Personal Media Servers or use a compatible backup. No changes were made.'
      : 'Invalid media server configurations in this backup or on this device. No changes were made.')
  }
  if (options.restoreMediaServers === true && (!restoredMediaServers?.ok || restoredMediaServers.added === 0))
    throw new Error('The selected backup contains no new media-server connections to restore. No changes were made.')
  const prevLibrary = structuredClone(adapters.getLibrary())
  const readLibraryReceipt=adapters.readLibraryReceipt??adapters.getLibrary
  const prevLibraryReceipt=structuredClone(readLibraryReceipt())
  if (adapters.restoreLibraryReceipt && typeof prevLibraryReceipt !== 'string')
    throw new Error('Could not verify current library before restoring. No changes were made.')
  const preparedLibrary = options.restoreLibrary && adapters.prepareLibrary
    ? adapters.prepareLibrary(payload.library, prevLibrary)
    : { ok: true as const, library: payload.library as unknown as TLibrary }
  if (!preparedLibrary.ok) throw new Error('The selected personal library backup contains invalid data. No changes were made.')
  if (options.restoreLibrary && adapters.prepareLibrary && preparedLibrary.library === null)
    throw new Error('The selected personal library contains no supported backup sections. No changes were made.')
  const prevStorage = new Map<string, string | null>()
  if (storage) {
    for (const k of managedKeys) {
      const raw = storage.getItem(k)
      if (restoreCalibration && k === calibrationKey && raw !== calibrationBaseline?.raw)
        throw new Error('Current profile playback calibrations changed before restoration. No changes were made.')
      if(restoreSubtitleAppearance&&k===subtitleKey&&(subtitleBaseline?.status!=='ready'||raw!==subtitleBaseline.raw))
        throw new Error('Current profile subtitle appearance changed before restoration. No changes were made.')
      if (restoreProgress && k === progressStorageKey && raw !== progressBaseline)
        throw new Error('Current reading progress changed before restoration. No changes were made.')
      if (restoreVoice && k === aiVoiceStorageKey && raw !== voiceBaseline)
        throw new Error('Current profile AI preferences changed before restoration. No changes were made.')
      prevStorage.set(k, raw)
    }
  }
  const willTouchSources = Boolean(options.restoreSources && payload.nativeSourcesState && typeof payload.nativeSourcesState === 'object')
  const willTouchLocalLibs = Boolean(options.restoreSources && Array.isArray(payload.localLibraries) && payload.localLibraries.length > 0)
  const willTouchDvrConfig = Boolean(options.restoreDvr !== false && payload.dvrConfig && typeof payload.dvrConfig === 'object')
  const willTouchDvrRules = Boolean(options.restoreDvr !== false && Array.isArray(payload.dvrRules) && payload.dvrRules.length > 0)
  const willTouchNativePodcasts = Boolean(options.restorePodcasts !== false && storage && payload.podcastSubscriptions && hasNativeShell())

  const snapshot = async <T,>(label: string, read: () => Promise<T>, valid: (value: T) => boolean): Promise<T> => {
    try {
      const value = await read()
      if (!valid(value)) throw new Error('Unconfirmed snapshot')
      return structuredClone(value)
    } catch (cause) {
      throw new Error(`Could not verify current ${label} before restoring. No changes were made.`, { cause })
    }
  }
  const record = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
  const recordsWithIds = (value: unknown) => Array.isArray(value) &&
    value.every(item => record(item) && typeof item.id === 'string' && item.id.trim().length > 0) &&
    new Set(value.map(item => item.id)).size === value.length
  const [prevNativeSources, prevLocalLibraries, prevDvrConfig, prevDvrRules, prevNativePodcastData] = await Promise.all([
    willTouchSources ? snapshot('saved sources', adapters.loadSources, record) : Promise.resolve(null),
    willTouchLocalLibs ? snapshot('local media folders', adapters.getLocalLibraries, value=>localFolderFingerprint(value)!==null) : Promise.resolve([] as TransactionalRestoreLocalLib[]),
    willTouchDvrConfig ? snapshot('DVR configuration', adapters.dvrGetConfig, record) : Promise.resolve(null),
    willTouchDvrRules ? snapshot('DVR rules', adapters.dvrGetRules, recordsWithIds) : Promise.resolve([] as TDvrRule[]),
    // A missing podcast vault is a documented empty state; a rejected vault read is not.
    willTouchNativePodcasts ? snapshot('podcast vault', () => loadPodcastProfileVault(profileId), value => value === null || typeof value === 'string') : Promise.resolve(null),
  ])

  let localFolderPlan: Array<{ lib: BackupLocalLibrary; folders: string[] }> = []
  if (willTouchLocalLibs && payload.localLibraries) {
    localFolderPlan = payload.localLibraries.map(lib => {
      const folders = Array.isArray(lib?.folders) && lib.folders.length > 0
        ? lib.folders : typeof lib?.path === 'string' ? [lib.path] : []
      if (!lib || typeof lib.id !== 'string' || !lib.id.trim() || typeof lib.name !== 'string' ||
          (lib.folders !== undefined && !Array.isArray(lib.folders)) ||
          !folders.length || !folders.every(path => typeof path === 'string' && path.trim().length > 0)) {
        throw new Error('Could not verify local folder paths before restoring. No changes were made.')
      }
      return { lib, folders: [...folders] }
    })
    const paths = localFolderPlan.flatMap(({ folders }) => folders)
    const exists = await snapshot('local folder availability', () => adapters.checkLocalPathsExist(paths),
      result => Array.isArray(result) && result.length === paths.length && result.every(value => typeof value === 'boolean'))
    if (exists.some(value => !value)) {
      throw new Error('Selected local folders are unavailable on this device. Make the paths available or deselect Sources to restore other sections. No changes were made.')
    }
  }

  // Native snapshots and folder checks may yield to a profile switch or another review.
  // Final ownership admission is outside the mutation/rollback region.
  assertOwner()
  assertMutationOwner()
  // Track only attempted local writes. Never roll back every snapshotted
  // setting, since other unrelated or peer values may have changed meanwhile.
  const attemptedStorage=new Map<string,string|null>()
  const trackedStorage:TransactionalRestoreStorage|null=storage?{
    getItem:key=>storage.getItem(key),
    setItem:(key,value)=>{
      assertMutationOwner()
      if(!prevStorage.has(key))throw new Error('Unverified backup storage key.')
      const expected=attemptedStorage.has(key)?attemptedStorage.get(key):prevStorage.get(key)
      if(storage.getItem(key)!==expected)throw new Error('A selected setting changed during restoration.')
      assertMutationOwner()
      attemptedStorage.set(key,value)
      storage.setItem(key,value)
      if(storage.getItem(key)!==value)throw new Error('Could not confirm restored local data.')
    },
    removeItem:key=>{
      assertMutationOwner()
      if(!prevStorage.has(key))throw new Error('Unverified backup storage key.')
      const expected=attemptedStorage.has(key)?attemptedStorage.get(key):prevStorage.get(key)
      if(storage.getItem(key)!==expected)throw new Error('A selected setting changed during restoration.')
      attemptedStorage.set(key,null)
      storage.removeItem(key)
      if(storage.getItem(key)!==null)throw new Error('Could not confirm removed local data.')
    },
  }:null
  let sourcesMutated = false
  const mutatedLocalLibIds = new Set<string>()
  const expectedLocalLibraries=new Map(prevLocalLibraries.map(lib=>[lib.id,lib]))
  let localFolderMutationAttempted=false
  let dvrConfigMutated = false
  const mutatedDvrRuleIds = new Set<string>()
  let userPreferencesAttempted = false
  let prefsMutated = false
  let prefsWrittenReceipt:unknown=undefined
  let libraryMutated = false
  let libraryWrittenReceipt:unknown=undefined
  let sourcesWrittenReceipt:unknown=undefined
  let dvrConfigWrittenReceipt:unknown=undefined
  const dvrRuleWrittenReceipts=new Map<string,unknown>()
  const readCurrentDvrConfig=adapters.dvrReadCurrentConfig??adapters.dvrGetConfig
  const readCurrentDvrRules=adapters.dvrReadCurrentRules??adapters.dvrGetRules
  let podcastVaultMutated = false
  let podcastVaultAttemptedValue:string|null=null

  try {
    if (options.restorePrefs && backupRecord(payload.prefs) && Object.keys(payload.prefs).length > 0) {
      assertMutationOwner()
      if(!sameRestoreValue(readPrefsReceipt(),prevPrefsReceipt))throw new Error('Preferences changed during restoration.')
      if (adapters.importPrefs(payload.prefs as unknown as TPrefs) === false) throw new Error('Could not persist restored preferences')
      prefsMutated = true
      prefsWrittenReceipt=structuredClone(readPrefsReceipt())
    }

    if (options.restoreLibrary && preparedLibrary.library !== null && payload.library && typeof payload.library === 'object') {
      assertMutationOwner()
      if(!sameRestoreValue(readLibraryReceipt(),prevLibraryReceipt))throw new Error('Library changed during restoration.')
      if (adapters.restoreLibraryReceipt) {
        const expectedRaw=JSON.stringify(preparedLibrary.library)
        if (typeof expectedRaw !== 'string') throw new Error('Could not serialize restored library.')
        // Record the intended exact bytes before the attempt. An adapter can
        // refuse after writing or lose readback; rollback must not guess.
        libraryWrittenReceipt=expectedRaw
        libraryMutated=true
        if (adapters.importLibrary(preparedLibrary.library) === false) throw new Error('Could not persist restored library')
        if (!sameRestoreValue(readLibraryReceipt(),expectedRaw)) throw new Error('Could not verify restored library')
      } else {
        if (adapters.importLibrary(preparedLibrary.library) === false) throw new Error('Could not persist restored library')
        libraryMutated = true
        libraryWrittenReceipt=structuredClone(readLibraryReceipt())
      }
    }

    if (options.restorePrefs && payload.userPreferences) {
      assertMutationOwner()
      userPreferencesAttempted = true
      if (!adapters.userPreferenceRestore!.apply()) throw Error('User preference restoration could not be confirmed.')
    }

    if (restoredCalibration && storage) {
      trackedStorage!.setItem(calibrationKey, JSON.stringify(restoredCalibration))
    }

    if(restoredSubtitleAppearance&&storage){
      trackedStorage!.setItem(subtitleKey,JSON.stringify(restoredSubtitleAppearance))
    }

    if (restoredBouquets && storage) {
      trackedStorage!.setItem(getBouquetStorageKey(profileId), JSON.stringify(restoredBouquets))
    }

    if (willTouchXtreamFallback && storage) {
      trackedStorage!.setItem(fallbackKey, JSON.stringify(payload.xtreamFallback))
    }

    if (restoredSmartCollections && storage) {
      trackedStorage!.setItem(getSmartCollectionStorageKey(profileId), JSON.stringify(restoredSmartCollections))
    }

    if (artworkRaw !== null) {
      trackedStorage!.setItem('kinora.custom_artwork.v1', artworkRaw)
    }

    if (willTouchSources) {
      assertMutationOwner()
      if(!sameRestoreValue(await adapters.loadSources(),prevNativeSources))throw new Error('Saved sources changed during restoration.')
      assertMutationOwner()
      const requested=payload.nativeSourcesState as TSavedState
      const expected=adapters.normalizeSourcesReceipt?.(requested)
      sourcesMutated = true
      await adapters.saveSources(requested)
      assertMutationOwner()
      if(adapters.normalizeSourcesReceipt){
        const durable=await adapters.loadSources()
        assertMutationOwner()
        if(!durable||!sameRestoreValue(adapters.normalizeSourcesReceipt(durable),expected))
          throw new Error('Restored sources could not be verified in durable storage.')
        sourcesWrittenReceipt=structuredClone(durable)
      }else sourcesWrittenReceipt=structuredClone(requested)
    }

    if (localFolderPlan.length > 0) {
      for (const { lib, folders: libFolders } of localFolderPlan) {
        const mediaType = lib.mediaType === 'music' || lib.mediaType === 'tv' || lib.mediaType === 'movies'
          ? lib.mediaType : lib.kind === 'music' ? 'music' : lib.kind === 'tv' ? 'tv' : 'movies'
        const planned:TransactionalRestoreLocalLib={
          id: lib.id,
          name: lib.name,
          folders: libFolders,
          mediaType,
          lastScannedAt: lib.lastScannedAt ?? null,
          autoScan: mediaType === 'music' ? false : lib.autoScan ?? true,
          scanIntervalHours: lib.scanIntervalHours ?? 24,
        }
        assertMutationOwner()
        if(adapters.requireLocalFolderWriteReceipt){
          const live=await adapters.getLocalLibraries()
          assertMutationOwner()
          if(localFolderFingerprint(live)===null||
            !sameRestoreValue(live.find(lib=>lib.id===planned.id)??null,expectedLocalLibraries.get(planned.id)??null))
            throw new Error('A selected local media folder changed during restoration.')
        }
        localFolderMutationAttempted=true
        const receipt=await adapters.saveLocalLibrary(planned)
        if(receipt===false||(adapters.requireLocalFolderWriteReceipt&&!matchesLocalFolderWrite(receipt,planned)))
          throw new Error('Local folder write was not confirmed.')
        mutatedLocalLibIds.add(planned.id)
        if(adapters.requireLocalFolderWriteReceipt)expectedLocalLibraries.set(planned.id,structuredClone(receipt as TransactionalRestoreLocalLib))
        assertMutationOwner()
      }
    }

    if (willTouchDvrConfig) {
      assertMutationOwner()
      if(!sameRestoreValue(await readCurrentDvrConfig(),prevDvrConfig))throw new Error('DVR configuration changed during restoration.')
      assertMutationOwner()
      const receipt=await adapters.dvrSaveConfig(payload.dvrConfig as TDvrConfig)
      dvrConfigMutated = true
      dvrConfigWrittenReceipt=structuredClone(receipt??payload.dvrConfig)
      assertMutationOwner()
    }

    if (willTouchDvrRules && Array.isArray(payload.dvrRules)) {
      for (const rule of payload.dvrRules) {
        if (rule && typeof rule === 'object' && typeof (rule as { id?: unknown }).id === 'string') {
          const typedRule = rule as TDvrRule
          assertMutationOwner()
          const live=await readCurrentDvrRules()
          const previous=prevDvrRules.find(rule=>rule.id===typedRule.id)??null
          const matching=live.filter(rule=>rule.id===typedRule.id)
          if(matching.length>1||!sameRestoreValue(matching[0]??null,dvrRuleWrittenReceipts.get(typedRule.id)??previous))
            throw new Error('A DVR rule changed during restoration.')
          assertMutationOwner()
          const receipt=await adapters.dvrSaveRule(typedRule)
          mutatedDvrRuleIds.add(typedRule.id)
          dvrRuleWrittenReceipts.set(typedRule.id,structuredClone(receipt??typedRule))
          assertMutationOwner()
        }
      }
    }

    if (restoredMediaServers?.ok && restoredMediaServers.added > 0 && storage) {
      trackedStorage!.setItem('kinora.media_servers.v1', JSON.stringify(restoredMediaServers.servers))
    }

    if (options.restorePodcasts !== false && storage) {
      if (payload.podcastSubscriptions) {
        if (hasNativeShell()) {
          const value = Array.isArray(payload.podcastSubscriptions)
            ? { subscriptions: payload.podcastSubscriptions, episodes: {}, queue: [] }
            : payload.podcastSubscriptions
          assertMutationOwner()
          const current=await loadPodcastProfileVault(profileId)
          assertMutationOwner()
          if(current!==prevNativePodcastData)throw new Error('Podcast data changed during restoration.')
          podcastVaultAttemptedValue=JSON.stringify(value)
          podcastVaultMutated = true
          if (!await savePodcastProfileVault(profileId,podcastVaultAttemptedValue)) throw new Error('Podcast data could not be restored to secure storage.')
          assertMutationOwner()
          if(await loadPodcastProfileVault(profileId)!==podcastVaultAttemptedValue)throw new Error('Restored podcast storage could not be verified.')
          assertMutationOwner()
          if (!await reloadPodcastProfile(profileId,podcastVaultAttemptedValue,()=>{assertMutationOwner();return true})) throw new Error('Restored podcast data could not be loaded safely.')
          assertMutationOwner()
        } else {
          trackedStorage!.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId), JSON.stringify(payload.podcastSubscriptions))
        }
      }
      if (payload.podcastProgress) {
        trackedStorage!.setItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId), JSON.stringify(payload.podcastProgress))
      }
    }

    if (mergedPlaylists && storage) writeLocalMusicPlaylists(trackedStorage!, profileId, mergedPlaylists)

    if (options.restoreOpds !== false && storage) {
      if (opdsRaw !== null) {
        trackedStorage!.setItem(OPDS_CATALOGS_STORAGE_KEY, opdsRaw)
      }
      if (progressPlan?.status === 'ready' && progressPlan.raw !== progressBaseline && progressPlan.raw !== null) {
        trackedStorage!.setItem(progressStorageKey, progressPlan.raw)
      }
    }

    if (options.restoreStalker !== false && payload.stalkerPortals && storage) {
      trackedStorage!.setItem('kinora.stalker.portals.v1', JSON.stringify(payload.stalkerPortals))
    }

    if (options.restorePrefs && storage) {
      if (payload.platformConfig?.mode) {
        trackedStorage!.setItem('kinora.platform.mode.v1', payload.platformConfig.mode)
      }
      if (payload.platformConfig?.serverUrl) {
        trackedStorage!.setItem('kinora.platform.serverUrl.v1', payload.platformConfig.serverUrl)
      }
      if (restoredVoiceRaw !== null) {
        assertMutationOwner()
        if (storage.getItem(aiVoiceStorageKey) !== voiceBaseline)
          throw new Error('Current profile AI preferences changed during restoration.')
        if (restoredVoiceRaw !== voiceBaseline) trackedStorage!.setItem(aiVoiceStorageKey, restoredVoiceRaw)
        assertMutationOwner()
      }
      if (Array.isArray(payload.whatsNewSeen)) {
        trackedStorage!.setItem('kinora.whats_new_seen.v1', JSON.stringify(payload.whatsNewSeen))
      }
    }

    // A well-shaped save response is not proof that the native disk contains
    // the restored definition. Confirm all expected records and unchanged peers
    // before reporting success or committing the final personal-shelf import.
    if(localFolderMutationAttempted&&adapters.requireLocalFolderWriteReceipt){
      assertMutationOwner()
      let durable:string|null=null
      try{durable=localFolderFingerprint(await adapters.getLocalLibraries())}catch{/* Unknown is not a durable receipt. */}
      assertMutationOwner()
      const expected=localFolderFingerprint([...expectedLocalLibraries.values()])
      if(durable===null||expected===null||durable!==expected)throw new Error('Restored local media folders could not be verified in durable storage.')
    }

    // The personal shelf importer merges and writes its active-profile key before
    // publishing. Do it last so a later backup section never needs to undo that merge.
    assertMutationOwner()
    if (libraryMutated && adapters.restoreLibraryReceipt && !sameRestoreValue(readLibraryReceipt(),libraryWrittenReceipt))
      throw new Error('Restored library changed before completion.')
    if (restoredCalibration && storage?.getItem(calibrationKey) !== JSON.stringify(restoredCalibration))
      throw new Error('Restored playback calibrations changed before completion.')
    if(restoredSubtitleAppearance&&storage?.getItem(subtitleKey)!==JSON.stringify(restoredSubtitleAppearance))
      throw new Error('Restored subtitle appearance changed before completion.')
    if (artworkRaw !== null && storage?.getItem('kinora.custom_artwork.v1') !== artworkRaw)
      throw new Error('Restored artwork changed before completion.')
    if (opdsRaw !== null && storage?.getItem(OPDS_CATALOGS_STORAGE_KEY) !== opdsRaw)
      throw new Error('Restored OPDS catalogues changed before completion.')
    assertMutationOwner()
    if (userPreferencesAttempted && !adapters.userPreferenceRestore!.verifyAndPublish()) throw Error('User preference restoration could not be verified.')
    if (progressPlan?.status === 'ready') {
      assertMutationOwner()
      if (storage?.getItem(progressStorageKey) !== progressPlan.raw)
        throw new Error('Restored reading progress changed before completion.')
      assertMutationOwner()
    }
    if (restoredVoiceRaw !== null) {
      assertMutationOwner()
      if (storage?.getItem(aiVoiceStorageKey) !== restoredVoiceRaw)
        throw new Error('Restored profile AI preferences changed before completion.')
      assertMutationOwner()
    }
    if (options.restorePersonalMedia && payload.personalMedia) {
      if (!adapters.importPersonalMedia || adapters.importPersonalMedia(payload.personalMedia as TPersonalMedia) === false) {
        throw new Error('Could not restore the selected personal media library.')
      }
    }
  } catch (err: unknown) {
    let rollbackComplete = true
    const recover = async (restore: () => unknown) => {
      try {
        // External/renderer owner loss revokes new writes, including stale
        // React publication and shared native recovery. Report incomplete.
        assertMutationOwner()
        if (await restore() === false) rollbackComplete = false
        assertMutationOwner()
      } catch {
        rollbackComplete = false
      }
    }

    // A failed recovery write must not stop the other stores from recovering.
    if (mutatedDvrRuleIds.size > 0) {
      const previousRules = new Map(prevDvrRules.map((rule) => [rule.id, rule]))
      for (const id of mutatedDvrRuleIds) {
        const previous = previousRules.get(id)
        await recover(async()=>{
          const current=(await readCurrentDvrRules()).filter(rule=>rule.id===id)
          if(current.length>1)return false
          if(sameRestoreValue(current[0]??null,previous??null))return true
          if(!sameRestoreValue(current[0]??null,dvrRuleWrittenReceipts.get(id)))return false
          assertMutationOwner()
          const receipt=previous?await adapters.dvrSaveRule(previous):await adapters.dvrDeleteRule(id)
          if(receipt===false)return false
          assertMutationOwner()
          const verified=(await readCurrentDvrRules()).filter(rule=>rule.id===id)
          return verified.length<=1&&sameRestoreValue(verified[0]??null,previous??null)
        })
      }
    }

    if (dvrConfigMutated) {
      await recover(async()=>{
        const current=await readCurrentDvrConfig()
        if(sameRestoreValue(current,prevDvrConfig))return true
        if(!sameRestoreValue(current,dvrConfigWrittenReceipt))return false
        assertMutationOwner()
        if(!prevDvrConfig)return false
        if(await adapters.dvrSaveConfig(prevDvrConfig)===false)return false
        assertMutationOwner()
        return sameRestoreValue(await readCurrentDvrConfig(),prevDvrConfig)
      })
    }

    if (mutatedLocalLibIds.size > 0) {
      const previousLibraries = new Map(prevLocalLibraries.map((lib) => [lib.id, lib]))
      for (const id of mutatedLocalLibIds) {
        const previous = previousLibraries.get(id)
        await recover(async()=>{
          if(adapters.requireLocalFolderWriteReceipt){
            const current=await adapters.getLocalLibraries()
            if(localFolderFingerprint(current)===null)return false
            const found=current.find(lib=>lib.id===id)
            if(sameRestoreValue(found??null,previous??null))return true
            if(!sameRestoreValue(found??null,expectedLocalLibraries.get(id)??null))return false
            assertMutationOwner()
          }
          if(previous){
            const receipt=await adapters.saveLocalLibrary(previous)
            if(receipt===false)return false
            if(adapters.requireLocalFolderWriteReceipt&&!matchesLocalFolderWrite(receipt,previous))return false
            return true
          }
          const receipt=await adapters.deleteLocalLibrary(id)
          return adapters.requireLocalFolderWriteReceipt?receipt===true:receipt!==false
        })
      }
    }
    // A failed or malformed first write may have reached durable storage even
    // though no success receipt was recorded. Always check the authoritative
    // definition snapshot after recovery; never write unrelated IDs to guess.
    if(localFolderMutationAttempted){
      await recover(async()=>{
        const restored=localFolderFingerprint(await adapters.getLocalLibraries())
        const before=localFolderFingerprint(prevLocalLibraries)
        return restored!==null&&before!==null&&restored===before
      })
    }

    if (sourcesMutated) {
      await recover(async()=>{
        const current=await adapters.loadSources()
        if(sameRestoreValue(current,prevNativeSources))return true
        if(!sameRestoreValue(current,sourcesWrittenReceipt))return false
        assertMutationOwner()
        if(!prevNativeSources)return false
        await adapters.saveSources(prevNativeSources)
        assertMutationOwner()
        const restored=await adapters.loadSources()
        return adapters.normalizeSourcesReceipt && restored
          ? sameRestoreValue(adapters.normalizeSourcesReceipt(restored), adapters.normalizeSourcesReceipt(prevNativeSources))
          : sameRestoreValue(restored,prevNativeSources)
      })
    }

    if (podcastVaultMutated) {
      await recover(async()=>{
        const current=await loadPodcastProfileVault(profileId)
        if(current===prevNativePodcastData){
          assertMutationOwner()
          return reloadPodcastProfile(profileId,prevNativePodcastData,()=>{assertMutationOwner();return true})
        }
        // Do not overwrite a newer subscription/progress edit, even within
        // the same profile, or reload stale data into the current view.
        if(current!==podcastVaultAttemptedValue)return false
        assertMutationOwner()
        const restored=prevNativePodcastData===null?await clearPodcastProfileVault(profileId):await savePodcastProfileVault(profileId,prevNativePodcastData)
        if(!restored)return false
        assertMutationOwner()
        if(await loadPodcastProfileVault(profileId)!==prevNativePodcastData)return false
        assertMutationOwner()
        return reloadPodcastProfile(profileId,prevNativePodcastData,()=>{assertMutationOwner();return true})
      })
    }

    if(prefsMutated)await recover(()=>{
      const current=readPrefsReceipt()
      if(!sameRestoreValue(current,prefsWrittenReceipt))return false
      if(adapters.importPrefs(prevPrefs)===false)return false
      return sameRestoreValue(readPrefsReceipt(),prevPrefsReceipt)
    })
    if(libraryMutated)await recover(()=>{
      if (adapters.restoreLibraryReceipt) {
        // The owner adapter performs its own exact raw compare under the lease.
        // Do not require the failed checked-read receipt to become ready first.
        if (!adapters.restoreLibraryReceipt(prevLibraryReceipt,libraryWrittenReceipt)) return false
        return sameRestoreValue(readLibraryReceipt(),prevLibraryReceipt)
      }
      const current=readLibraryReceipt()
      if(!sameRestoreValue(current,libraryWrittenReceipt))return false
      if(adapters.importLibrary(prevLibrary)===false)return false
      return sameRestoreValue(readLibraryReceipt(),prevLibraryReceipt)
    })

    if (userPreferencesAttempted) await recover(() => adapters.userPreferenceRestore!.recover())
    if (storage) {
      for (const [k, attempted] of [...attemptedStorage.entries()].reverse()) {
        await recover(() => {
          const previous=prevStorage.get(k)??null
          const actual=storage.getItem(k)
          if(actual===previous)return true
          // A value changed by another actor is no longer our write to undo.
          if(actual!==attempted)return false
          if(previous===null)storage.removeItem(k)
          else storage.setItem(k,previous)
          return storage.getItem(k)===previous
        })
      }
    }
    try{assertMutationOwner()}catch{rollbackComplete=false}
    throw new BackupRestoreError(err, rollbackComplete)
  }
}
