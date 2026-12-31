// The typed boundary between React and the Rust shell (src-tauri/src/lib.rs). In a plain browser
// (Vite dev server, Vitest) there is no shell, so calls resolve to null instead of failing.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { createDevNativePlatformReceiptProbe } from './devNativePlatformReceipt'
export { isTauri }
import packageInfo from '../../package.json'
import type { ProgrammeArtworkOrigin, ProgrammeRating } from '../data/types'
import { normalizeReleaseVersion, releasePrerelease } from './strictVersion'
import { canonicalDownloadRequestShape } from './downloadAdmission'
import { validXtreamPublication } from './xtreamPlaybackRef'
import { exactCatchupReceipt, validCatchupOwner, type CatchupSelection, type CatchupOwnerReceipt, type CatchupOwnerProof } from './xtreamCatchupIdentity'
export { ownedXtreamStreamUrl } from './xtreamPlaybackRef'

/** Single authoritative application version read directly from root package.json. */
export const AUTHORITATIVE_VERSION: string = packageInfo.version
export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : AUTHORITATIVE_VERSION

export type AppEnvironment = 'development' | 'staging' | 'production' | 'test'
export const APP_ENV: AppEnvironment =
  typeof __APP_ENV__ !== 'undefined'
    ? (__APP_ENV__ as AppEnvironment)
    : (import.meta.env?.MODE as AppEnvironment) || (import.meta.env?.DEV ? 'development' : 'production')

export const isDevelopment = (): boolean => APP_ENV === 'development'
export const isStaging = (): boolean => APP_ENV === 'staging'
export const isProduction = (): boolean => APP_ENV === 'production'

export type VersionChannel = 'stable' | 'rc' | 'beta' | 'alpha' | 'development' | 'prerelease' | 'unknown'

export function getVersionChannel(version: string, profile?: string): VersionChannel {
  if (profile === 'debug') return 'development'
  const pre = releasePrerelease(version)
  if (pre === undefined) return 'unknown'
  if (pre === null) return 'stable'
  const first = pre.toLowerCase().split('.')[0] ?? ''
  if (first === 'dev') return 'development'
  if (first === 'alpha') return 'alpha'
  if (first === 'beta') return 'beta'
  if (first === 'rc') return 'rc'
  return 'prerelease'
}

export function formatChannelName(channel: VersionChannel): string {
  switch (channel) {
    case 'stable': return 'Stable'
    case 'rc': return 'Release Candidate'
    case 'beta': return 'Beta'
    case 'alpha': return 'Alpha'
    case 'development': return 'Development'
    case 'prerelease': return 'Prerelease'
    case 'unknown': return 'Unknown'
  }
}

/** Mirrors `AppInfo` in src-tauri/src/lib.rs (serde camelCase). */
export interface AppInfo {
  name: string
  version: string
  profile: 'debug' | 'release'
  os: string
  arch: string
  tauriVersion: string
  commitHash?: string
  dataDir?: string
}

const isText = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

/** Data crossing IPC is checked on arrival rather than trusted from the type annotation. */
export function parseAppInfo(raw: unknown): AppInfo {
  const v = raw as Record<string, unknown> | null
  const version = typeof v?.version === 'string' ? normalizeReleaseVersion(v.version) : null
  if (
    typeof v !== 'object' || v === null ||
    !isText(v.name) || !isText(v.version) || version === null || !isText(v.os) || !isText(v.arch) || !isText(v.tauriVersion) ||
    (v.profile !== 'debug' && v.profile !== 'release')
  ) {
    throw new Error('The native shell returned app information in an unexpected shape.')
  }
  return {
    name: v.name,
    version,
    profile: v.profile,
    os: v.os,
    arch: v.arch,
    tauriVersion: v.tauriVersion,
    commitHash: typeof v.commitHash === 'string' && /^(?:[a-fA-F0-9]{8}|[a-fA-F0-9]{40})$/.test(v.commitHash)
      ? v.commitHash.slice(0, 8) : undefined,
    dataDir: typeof v.dataDir === 'string' && v.dataDir.length > 0 ? v.dataDir : undefined,
  }
}

/** True inside the Kinora desktop app; false in a plain browser and in tests. */
export const inNativeShell = () => isTauri()

export async function getAppInfo(): Promise<AppInfo | null> {
  if (!isTauri()) return null
  return parseAppInfo(await invoke('app_info'))
}

/** Mirrors `MAX_PLAYLIST_BYTES` in src-tauri/src/ingest.rs. */
export const MAX_PLAYLIST_BYTES = 25 * 1024 * 1024
const MAX_CHANNELS = 50_000

export type PlaylistBroadcastRole = 'channel' | 'radio' | 'unknown'

/** Mirrors `Channel` in src-tauri/src/m3u.rs. Parsed metadata only: nothing here has been played. */
export interface PlaylistChannel {
  key: string
  tvgId: string | null
  name: string
  group: string | null
  logo: string | null
  language: string | null
  country: string | null
  chno: number | null
  broadcastRole?: PlaylistBroadcastRole
  catchup?: string | null
  catchupDays?: number | null
  catchupSource?: string | null
  /** As written in the playlist; may hold account names, passwords or tokens. Never display or log it. */
  streamUrl: string
  /** `scheme://host[:port]/…`: the only form of the stream address to show. */
  streamDisplay: string
  httpUserAgent?: string | null
  httpReferrer?: string | null
}

/** Mirrors `Report` in src-tauri/src/ingest.rs. */
export interface PlaylistReport {
  channels: PlaylistChannel[]
  skipped: number
  duplicates: number
  warnings: string[]
  host: string | null
  /** Optional XMLTV guide URLs declared in `#EXTM3U` `x-tvg-url` / `url-tvg` (never auto-fetched). */
  epgUrls?: string[]
}

const INGEST_CODES = [
  'invalid-url', 'blocked', 'too-many-redirects', 'timeout', 'too-large', 'too-many-entries',
  'http-status', 'web-page', 'hls-media', 'hls-master', 'not-playlist', 'network', 'busy', 'cancelled', 'unsupported-stream', 'storage',
  'not-guide', 'not-catalogue', 'invalid-schedule', 'owner-mismatch', 'internal',
] as const
/** Codes from `ErrorCode` in ingest.rs. */
export type IngestErrorCode = (typeof INGEST_CODES)[number]

export class IngestError extends Error {
  readonly code: IngestErrorCode
  constructor(code: IngestErrorCode, message: string) {
    super(message)
    this.name = 'IngestError'
    this.code = code
  }
}

export interface XtreamCategory {
  id: string
  name: string
  parentId: string | null
}

export interface XtreamLiveStream {
  playbackPublication?: string
  id: string
  num: number | null
  name: string
  streamType: string
  streamIcon: string | null
  epgChannelId: string | null
  categoryId: string | null
  categoryIds: string[]
  tvArchive: number
  tvArchiveDuration: number
  artworkKey: string
}

export interface XtreamUserInfo {
  username: string
  status: string
  expDate: string | null
  isTrial: string | null
  activeCons: string | null
  maxConnections: string | null
  createdAt: string | null
  auth: number
}

export interface XtreamServerInfo {
  url: string | null
  port: string | null
  httpsPort: string | null
  serverProtocol: string | null
  rtmpPort: string | null
  timezone: string | null
  timeNow: string | null
}

export interface XtreamCapabilities {
  hasLive: boolean
  hasVod: boolean
  hasSeries: boolean
  hasEpg: boolean
  hasCatchup: boolean
  liveCount: number
  vodCount: number
  seriesCount: number
  liveCategoriesCount: number
  vodCategoriesCount: number
  seriesCategoriesCount: number
}

export interface XtreamMovieDetails {
  id: string
  name: string
  plot: string | null
  cast: string | null
  director: string | null
  genre: string | null
  releaseDate: string | null
  durationSecs: number | null
  rating: number | null
  /** Legacy field, no raw backdrop URL crosses into display callers. */
  backdrop: string | null
  backdropArtworkKey?: string
  streamIcon: string | null
  containerExtension: string
  artworkKey: string
}

export interface XtreamEpgListing {
  id: string
  epgId: string | null
  title: string
  lang: string | null
  start: string
  end: string
  description: string | null
  channelId: string | null
  startTimestamp: number | null
  stopTimestamp: number | null
}

export interface XtreamConnectionReport {
  success: boolean
  message: string
  userInfo: XtreamUserInfo | null
  serverInfo: XtreamServerInfo | null
  capabilities: XtreamCapabilities | null
}

export interface XtreamEntry {
  playbackPublication?: string
  id: string
  name: string
  categoryId: string | null
  categoryName?: string | null
  year: number | null
  rating?: number | null
  plot: string | null
  extension: string
  artworkKey: string
  backdropArtworkKey?: string
}

export interface XtreamCatalogue {
  playbackPublication?: string
  movies: XtreamEntry[]
  series: XtreamEntry[]
  liveStreams?: XtreamLiveStream[]
  liveCategories?: XtreamCategory[]
  vodCategories?: XtreamCategory[]
  seriesCategories?: XtreamCategory[]
  userInfo?: XtreamUserInfo | null
  serverInfo?: XtreamServerInfo | null
  capabilities?: XtreamCapabilities | null
}
export interface XtreamEpisode {
  playbackPublication?: string
  parentSeries?: string
  detailPublication?: string
  id: string; number: number; title: string; plot: string | null; runtimeSeconds: number | null; releaseDate: string | null; extension: string; artworkKey: string
}
export interface XtreamSeason { number: number; episodes: XtreamEpisode[] }
export interface XtreamSeriesDetails { plot: string | null; genre: string | null; cast: string | null; seasons: XtreamSeason[]; backdropArtworkKey?: string }

export interface StalkerProfile {
  mac: string
  name: string
  status: string
  expDate: string | null
  phone: string | null
}

export interface StalkerGenre {
  id: string
  title: string
  alias: string
}

export interface StalkerChannel {
  id: string
  number: number
  name: string
  cmd: string
  logo: string | null
  genreId: string
}

export interface StalkerVodItem {
  id: string
  name: string
  cmd: string
  poster: string | null
  year: string | null
  categoryId: string | null
}

export interface StalkerCatalogue {
  portalUrl: string
  mac: string
  profile: StalkerProfile
  genres: StalkerGenre[]
  channels: StalkerChannel[]
  vod: StalkerVodItem[]
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled'

export interface DownloadItem {
  id: string
  url: string
  title: string
  kind: string
  extension: string
  artworkUrl: string | null
  status: DownloadStatus
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  etaSeconds: number | null
  errorMessage: string | null
  filePath: string | null
  createdAt: number
  completedAt: number | null
}

export const parseDownloadItem = (raw: unknown): DownloadItem => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v?.id === 'string' ? v.id : '',
    url: typeof v?.url === 'string' ? v.url : '',
    title: typeof v?.title === 'string' ? v.title : '',
    kind: typeof v?.kind === 'string' ? v.kind : 'video',
    extension: typeof v?.extension === 'string' ? v.extension : 'mp4',
    artworkUrl: typeof v?.artworkUrl === 'string' ? v.artworkUrl : null,
    status: (typeof v?.status === 'string' ? v.status : 'queued') as DownloadStatus,
    downloadedBytes: typeof v?.downloadedBytes === 'number' ? v.downloadedBytes : 0,
    totalBytes: typeof v?.totalBytes === 'number' ? v.totalBytes : 0,
    speedBps: typeof v?.speedBps === 'number' ? v.speedBps : 0,
    etaSeconds: typeof v?.etaSeconds === 'number' ? v.etaSeconds : null,
    errorMessage: typeof v?.errorMessage === 'string' ? v.errorMessage : null,
    filePath: typeof v?.filePath === 'string' ? v.filePath : null,
    createdAt: typeof v?.createdAt === 'number' ? v.createdAt : 0,
    completedAt: typeof v?.completedAt === 'number' ? v.completedAt : null,
  }
}

export const parseStalkerProfile = (raw: unknown): StalkerProfile => {
  const v = raw as Record<string, unknown>
  return {
    mac: typeof v?.mac === 'string' ? v.mac : '',
    name: typeof v?.name === 'string' ? v.name : 'Stalker User',
    status: typeof v?.status === 'string' ? v.status : 'Active',
    expDate: typeof v?.expDate === 'string' ? v.expDate : null,
    phone: typeof v?.phone === 'string' ? v.phone : null,
  }
}

export const parseStalkerGenre = (raw: unknown): StalkerGenre => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v?.id === 'string' ? v.id : '',
    title: typeof v?.title === 'string' ? v.title : '',
    alias: typeof v?.alias === 'string' ? v.alias : '',
  }
}

export const parseStalkerChannel = (raw: unknown): StalkerChannel => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v?.id === 'string' ? v.id : '',
    number: typeof v?.number === 'number' ? v.number : 0,
    name: typeof v?.name === 'string' ? v.name : '',
    cmd: typeof v?.cmd === 'string' ? v.cmd : '',
    logo: typeof v?.logo === 'string' ? v.logo : null,
    genreId: typeof v?.genreId === 'string' ? v.genreId : '',
  }
}

export const parseStalkerVodItem = (raw: unknown): StalkerVodItem => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v?.id === 'string' ? v.id : '',
    name: typeof v?.name === 'string' ? v.name : '',
    cmd: typeof v?.cmd === 'string' ? v.cmd : '',
    poster: typeof v?.poster === 'string' ? v.poster : null,
    year: typeof v?.year === 'string' ? v.year : null,
    categoryId: typeof v?.categoryId === 'string' ? v.categoryId : null,
  }
}

export const parseStalkerCatalogue = (raw: unknown): StalkerCatalogue => {
  const v = raw as Record<string, unknown>
  return {
    portalUrl: typeof v?.portalUrl === 'string' ? v.portalUrl : '',
    mac: typeof v?.mac === 'string' ? v.mac : '',
    profile: parseStalkerProfile(v?.profile),
    genres: Array.isArray(v?.genres) ? v.genres.map(parseStalkerGenre) : [],
    channels: Array.isArray(v?.channels) ? v.channels.map(parseStalkerChannel) : [],
    vod: Array.isArray(v?.vod) ? v.vod.map(parseStalkerVodItem) : [],
  }
}

function ownedXtreamBackdropKey(raw: unknown, sourceId: string, kind: 'movie'|'series', id: string): string | undefined {
  if (!isText(raw, 256)) return undefined
  const prefix = `${sourceId}:${kind}:${id}:backdrop:`
  return raw.startsWith(prefix) && /^[0-9a-f]{24}$/.test(raw.slice(prefix.length)) ? raw : undefined
}

// Accept older untyped keys for compatibility; never accept an explicitly
// typed key from a different source, item or artwork role.
function ownedXtreamPosterKey(raw: string, sourceId: string, kind: 'movie'|'series'|'episode'|'live', id: string): string {
  const base = `${sourceId}:${kind}:${id}`
  if (raw === base) return raw
  const prefix = `${sourceId}:${kind}:${id}:poster:`
  return raw.startsWith(prefix) && /^[0-9a-f]{24}$/.test(raw.slice(prefix.length)) ? raw : ''
}

/** Native fetch revisions are not part of the user's logical artwork identity. */
export function xtreamArtworkContentId(key?: string | null): string | undefined {
  if (!key) return undefined
  const match = key.match(/^(xt-[a-z0-9-]+:(?:movie|series|episode|live):[A-Za-z0-9_-]{1,128}):(?:poster|backdrop):[0-9a-f]{24}$/)
  return `xt:${match?.[1] ?? key}`
}

/** Expected native artwork owner from the selected title's reference, never from an image key. */
export function xtreamArtworkRefContentId(ref?: string): string | undefined {
  const title = ref?.match(/^(movie|series):xt:(?:kinora-server:)?(xt-[a-z0-9-]+):([A-Za-z0-9_-]{1,128})$/)
  if (title && title[0] === ref) return `xt:${title[2]}:${title[1]}:${title[3]}`
  const episode = ref?.match(/^episode:xt:(xt-[a-z0-9-]+):[A-Za-z0-9_-]{1,128}\/([A-Za-z0-9_-]{1,128})$/)
  return episode && episode[0] === ref ? `xt:${episode[1]}:episode:${episode[2]}` : undefined
}

/**
 * Accept a revision-qualified key only for the exact source/item/kind AND requested role.
 * The old bare poster key remains compatible only on an exact local owner.
 * Paired media requires explicitly role-qualified keys.
 */
export function ownedXtreamArtworkKeyForRef(
  ref: string | undefined, key: string | null | undefined, role: 'poster' | 'backdrop',
): string | undefined {
  const owner = xtreamArtworkRefContentId(ref)
  if (!owner || !key) return undefined
  const base = owner.slice(3)
  if (role === 'poster' && !/^(movie|series):xt:kinora-server:/.test(ref ?? '') && key === base) return key
  const prefix = `${base}:${role}:`
  return key.length === prefix.length + 24 && key.startsWith(prefix) && /^[0-9a-f]{24}$/.test(key.slice(prefix.length)) ? key : undefined
}

/** Logical provider identity when native has no currently admitted image. */
export function xtreamArtworkRouteContentId(to: string): string | undefined {
  try {
    const [path] = to.split(/[?#]/)
    const parts = path?.split('/')
    if (!parts || parts.length !== 3 || !['movies','series'].includes(parts[1]!)) return undefined
    const route = decodeURIComponent(parts[2]!)
    const owner = route.match(/^xt:(xt-[a-z0-9-]+):([A-Za-z0-9_-]{1,128})$/)
    if (!owner) return undefined
    return `xt:${owner[1]}:${parts[1] === 'series' ? 'series' : 'movie'}:${owner[2]}`
  } catch { return undefined }
}

const parseXtreamEntry = (raw: unknown, sourceId:string, kind:'movie'|'series'): XtreamEntry => {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 128) || !isText(v.name, 2048) ||
      !isOptText(v.categoryId, 128) || !(v.year === null || (typeof v.year === 'number' && Number.isInteger(v.year))) ||
      !isOptText(v.plot, 8192) || !isText(v.extension, 12) || !(typeof v.artworkKey === 'string' && v.artworkKey.length <= 256)) {
    throw new Error('The native shell returned provider catalogue data in an unexpected shape.')
  }
  return {
    id: v.id,
    name: v.name,
    categoryId: v.categoryId,
    categoryName: isOptText(v.categoryName, 2048) ? v.categoryName : null,
    year: v.year,
    rating: typeof v.rating === 'number' ? v.rating : null,
    plot: v.plot,
    extension: v.extension,
    artworkKey: ownedXtreamPosterKey(v.artworkKey, sourceId, kind, v.id),
    backdropArtworkKey: ownedXtreamBackdropKey(v.backdropArtworkKey,sourceId,kind,v.id),
  }
}

const parseXtreamCategory = (raw: unknown): XtreamCategory => {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 128) || !isText(v.name, 2048)) {
    throw new Error('The native shell returned category data in an unexpected shape.')
  }
  return {
    id: v.id,
    name: v.name,
    parentId: typeof v.parentId === 'string' ? v.parentId : null,
  }
}

const parseXtreamLiveStream = (raw: unknown, sourceId: string): XtreamLiveStream => {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 128) || !isText(v.name, 2048) || !(typeof v.artworkKey === 'string' && v.artworkKey.length <= 256)) {
    throw new Error('The native shell returned provider live stream data in an unexpected shape.')
  }
  return {
    id: v.id,
    num: typeof v.num === 'number' ? v.num : null,
    name: v.name,
    streamType: typeof v.streamType === 'string' ? v.streamType : 'live',
    streamIcon: typeof v.streamIcon === 'string' ? v.streamIcon : null,
    epgChannelId: typeof v.epgChannelId === 'string' ? v.epgChannelId : null,
    categoryId: typeof v.categoryId === 'string' ? v.categoryId : null,
    categoryIds: Array.isArray(v.categoryIds) ? v.categoryIds.filter((x): x is string => typeof x === 'string') : [],
    tvArchive: typeof v.tvArchive === 'number' ? v.tvArchive : 0,
    tvArchiveDuration: typeof v.tvArchiveDuration === 'number' ? v.tvArchiveDuration : 0,
    artworkKey: ownedXtreamPosterKey(v.artworkKey, sourceId, "live", v.id),
  }
}

const parseXtreamUserInfo = (raw: unknown): XtreamUserInfo => {
  const v = raw as Record<string, unknown>
  return {
    username: typeof v.username === 'string' ? v.username : '',
    status: typeof v.status === 'string' ? v.status : 'Unknown',
    expDate: typeof v.expDate === 'string' ? v.expDate : null,
    isTrial: typeof v.isTrial === 'string' ? v.isTrial : null,
    activeCons: typeof v.activeCons === 'string' ? v.activeCons : null,
    maxConnections: typeof v.maxConnections === 'string' ? v.maxConnections : null,
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : null,
    auth: typeof v.auth === 'number' ? v.auth : 0,
  }
}

const parseXtreamServerInfo = (raw: unknown): XtreamServerInfo => {
  const v = raw as Record<string, unknown>
  return {
    url: typeof v.url === 'string' ? v.url : null,
    port: typeof v.port === 'string' ? v.port : null,
    httpsPort: typeof v.httpsPort === 'string' ? v.httpsPort : null,
    serverProtocol: typeof v.serverProtocol === 'string' ? v.serverProtocol : null,
    rtmpPort: typeof v.rtmpPort === 'string' ? v.rtmpPort : null,
    timezone: typeof v.timezone === 'string' ? v.timezone : null,
    timeNow: typeof v.timeNow === 'string' ? v.timeNow : null,
  }
}

const parseXtreamCapabilities = (raw: unknown): XtreamCapabilities => {
  const v = raw as Record<string, unknown>
  return {
    hasLive: Boolean(v.hasLive),
    hasVod: Boolean(v.hasVod),
    hasSeries: Boolean(v.hasSeries),
    hasEpg: Boolean(v.hasEpg),
    hasCatchup: Boolean(v.hasCatchup),
    liveCount: typeof v.liveCount === 'number' ? v.liveCount : 0,
    vodCount: typeof v.vodCount === 'number' ? v.vodCount : 0,
    seriesCount: typeof v.seriesCount === 'number' ? v.seriesCount : 0,
    liveCategoriesCount: typeof v.liveCategoriesCount === 'number' ? v.liveCategoriesCount : 0,
    vodCategoriesCount: typeof v.vodCategoriesCount === 'number' ? v.vodCategoriesCount : 0,
    seriesCategoriesCount: typeof v.seriesCategoriesCount === 'number' ? v.seriesCategoriesCount : 0,
  }
}

const parseXtreamMovieDetails = (raw: unknown, sourceId:string, vodId:string): XtreamMovieDetails => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v.id === 'string' ? v.id : '',
    name: typeof v.name === 'string' ? v.name : '',
    plot: typeof v.plot === 'string' ? v.plot : null,
    cast: typeof v.cast === 'string' ? v.cast : null,
    director: typeof v.director === 'string' ? v.director : null,
    genre: typeof v.genre === 'string' ? v.genre : null,
    releaseDate: typeof v.releaseDate === 'string' ? v.releaseDate : null,
    durationSecs: typeof v.durationSecs === 'number' ? v.durationSecs : null,
    rating: typeof v.rating === 'number' ? v.rating : null,
    backdrop: null,
    backdropArtworkKey: ownedXtreamBackdropKey(v.backdropArtworkKey,sourceId,'movie',vodId),
    streamIcon: typeof v.streamIcon === 'string' ? v.streamIcon : null,
    containerExtension: typeof v.containerExtension === 'string' ? v.containerExtension : 'mp4',
    artworkKey: typeof v.artworkKey === 'string' ? ownedXtreamPosterKey(v.artworkKey, sourceId, 'movie', vodId) : '',
  }
}

const parseXtreamEpgListing = (raw: unknown): XtreamEpgListing => {
  const v = raw as Record<string, unknown>
  return {
    id: typeof v.id === 'string' ? v.id : '',
    epgId: typeof v.epgId === 'string' ? v.epgId : null,
    title: typeof v.title === 'string' ? v.title : '',
    lang: typeof v.lang === 'string' ? v.lang : null,
    start: typeof v.start === 'string' ? v.start : '',
    end: typeof v.end === 'string' ? v.end : '',
    description: typeof v.description === 'string' ? v.description : null,
    channelId: typeof v.channelId === 'string' ? v.channelId : null,
    startTimestamp: typeof v.startTimestamp === 'number' ? v.startTimestamp : null,
    stopTimestamp: typeof v.stopTimestamp === 'number' ? v.stopTimestamp : null,
  }
}

export const parseXtreamConnectionReport = (raw: unknown): XtreamConnectionReport => {
  const v = raw as Record<string, unknown>
  return {
    success: Boolean(v?.success),
    message: typeof v?.message === 'string' ? v.message : '',
    userInfo: v?.userInfo ? parseXtreamUserInfo(v.userInfo) : null,
    serverInfo: v?.serverInfo ? parseXtreamServerInfo(v.serverInfo) : null,
    capabilities: v?.capabilities ? parseXtreamCapabilities(v.capabilities) : null,
  }
}

const parseXtreamCatalogue = (raw: unknown, sourceId:string): XtreamCatalogue => {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !Array.isArray(v.movies) || !Array.isArray(v.series) || v.movies.length > 25_000 || v.series.length > 25_000) {
    throw new Error('The native shell returned provider catalogue data in an unexpected shape.')
  }
  const publication=validXtreamPublication(v.playbackPublication)?v.playbackPublication:undefined
  return {
    playbackPublication:publication,
    movies: v.movies.map(entry=>({...parseXtreamEntry(entry,sourceId,'movie'),playbackPublication:publication})),
    series: v.series.map(entry=>({...parseXtreamEntry(entry,sourceId,'series'),playbackPublication:publication})),
    liveStreams: Array.isArray(v.liveStreams) ? v.liveStreams.map(stream=>({...parseXtreamLiveStream(stream,sourceId),playbackPublication:publication})) : [],
    liveCategories: Array.isArray(v.liveCategories) ? v.liveCategories.map(parseXtreamCategory) : [],
    vodCategories: Array.isArray(v.vodCategories) ? v.vodCategories.map(parseXtreamCategory) : [],
    seriesCategories: Array.isArray(v.seriesCategories) ? v.seriesCategories.map(parseXtreamCategory) : [],
    userInfo: v.userInfo ? parseXtreamUserInfo(v.userInfo) : null,
    serverInfo: v.serverInfo ? parseXtreamServerInfo(v.serverInfo) : null,
    capabilities: v.capabilities ? parseXtreamCapabilities(v.capabilities) : null,
  }
}

export interface PreparedXtreamSource {
  token:string; sourceId:string; movies:number; series:number; liveChannels:number
  liveCategories:number; vodCategories:number; seriesCategories:number
  hasEpg:boolean; hasCatchup:boolean; status:string|null; expDate:string|null
}
export interface CommittedXtreamSource {
  source:SavedXtreamSource; catalogue:XtreamCatalogue
}
export async function prepareXtreamSource(sourceId:string,reconnect:boolean,server:string,username:string,password:string):Promise<PreparedXtreamSource|null>{
  if(!isTauri())return null
  try{
    const v=await invoke('prepare_xtream_source',{sourceId,reconnect,server,username,password}) as Record<string,unknown>|null
    if(!v||v.sourceId!==sourceId||typeof v.token!=='string'||!/^[a-f0-9]{32}$/.test(v.token)||
      !isCount(v.movies,25000)||!isCount(v.series,25000)||!isCount(v.liveChannels,25000)||
      !isCount(v.liveCategories,25000)||!isCount(v.vodCategories,25000)||!isCount(v.seriesCategories,25000)||
      typeof v.hasEpg!=='boolean'||typeof v.hasCatchup!=='boolean'||!isOptText(v.status,64)||!isOptText(v.expDate,20))
      throw new Error('Unexpected provider preview')
    return {token:v.token,sourceId,movies:v.movies,series:v.series,liveChannels:v.liveChannels,
      liveCategories:v.liveCategories,vodCategories:v.vodCategories,seriesCategories:v.seriesCategories,
      hasEpg:v.hasEpg,hasCatchup:v.hasCatchup,status:v.status,expDate:v.expDate}
  }catch(e){throw toIngestError(e,'Kinora could not prepare this provider catalogue.')}
}
export async function cancelPreparedXtreamSource(token:string):Promise<boolean>{
  if(!isTauri()||!/^[a-f0-9]{32}$/.test(token))return false
  return (await invoke('cancel_prepared_xtream_source',{token}))===true
}
export async function commitPreparedXtreamSource(sourceId:string,token:string,name:string,lease:SavedSourceWriteLease):Promise<CommittedXtreamSource>{
  if(!isTauri()||lease!==sourceWriteLease)throw new Error('The current source writer is unavailable.')
  try{
    const receipt=await invoke('commit_prepared_xtream_source',{sourceId,token,name}) as Record<string,unknown>|null
    if(!receipt)throw new Error('Missing provider receipt')
    const source=parseSavedXtreamSource(receipt.source)
    const catalogue=parseXtreamCatalogue(receipt.catalogue,sourceId)
    if(!catalogue.playbackPublication||source.id!==sourceId||source.name!==name.trim()||source.movies!==catalogue.movies.length||
      source.series!==catalogue.series.length||source.liveChannels!==(catalogue.liveStreams?.length??0)||source.lastSuccess===null)
      throw new Error('Provider receipt does not match the requested owner')
    return {source,catalogue}
  }catch(e){throw toIngestError(e,'The provider setup could not be confirmed. Reload Sources before retrying.')}
}

export async function refreshXtream(sourceId: string): Promise<XtreamCatalogue | null> {
  if (!isTauri()) return null
  try {
    const catalogue=parseXtreamCatalogue(await invoke('refresh_xtream',{sourceId}),sourceId)
    if(!catalogue.playbackPublication)throw new Error('Current provider publication unavailable')
    return catalogue
  }
  catch (e) { throw toIngestError(e, 'Kinora could not refresh this provider catalogue.') }
}

export async function loadXtreamCatalogue(sourceId: string): Promise<XtreamCatalogue | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('load_xtream_catalogue', { sourceId })
    const catalogue=raw?parseXtreamCatalogue(raw,sourceId):null
    return catalogue?.playbackPublication?catalogue:null
  } catch {
    return null
  }
}

export async function loadXtreamSeries(sourceId: string, seriesId: string): Promise<XtreamSeriesDetails | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('xtream_series_details', { sourceId, seriesId }) as Record<string, unknown>
    if (!isOptText(raw.plot, 8192) || !(raw.genre === undefined || isOptText(raw.genre, 512)) ||
        !(raw.cast === undefined || isOptText(raw.cast, 2048)) || !Array.isArray(raw.seasons) || raw.seasons.length > 200) {
      throw new Error('The native shell returned series data in an unexpected shape.')
    }
    const publication=validXtreamPublication(raw.playbackPublication)?raw.playbackPublication:undefined
    if(!publication||raw.sourceId!==sourceId||raw.seriesId!==seriesId||!validXtreamPublication(raw.detailPublication))throw new Error('Current provider series publication unavailable')
    const detailPublication=raw.detailPublication
    const seasons = raw.seasons.map((s: unknown): XtreamSeason => {
      const v = s as Record<string, unknown>
      if (!isCount(v.number, 1000) || !Array.isArray(v.episodes) || v.episodes.length > 25_000) throw new Error('The native shell returned series data in an unexpected shape.')
      const episodes = v.episodes.map((e: unknown): XtreamEpisode => {
        const ep = e as Record<string, unknown>
        if (!isText(ep.id, 128) || !isCount(ep.number, 100_000) || !isText(ep.title, 2048) || !isOptText(ep.plot, 8192) ||
            !(ep.runtimeSeconds === null || isCount(ep.runtimeSeconds, 86_400)) ||
            !(ep.releaseDate === undefined || isOptText(ep.releaseDate, 64)) || !isText(ep.extension, 12) || !(typeof ep.artworkKey === 'string' && ep.artworkKey.length <= 256)) {
          throw new Error('The native shell returned episode data in an unexpected shape.')
        }
        return { playbackPublication:publication,parentSeries:seriesId,detailPublication,id: ep.id, number: ep.number, title: ep.title, plot: ep.plot, runtimeSeconds: ep.runtimeSeconds, releaseDate: typeof ep.releaseDate === 'string' ? ep.releaseDate : null, extension: ep.extension, artworkKey: ownedXtreamPosterKey(ep.artworkKey,sourceId,"episode",ep.id) }
      })
      return { number: v.number, episodes }
    })
    return { plot: raw.plot, genre: typeof raw.genre === 'string' ? raw.genre : null, cast: typeof raw.cast === 'string' ? raw.cast : null, seasons, backdropArtworkKey:ownedXtreamBackdropKey(raw.backdropArtworkKey,sourceId,'series',seriesId) }
  } catch (e) { throw toIngestError(e, 'Kinora could not read this provider series.') }
}

export async function loadXtreamArtwork(artworkKey: string): Promise<string | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('xtream_artwork', { artworkKey }) as { mimeType?: unknown; bytes?: unknown } | null
    if (!raw) return null
    const parsed = parseArtwork(raw)
    if (!parsed) return null
    let binary = ''
    for (let i = 0; i < parsed.bytes.length; i += 0x8000) binary += String.fromCharCode(...parsed.bytes.subarray(i, i + 0x8000))
    return `data:${parsed.mimeType};base64,${btoa(binary)}`
  } catch { return null }
}

export type OwnedXtreamArtworkReceipt = { artworkKey: string; dataUrl: string; sha256: string }
export type OwnedXtreamArtworkRetry =
  | { status: 'replaced' | 'changed'; artwork: OwnedXtreamArtworkReceipt }
  | { status: 'same-bytes' | 'missing' | 'refused' | 'recovery-required' | 'owner-retired' | 'unavailable' }

export function isTypedXtreamArtworkHandle(key?: string | null): key is string {
  if (!key || key.length > 256) return false
  const match = key.match(/^xt-[a-z0-9-]{1,45}:(movie|series|episode|live):[A-Za-z0-9_-]{1,128}:(poster|backdrop):[0-9a-f]{24}$/)
  return Boolean(match && match[0] === key && (match[2] === 'poster' || match[1] === 'movie' || match[1] === 'series'))
}
const isArtworkDigest = (value: unknown): value is string => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/.test(value)

async function parseOwnedXtreamArtwork(raw: unknown, artworkKey: string): Promise<OwnedXtreamArtworkReceipt | null> {
  if (raw === null) return null
  const value = raw as Record<string, unknown>
  if (!value || value.artworkKey !== artworkKey || !isArtworkDigest(value.sha256)) return null
  const parsed = parseArtwork(raw)
  if (!parsed) return null
  // Verify the receipt belongs to the exact returned byte array, not a
  // different candidate or a native field with a malformed digest.
  const bytes = Uint8Array.from(parsed.bytes)
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
  if (digest !== value.sha256) return null
  return { artworkKey, sha256: digest, dataUrl: bytesToDataUri(parsed.mimeType, bytes) }
}

/** Exact typed local provider receipt. Never use this for paired art. */
export async function loadXtreamArtworkReceipt(artworkKey: string): Promise<OwnedXtreamArtworkReceipt | null> {
  if (!isTauri() || !isTypedXtreamArtworkHandle(artworkKey)) return null
  try { return await parseOwnedXtreamArtwork(await invoke('xtream_artwork_receipt', { artworkKey }), artworkKey) }
  catch { return null }
}

/** Explicit retry only; native owns compare-and-replace and the admitted URL. */
export async function retryXtreamArtwork(artworkKey: string, failedSha256: string): Promise<OwnedXtreamArtworkRetry> {
  if (!isTauri() || !isTypedXtreamArtworkHandle(artworkKey) || !isArtworkDigest(failedSha256)) return { status: 'refused' }
  try {
    const raw = await invoke('xtream_artwork_retry', { artworkKey, failedSha256 }) as Record<string, unknown> | null
    const status = raw?.status
    if (status === 'replaced' || status === 'changed') {
      const artwork = await parseOwnedXtreamArtwork(raw?.artwork, artworkKey)
      if (!artwork) return { status: 'refused' }
      if (artwork.sha256 === failedSha256) return { status: 'same-bytes' }
      return { status, artwork }
    }
    if (status === 'same-bytes' || status === 'missing' || status === 'refused' ||
        status === 'recovery-required' || status === 'owner-retired' || status === 'unavailable') return { status }
    return { status: 'refused' }
  } catch { return { status: 'refused' } }
}

export async function disconnectXtream(sourceId: string, expected: SavedXtreamSource, lease: SavedSourceWriteLease): Promise<{ sourceId: string; cacheCleanupPending: boolean }> {
  if (!isTauri() || sourceWriteLease !== lease || expected.id !== sourceId)
    throw new IngestError('cancelled', 'The exact saved provider writer is unavailable.')
  try {
    const value = await invoke('disconnect_xtream', { sourceId, expected }) as Record<string, unknown> | null
    if (!value || value.sourceId !== sourceId || typeof value.cacheCleanupPending !== 'boolean')
      throw new Error('Unknown provider removal receipt')
    return { sourceId, cacheCleanupPending: value.cacheCleanupPending }
  } catch (error) { throw toIngestError(error, 'Provider removal could not be verified.') }
}

/** Returns null if the bridge cannot establish vault availability. */
export async function isXtreamConnected(sourceId: string): Promise<boolean | null> {
  if (!isTauri()) return false
  try {
    const connected: unknown = await invoke('is_xtream_connected', { sourceId })
    return typeof connected === 'boolean' ? connected : null
  } catch {
    return null
  }
}

export type OwnedStalkerRole = 'live' | 'vod'
export interface OwnedStalkerChannel { id: string; number: number; name: string; hasLogo: boolean; genreId: string }
export interface OwnedStalkerVod { id: string; name: string; hasPoster: boolean; year: string | null; categoryId: string | null }
export interface OwnedStalkerCatalogue {
  ownerId: string; publication: number; name: string;
  genres: StalkerGenre[]; channels: OwnedStalkerChannel[]; vod: OwnedStalkerVod[]
}
export interface OwnedStalkerSourceReceipt { source: SavedSource; catalogue: OwnedStalkerCatalogue }
export type OwnedStalkerStatus = { status: 'ready'; publication: number } | { status: 'saved' | 'reconnect-required' }
export interface OwnedStalkerItem { ownerId: string; role: OwnedStalkerRole; itemId: string }
export interface OwnedStalkerRef extends OwnedStalkerItem { publication: number }

const stalkerOwnerId = (v: unknown): v is string => typeof v === 'string' && v.length <= 48 && /^pl-[a-z0-9-]+$/.test(v)
const stalkerText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && Array.from(v).length <= max && !/\p{Cc}/u.test(v)
const stalkerEncode = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
const stalkerItemId = (v: unknown): v is string => {
  try { return stalkerText(v,256) && stalkerEncode(v).length <= 512 } catch { return false }
}
const stalkerRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const stalkerFields = (v:Record<string,unknown>, fields:string[])=>Object.keys(v).every(key=>fields.includes(key))
const stalkerPublication = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const stalkerInvalid = () => new IngestError('storage','The Stalker source receipt could not be verified. Reload the saved source before retrying.')

function ownedStalkerItemAddress(ref: OwnedStalkerItem): string {
  if (!stalkerOwnerId(ref.ownerId) || !stalkerItemId(ref.itemId) || (ref.role !== 'live' && ref.role !== 'vod')) throw stalkerInvalid()
  return `stalker-owned://${ref.ownerId}/${ref.role}/${stalkerEncode(ref.itemId)}`
}

/** Metadata identity only, never accepted by openStream without a publication. */
export function parseOwnedStalkerItemAddress(raw: string): OwnedStalkerItem | null {
  try {
    const match = /^stalker-owned:\/\/([^/]+)\/(live|vod)\/([^/?#]+)$/.exec(raw)
    if (!match) return null
    const ref = { ownerId:match[1]!, role:match[2] as OwnedStalkerRole, itemId:decodeURIComponent(match[3]!) }
    return ownedStalkerItemAddress(ref)===raw ? ref : null
  } catch { return null }
}

export function ownedStalkerStreamUrl(ref: OwnedStalkerRef): string {
  if (!stalkerPublication(ref.publication)) throw stalkerInvalid()
  return `${ownedStalkerItemAddress(ref)}?publication=${ref.publication}`
}

/** Never interprets legacy raw commands or unbound metadata as playback references. */
export function parseOwnedStalkerStreamUrl(raw: string): OwnedStalkerRef | null {
  try {
    const match = /^(stalker-owned:\/\/[^?]+)\?publication=([1-9]\d*)$/.exec(raw)
    if (!match) return null
    const item = parseOwnedStalkerItemAddress(match[1]!)
    if (!item) return null
    const ref = {...item,publication:Number(match[2])}
    return ownedStalkerStreamUrl(ref) === raw ? ref : null
  } catch { return null }
}

export function ownedStalkerCatchupUrl(ownerId: string, itemId: string, startTimestamp: number, durationSec: number, publication:number): string {
  if (!Number.isSafeInteger(startTimestamp) || startTimestamp < 0 || !Number.isSafeInteger(durationSec) || durationSec < 1 || durationSec > 0xffffffff) throw stalkerInvalid()
  return ownedStalkerStreamUrl({ ownerId,role:'live',itemId,publication }).replace('stalker-owned://','stalker-owned-catchup://') +
    `&start=${startTimestamp}&duration=${durationSec}`
}

function parseOwnedStalkerCatchupUrl(raw: string): {ownerId:string;itemId:string;startTimestamp:number;durationSec:number;publication:number} | null {
  const match=/^(stalker-owned-catchup:\/\/[^?]+\?publication=[1-9]\d*)&start=(\d+)&duration=(\d+)$/.exec(raw)
  if (!match) return null
  const ref=parseOwnedStalkerStreamUrl(match[1]!.replace('stalker-owned-catchup://','stalker-owned://'))
  if (!ref || ref.role!=='live') return null
  const startTimestamp=Number(match[2]), durationSec=Number(match[3])
  try { return ownedStalkerCatchupUrl(ref.ownerId,ref.itemId,startTimestamp,durationSec,ref.publication)===raw ? {ownerId:ref.ownerId,itemId:ref.itemId,startTimestamp,durationSec,publication:ref.publication} : null } catch { return null }
}

export function parseOwnedStalkerSourceReceipt(raw: unknown, expectedOwner: string): OwnedStalkerSourceReceipt {
  if (!stalkerOwnerId(expectedOwner) || !stalkerRecord(raw) || !stalkerFields(raw,['source','catalogue']) ||
      !stalkerRecord(raw.source) || !stalkerFields(raw.source,['id','name','origin','url','label','addedAt','lastSuccess','skipped','duplicates','channels']) ||
      !Array.isArray(raw.source.channels) || raw.source.channels.some(row=>!stalkerRecord(row)||!stalkerFields(row,['key','tvgId','name','group','chno','broadcastRole','logo'])) ||
      !stalkerRecord(raw.catalogue) || !stalkerFields(raw.catalogue,['ownerId','publication','name','genres','channels','vod'])) throw stalkerInvalid()
  const source = parseSavedSource(raw.source)
  const cat = raw.catalogue
  if (source.id !== expectedOwner || source.label !== 'Stalker Portal' || source.origin !== 'url' || !source.url ||
      cat.ownerId !== expectedOwner || !stalkerPublication(cat.publication) || !stalkerText(cat.name,256) ||
      !Array.isArray(cat.genres) || cat.genres.length > 10_000 || !Array.isArray(cat.channels) || cat.channels.length > MAX_CHANNELS ||
      !Array.isArray(cat.vod) || cat.vod.length > 500 || cat.channels.length !== source.channels.length) throw stalkerInvalid()
  try {
    const url = new URL(source.url)
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw stalkerInvalid()
  } catch { throw stalkerInvalid() }
  const genres: StalkerGenre[] = cat.genres.map((row: unknown) => {
    if (!stalkerRecord(row) || !stalkerFields(row,['id','title','alias']) || !stalkerItemId(row.id) || !stalkerText(row.title,1024) || !stalkerText(row.alias,1024)) throw stalkerInvalid()
    return {id:row.id,title:row.title,alias:row.alias}
  })
  const genreNames = new Map(genres.map(row=>[row.id,row.title]))
  if (genreNames.size !== genres.length) throw stalkerInvalid()
  const channels:OwnedStalkerChannel[] = cat.channels.map((row:unknown, index:number) => {
    if (!stalkerRecord(row) || !stalkerFields(row,['id','number','name','hasLogo','genreId']) || !stalkerItemId(row.id) || !isCount(row.number,0xffffffff) || !stalkerText(row.name,256) ||
        typeof row.hasLogo !== 'boolean' || !stalkerItemId(row.genreId)) throw stalkerInvalid()
    const saved=source.channels[index]
    const encoded=stalkerEncode(row.id)
    if (!saved || saved.key!==`stalker-live:${encoded}` || saved.tvgId!==`stalker:${expectedOwner}/${encoded}` ||
        saved.name!==row.name || saved.group!==(genreNames.get(row.genreId)??'Uncategorised') ||
        saved.chno!==(row.number>0&&row.number<=99_999?row.number:null) || saved.broadcastRole!=='channel' || saved.logo) throw stalkerInvalid()
    return {id:row.id,number:row.number,name:row.name,hasLogo:row.hasLogo,genreId:row.genreId}
  })
  const vod:OwnedStalkerVod[] = cat.vod.map((row:unknown) => {
    if (!stalkerRecord(row) || !stalkerFields(row,['id','name','hasPoster','year','categoryId']) || !stalkerItemId(row.id) || !stalkerText(row.name,256) || typeof row.hasPoster!=='boolean' ||
        !(row.year===null || stalkerText(row.year,32)) || !(row.categoryId===null || stalkerItemId(row.categoryId))) throw stalkerInvalid()
    return {id:row.id,name:row.name,hasPoster:row.hasPoster,year:row.year,categoryId:row.categoryId}
  })
  if (new Set(channels.map(row=>row.id)).size!==channels.length || new Set(vod.map(row=>row.id)).size!==vod.length) throw stalkerInvalid()
  return {source,catalogue:{ownerId:expectedOwner,publication:cat.publication,name:cat.name,genres,channels,vod}}
}

async function invokeOwnedStalkerSource(command:'stalker_add_saved'|'stalker_reconnect_legacy'|'stalker_refresh_saved', ownerId:string, operationId:string, lease:SavedSourceWriteLease, params:Record<string,string>, admission:()=>boolean=()=>true):Promise<OwnedStalkerSourceReceipt>{
  if (!isTauri() || !stalkerOwnerId(ownerId) || sourceWriteLease!==lease || !/^stalker-[a-z0-9-]{1,64}$/.test(operationId)) throw stalkerInvalid()
  await lease.ready
  if (sourceWriteLease!==lease) throw stalkerInvalid()
  if(!admission()||sourceWriteLease!==lease)throw new IngestError('busy','Stalker refresh was not submitted because its originating owner changed.')
  try {
    const raw=await invoke(command,{ownerId,operationId,...params})
    if (sourceWriteLease!==lease) throw stalkerInvalid()
    return parseOwnedStalkerSourceReceipt(raw,ownerId)
  } catch(error) { throw toIngestError(error,'Stalker source could not be verified. Reload Sources before retrying.') }
}
export function addOwnedStalkerSource(ownerId:string,portalUrl:string,mac:string,name:string,operationId:string,lease:SavedSourceWriteLease) {
  return invokeOwnedStalkerSource('stalker_add_saved',ownerId,operationId,lease,{portalUrl,mac,name})
}
export function reconnectLegacyStalkerSource(ownerId:string,mac:string,operationId:string,lease:SavedSourceWriteLease) {
  return invokeOwnedStalkerSource('stalker_reconnect_legacy',ownerId,operationId,lease,{mac})
}
export function refreshOwnedStalkerSource(ownerId:string,operationId:string,lease:SavedSourceWriteLease,admission?:()=>boolean) {
  return invokeOwnedStalkerSource('stalker_refresh_saved',ownerId,operationId,lease,{},admission)
}
export async function getOwnedStalkerStatus(ownerId:string):Promise<OwnedStalkerStatus> {
  if (!isTauri() || !stalkerOwnerId(ownerId)) throw stalkerInvalid()
  const raw=await invoke('stalker_owner_status',{ownerId})
  if (!stalkerRecord(raw) || raw.ownerId!==ownerId) throw stalkerInvalid()
  if (raw.status==='ready' && stalkerPublication(raw.publication)) return {status:'ready',publication:raw.publication}
  if (raw.status==='saved' || raw.status==='reconnect-required') return {status:raw.status}
  throw stalkerInvalid()
}
export async function loadOwnedStalkerArtwork(ownerId:string,publication:number,role:'logo'|'poster',itemId:string):Promise<string|null> {
  if(!isTauri()||!stalkerOwnerId(ownerId)||!stalkerItemId(itemId)||!stalkerPublication(publication)||(role!=='logo'&&role!=='poster'))return null
  try {
    const raw=await invoke('stalker_artwork_saved',{ownerId,publication,role,itemId})
    if(!stalkerRecord(raw)||!stalkerFields(raw,['ownerId','publication','role','itemId','artwork'])||
      raw.ownerId!==ownerId||raw.publication!==publication||raw.role!==role||raw.itemId!==itemId)return null
    // Stalker logos are raw provider bytes, capped at 2 MiB by Policy::logo.
    const parsed=parseArtworkWithinLimit(raw.artwork,role==='logo'?2*1024*1024:MAX_ARTWORK_BYTES)
    return parsed?bytesToDataUri(parsed.mimeType,parsed.bytes):null
  }catch{return null}
}
export async function getOwnedStalkerEpg(ownerId:string,itemId:string,expectedPublication:number):Promise<StalkerEpgProgramme[]> {
  if (!isTauri() || !stalkerOwnerId(ownerId) || !stalkerItemId(itemId) || !stalkerPublication(expectedPublication)) throw stalkerInvalid()
  const raw=await invoke('stalker_epg_saved',{ownerId,itemId})
  if (!stalkerRecord(raw) || raw.ownerId!==ownerId || raw.publication!==expectedPublication || !Array.isArray(raw.entries) || raw.entries.length>50_000) throw stalkerInvalid()
  return raw.entries.map((entry:unknown)=>{
    if (!stalkerRecord(entry) || entry.channelId!==itemId || !stalkerText(entry.id,256) || !stalkerText(entry.name,1024) ||
        !stalkerText(entry.time,128) || !stalkerText(entry.timeTo,128) || !isCount(entry.duration,0xffffffff) ||
        !(entry.desc===null || typeof entry.desc==='string')) throw stalkerInvalid()
    return {id:entry.id,channelId:itemId,name:entry.name,time:entry.time,timeTo:entry.timeTo,duration:entry.duration,desc:entry.desc}
  })
}

/** Deprecated raw-session entry points cannot authorize an exact source. */
export async function connectStalker(_portalUrl:string,_mac:string):Promise<StalkerProfile|null>{
  throw new IngestError('storage','Use Sources to reconnect the exact saved Stalker portal.')
}
export async function loadStalkerCatalogue():Promise<StalkerCatalogue|null>{
  throw new IngestError('storage','Use the exact saved Stalker source to refresh.')
}

export interface StalkerCapabilities {
  supportsItv: boolean
  supportsVod: boolean
  supportsEpg: boolean
  supportsCatchup: boolean
  serverVersion: string | null
}

export interface StalkerEpgProgramme {
  id: string
  channelId: string
  name: string
  time: string
  timeTo: string
  duration: number
  desc: string | null
}

export async function openStalkerStream(_cmd:string):Promise<OpenedStream|null>{throw stalkerInvalid()}
export async function openStalkerVodStream(_cmd:string):Promise<OpenedStream|null>{throw stalkerInvalid()}
export async function openStalkerCatchup(_cmd:string,_startTimestamp:number,_durationSec:number):Promise<OpenedStream|null>{throw stalkerInvalid()}
export async function getStalkerCapabilities():Promise<StalkerCapabilities|null>{return null}
export async function getStalkerEpg(_channelId:string):Promise<StalkerEpgProgramme[]>{throw stalkerInvalid()}
export async function disconnectStalker():Promise<void>{}
export async function isStalkerConnected():Promise<boolean>{return false}

// Raw action evidence is deliberately stricter than legacy inventory parsing.
function checkedDownloadAction(raw: unknown, expectedId?: string, expectedUrl?: string, expectedShape?: {kind:string;extension:string}): DownloadItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const row = raw as Record<string, unknown>
  if (typeof row.id !== 'string' || !row.id.trim() || (expectedId !== undefined && row.id !== expectedId)) return null
  if (expectedUrl !== undefined && row.url !== expectedUrl) return null
  if(expectedShape&&(row.kind!==expectedShape.kind||row.extension!==expectedShape.extension))return null
  if (typeof row.status !== 'string' || !['queued','downloading','paused','completed','failed','cancelled'].includes(row.status)) return null
  return parseDownloadItem(raw)
}

export async function startDownload(
  url: string,
  title: string,
  kind: string,
  extension: string,
  artworkUrl?: string | null,
): Promise<DownloadItem | null> {
  if (!isTauri()) return null
  let shape:ReturnType<typeof canonicalDownloadRequestShape>
  try{shape=canonicalDownloadRequestShape(kind,extension)}catch{throw new IngestError('unsupported-stream','Invalid download file extension.')}
  try {
    const raw = await invoke('start_download', { url, title, ...shape, artworkUrl: artworkUrl ?? null })
    return checkedDownloadAction(raw, undefined, url,shape)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not start this download.')
  }
}

export async function pauseDownload(id: string): Promise<DownloadItem | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('pause_download', { id })
    return checkedDownloadAction(raw, id)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not pause this download.')
  }
}

export async function resumeDownload(id: string): Promise<DownloadItem | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('resume_download', { id })
    return checkedDownloadAction(raw, id)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not resume this download.')
  }
}

export async function cancelDownload(id: string): Promise<void> {
  if (!isTauri()) throw new IngestError('blocked', 'Downloads are only available in the native app.')
  try {
    await invoke('cancel_download', { id })
  } catch (e) {
    throw toIngestError(e, 'Kinora could not cancel this download.')
  }
}

export async function deleteDownload(id: string): Promise<void> {
  if (!isTauri()) throw new IngestError('blocked', 'Downloads are only available in the native app.')
  try {
    await invoke('delete_download', { id })
  } catch (e) {
    throw toIngestError(e, 'Kinora could not delete this download.')
  }
}

export async function getDownloads(strict = false): Promise<DownloadItem[]> {
  if (!isTauri()) {
    if (strict) throw new IngestError('blocked', 'This status is only available in the native app.')
    return []
  }
  try {
    const raw = await invoke('get_downloads')
    if (!Array.isArray(raw)) throw new Error('Download list was not confirmed.')
    if (!strict) return raw.map(parseDownloadItem)
    const rows: DownloadItem[] = []
    const ids = new Set<string>()
    for (const value of raw) {
      const row = checkedDownloadAction(value)
      if (!row || ids.has(row.id)) throw new Error('Download list was not confirmed.')
      ids.add(row.id)
      rows.push(row)
    }
    return rows
  } catch {
    if (strict) throw new Error('Could not read downloads.')
    return []
  }
}

export type DownloadStorageCapacity =
  | { status: 'available'; availableBytes: number; totalBytes: number }
  | { status: 'unavailable' | 'unsupported' }

export async function getDownloadStorageCapacity(): Promise<DownloadStorageCapacity> {
  if (!isTauri()) return { status: 'unsupported' }
  try {
    const raw = await invoke<Partial<Record<'status' | 'availableBytes' | 'totalBytes', unknown>>>('get_download_storage_capacity')
    if (raw?.status === 'unsupported') return { status: 'unsupported' }
    const { availableBytes, totalBytes } = raw ?? {}
    if (raw?.status === 'available' && typeof availableBytes === 'number' && typeof totalBytes === 'number'
      && Number.isSafeInteger(availableBytes) && Number.isSafeInteger(totalBytes)
      && totalBytes > 0 && availableBytes >= 0 && availableBytes <= totalBytes) {
      return { status: 'available', availableBytes, totalBytes }
    }
  } catch {
    // Unavailable storage capacity must not block the downloads list.
  }
  return { status: 'unavailable' }
}

export async function testXtreamConnection(server: string, username: string, password: string): Promise<XtreamConnectionReport | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('test_xtream_connection', { server, username, password })
    return parseXtreamConnectionReport(raw)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not test this provider connection.')
  }
}

export async function loadXtreamVodDetails(sourceId: string, vodId: string): Promise<XtreamMovieDetails | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('xtream_vod_details', { sourceId, vodId })
    return parseXtreamMovieDetails(raw,sourceId,vodId)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read movie details from provider.')
  }
}

export async function loadXtreamEpg(sourceId: string, streamId: string): Promise<XtreamEpgListing[] | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('xtream_epg', { sourceId, streamId })
    if (!Array.isArray(raw)) return []
    return raw.map(parseXtreamEpgListing)
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read guide listings from provider.')
  }
}

export async function openXtreamStream(
  sourceId: string,
  streamType: string,
  itemId: string,
  extension?: string,
  publication?:string,
  episode?:{parentSeries:string;detailPublication:string},
): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  if(streamType==='series'&&(!episode||!extension||!/^[A-Za-z0-9]{1,12}$/.test(extension)||!/^[A-Za-z0-9_-]{1,128}$/.test(episode.parentSeries)||!validXtreamPublication(episode.detailPublication)))throw new IngestError('storage','Select the current series episode again.')
  if(!validXtreamPublication(publication))throw new IngestError('storage','Select the current provider catalogue item again.')
  return queued(async () => {
    let raw: unknown
    try {
      raw = await invoke('open_xtream_stream', { sourceId, streamType, itemId, extension,publication,...(streamType==='series'?episode:{}) })
    } catch (e) {
      throw toIngestError(e)
    }
    return parseOpenedStream(raw)
  })
}

export async function resolveXtreamCatchupOwner(selection:CatchupSelection):Promise<CatchupOwnerReceipt>{
  if(!isTauri()||(selection.kind==='legacy'&&!validXtreamPublication(selection.publication)))throw new IngestError('storage','Select the current provider guide item again.')
  try {
    const {sourceId,streamId,startTimestamp,durationMins}=selection
    const raw=await invoke('resolve_xtream_catchup_owner',{sourceId,streamId,startTimestamp,durationMins,
      publication:selection.kind==='legacy'?selection.publication:null,owner:selection.kind==='owned'?selection.owner:null})
    const receipt=exactCatchupReceipt(raw,selection)
    if(!receipt)throw new IngestError('storage','Catch-up ownership could not be verified.')
    return receipt
  }catch(e){throw toIngestError(e,'Catch-up is unavailable. Select the current guide item again.')}
}
export async function openXtreamCatchup(
  sourceId: string,
  streamId: string,
  startTimestamp: number,
  durationMins: number,
  publication?:string,
  owner?:CatchupOwnerProof,
): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  if(!validXtreamPublication(publication)||!validCatchupOwner(owner))throw new IngestError('storage','Select the current provider guide item again.')
  return queued(async () => {
    let raw: unknown
    try {
      raw = await invoke('open_xtream_catchup', { sourceId, streamId, startTimestamp, durationMins,publication,owner })
    } catch (e) {
      throw toIngestError(e)
    }
    return parseOpenedStream(raw)
  })
}

export async function openM3uCatchup(
  streamUrl: string,
  catchupType: string | null,
  catchupSource: string | null,
  startTimestamp: number,
  durationMins: number,
  stopTimestamp: number,
): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  return queued(async () => {
    let raw: unknown
    try {
      raw = await invoke('open_m3u_catchup', {
        streamUrl,
        catchupType: catchupType ?? null,
        catchupSource: catchupSource ?? null,
        startTimestamp,
        durationMins,
        stopTimestamp,
      })
    } catch (e) {
      throw toIngestError(e)
    }
    return parseOpenedStream(raw)
  })
}

export type RecordingStatus = 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled'

export type RecordingPartialReason = 'source_ended_early' | 'stopped_early' | 'started_late' | 'capture_limit' | 'interrupted' | 'insufficient_media'

export interface Recording {
  id: string
  channelId: string
  channelName: string
  channelLogo: string | null
  programmeId: string | null
  title: string
  description: string | null
  startTime: number
  endTime: number
  durationSecs: number
  // Explicit native capture provenance; absent on older recordings.
  scheduledCapture?: boolean | null
  captureStartedAt?: number | null
  captureEndedAt?: number | null
  partialReason?: RecordingPartialReason | null
  /** Native output-only projection: terminal finish or recovery is not durable yet. */
  finishPending?: boolean | null
  paddingStartMins: number
  paddingEndMins: number
  status: RecordingStatus
  errorMessage: string | null
  filePath: string | null
  fileSizeBytes: number
  isProtected: boolean
  seriesRuleId: string | null
  createdAt: number
}

export interface SeriesRule {
  id: string
  title: string
  channelId: string | null
  recordType: 'all_episodes' | 'new_only'
  paddingStartMins: number
  paddingEndMins: number
  retentionDays: number | null
  keepMaxEpisodes: number | null
  isActive: boolean
  createdAt: number
}

export interface DvrConfig {
  storagePath: string
  maxStorageBytes: number
  minFreeDiskSpaceBytes: number
  defaultPaddingStartMins: number
  defaultPaddingEndMins: number
  retentionDays: number
  autoDeleteUnprotected: boolean
  timeshiftBufferMins: number
}

export interface StorageInfo {
  storagePath: string
  totalDiskBytes: number
  availableDiskBytes: number
  usedByRecordingsBytes: number
  recordingCount: number
  isLowDisk: boolean
}

export async function dvrGetRecordings(): Promise<Recording[]> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_get_recordings')
    if (!Array.isArray(raw)) throw new Error('Recording list was not confirmed.')
    return raw as Recording[]
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read recordings.')
  }
}

export async function dvrStartRecording(
  channelId: string,
  channelName: string,
  title: string,
  opts?: {
    channelLogo?: string | null
    programmeId?: string | null
    description?: string | null
    durationSecs?: number
    streamUrl?: string | null
  },
): Promise<Recording> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_start_recording', {
      channelId,
      channelName,
      channelLogo: opts?.channelLogo ?? null,
      programmeId: opts?.programmeId ?? null,
      title,
      description: opts?.description ?? null,
      durationSecs: opts?.durationSecs ?? null,
      streamUrl: opts?.streamUrl ?? null,
    })
    return raw as Recording
  } catch (e) {
    throw toIngestError(e, 'Kinora could not start recording.')
  }
}

export type RecordingStopOwner = { schedule: RecordingCancelOwner; captureStartedAt: number | null }

export function recordingStopOwner(row: Recording): RecordingStopOwner {
  return { schedule: recordingCancelOwner(row), captureStartedAt: row.captureStartedAt ?? null }
}

export async function dvrStopRecording(expected: RecordingStopOwner): Promise<Recording> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_stop_recording', { expected })
    return raw as Recording
  } catch (e) {
    throw toIngestError(e, 'Kinora could not stop recording.')
  }
}

export async function dvrScheduleRecording(
  channelId: string,
  channelName: string,
  title: string,
  startTime: number,
  endTime: number,
  opts?: {
    channelLogo?: string | null
    programmeId?: string | null
    description?: string | null
    paddingStart?: number
    paddingEnd?: number
    seriesRuleId?: string | null
    streamUrl?: string | null
  },
): Promise<Recording> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_schedule_recording', {
      channelId,
      channelName,
      channelLogo: opts?.channelLogo ?? null,
      programmeId: opts?.programmeId ?? null,
      title,
      description: opts?.description ?? null,
      startTime,
      endTime,
      paddingStart: opts?.paddingStart ?? null,
      paddingEnd: opts?.paddingEnd ?? null,
      seriesRuleId: opts?.seriesRuleId ?? null,
      streamUrl: opts?.streamUrl ?? null,
    })
    return raw as Recording
  } catch (e) {
    throw toIngestError(e, 'Kinora could not schedule recording.')
  }
}

export type RecordingCancelOwner = Pick<Recording, 'id' | 'channelId' | 'programmeId' | 'startTime' | 'endTime' |
  'paddingStartMins' | 'paddingEndMins' | 'seriesRuleId' | 'createdAt'> & { scheduledCapture: boolean | null }

export function recordingCancelOwner(row: Recording): RecordingCancelOwner {
  return {
    id: row.id, channelId: row.channelId, programmeId: row.programmeId,
    startTime: row.startTime, endTime: row.endTime,
    paddingStartMins: row.paddingStartMins, paddingEndMins: row.paddingEndMins,
    seriesRuleId: row.seriesRuleId, createdAt: row.createdAt, scheduledCapture: row.scheduledCapture ?? null,
  }
}

export async function dvrCancelRecording(expected: RecordingCancelOwner): Promise<Recording> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_cancel_recording', { expected })
    return raw as Recording
  } catch (e) {
    throw toIngestError(e, 'Kinora could not cancel recording.')
  }
}

export async function dvrDeleteRecording(recordingId: string, deleteFiles = true): Promise<void> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    await invoke('dvr_delete_recording', { recordingId, deleteFiles })
  } catch (e) {
    throw toIngestError(e, 'Kinora could not delete recording.')
  }
}

export async function dvrProtectRecording(recordingId: string, isProtected: boolean): Promise<Recording> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_protect_recording', { recordingId, isProtected })
    return raw as Recording
  } catch (e) {
    throw toIngestError(e, 'Kinora could not update recording protection.')
  }
}

export async function dvrOpenRecording(recordingId: string): Promise<OpenedStream> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  return queued(async () => {
    let raw: unknown
    try {
      raw = await invoke('dvr_open_recording', { recordingId })
    } catch (e) {
      throw toIngestError(e)
    }
    return parseOpenedStream(raw)
  })
}

/** One durable backup receipt; never substitute ordinary in-memory DVR defaults. */
export async function dvrGetBackupConfiguration(): Promise<{ config: DvrConfig; rules: SeriesRule[] }> {
  if (!isTauri()) throw new Error('DVR storage is only available in the native app.')
  try {
    const raw = await invoke<{ config?: DvrConfig; rules?: SeriesRule[] }>('dvr_get_backup_configuration')
    const cfg = raw?.config, rules = raw?.rules
    const nonnegativeInteger = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
    if (!cfg || typeof cfg.storagePath !== 'string' || !cfg.storagePath.trim() || typeof cfg.autoDeleteUnprotected !== 'boolean' ||
        !([cfg.maxStorageBytes, cfg.minFreeDiskSpaceBytes, cfg.defaultPaddingStartMins, cfg.defaultPaddingEndMins, cfg.retentionDays, cfg.timeshiftBufferMins].every(nonnegativeInteger)) ||
        !Array.isArray(rules) || !rules.every(rule => rule && typeof rule.id === 'string' && rule.id.trim() &&
          typeof rule.title === 'string' && rule.title.trim() && (rule.channelId === null || typeof rule.channelId === 'string') &&
          ['all_episodes', 'new_only'].includes(rule.recordType) &&
          [rule.paddingStartMins, rule.paddingEndMins, rule.createdAt].every(nonnegativeInteger) &&
          [rule.retentionDays, rule.keepMaxEpisodes].every(v => v === null || nonnegativeInteger(v)) &&
          typeof rule.isActive === 'boolean') || new Set(rules.map(r => r.id)).size !== rules.length) {
      throw new Error('Unconfirmed durable DVR configuration.')
    }
    return { config: cfg, rules }
  } catch {
    throw new Error('DVR configuration could not be read safely.')
  }
}

export async function dvrGetRules(options?: { requireReceipt?: boolean }): Promise<SeriesRule[]> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_get_rules')
    if (options?.requireReceipt && (!Array.isArray(raw) || !raw.every(rule => rule && typeof rule.id === 'string' &&
      typeof rule.title === 'string' && (rule.channelId === null || typeof rule.channelId === 'string') &&
      ['all_episodes', 'new_only'].includes(rule.recordType) &&
      ['paddingStartMins', 'paddingEndMins', 'createdAt'].every(key => Number.isFinite(rule[key])) &&
      ['retentionDays', 'keepMaxEpisodes'].every(key => rule[key] === null || Number.isFinite(rule[key])) &&
      typeof rule.isActive === 'boolean'))) throw new Error('Unconfirmed DVR rules.')
    return Array.isArray(raw) ? (raw as SeriesRule[]) : []
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read series recording rules.')
  }
}

export async function dvrSaveRule(rule: SeriesRule): Promise<SeriesRule> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_save_rule', { rule })
    return raw as SeriesRule
  } catch (e) {
    throw toIngestError(e, 'Kinora could not save series rule.')
  }
}

export async function dvrDeleteRule(ruleId: string): Promise<void> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    await invoke('dvr_delete_rule', { ruleId })
  } catch (e) {
    throw toIngestError(e, 'Kinora could not delete series rule.')
  }
}

export async function dvrGetConfig(options?: { requireReceipt?: boolean }): Promise<DvrConfig> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_get_config')
    if (options?.requireReceipt) {
      const cfg = raw as Record<string, unknown> | null
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || typeof cfg.storagePath !== 'string' ||
          typeof cfg.autoDeleteUnprotected !== 'boolean' ||
          !['maxStorageBytes', 'minFreeDiskSpaceBytes', 'defaultPaddingStartMins', 'defaultPaddingEndMins', 'retentionDays', 'timeshiftBufferMins']
            .every(key => typeof cfg[key] === 'number' && Number.isFinite(cfg[key]))) {
        throw new Error('Unconfirmed DVR configuration.')
      }
    }
    return raw as DvrConfig
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read DVR settings.')
  }
}

export async function dvrSaveConfig(config: DvrConfig): Promise<DvrConfig> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke('dvr_save_config', { config })
    return raw as DvrConfig
  } catch (e) {
    throw toIngestError(e, 'Kinora could not save DVR settings.')
  }
}

export async function dvrGetStorageInfo(): Promise<StorageInfo | null> {
  if (!isTauri()) {
    return null
  }
  try {
    const raw = await invoke('dvr_get_storage_info')
    return raw as StorageInfo
  } catch (e) {
    throw toIngestError(e, 'Kinora could not check storage space.')
  }
}

export interface ScheduledSourceBinding {
  recordingId: string
  channelId: string
  streamUrl: string
}

export async function dvrBindScheduledSources(bindings: ScheduledSourceBinding[]): Promise<void> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  await invoke('dvr_bind_scheduled_sources', { bindings })
}

export interface ProgrammeCandidate {
  channelId: string
  channelName: string
  channelLogo?: string
  programmeId: string
  title: string
  description?: string
  startTime: number
  endTime: number
  isNew?: boolean
  isRepeat?: boolean
}

function isSeriesRecordingReceipt(value: unknown): value is Recording {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  const text = (v: unknown) => typeof v === 'string' && v.length > 0
  const nullableText = (v: unknown) => v === null || typeof v === 'string'
  const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
  return text(r.id) && text(r.channelId) && text(r.channelName) && text(r.title) &&
    nullableText(r.channelLogo) && nullableText(r.programmeId) && nullableText(r.description) &&
    nullableText(r.errorMessage) && nullableText(r.filePath) && nullableText(r.seriesRuleId) &&
    count(r.startTime) && count(r.endTime) && count(r.durationSecs) && count(r.createdAt) &&
    count(r.paddingStartMins) && count(r.paddingEndMins) && count(r.fileSizeBytes) &&
    typeof r.isProtected === 'boolean' && typeof r.status === 'string' &&
    ['scheduled', 'recording', 'completed', 'failed', 'cancelled'].includes(r.status)
}

export async function beginSeriesEvaluation(): Promise<number | null> {
  if (!isTauri()) return null
  const ticket = await invoke('begin_series_evaluation')
  if (ticket === null) return null
  if (typeof ticket !== 'number' || !Number.isSafeInteger(ticket) || ticket <= 0) {
    throw new Error('Series ticket was not confirmed.')
  }
  return ticket
}

export async function retireSeriesEvaluation(ticket: number): Promise<boolean> {
  return await invoke('retire_series_evaluation', { ticket }) === true
}

export interface SeriesEvaluationReceipt {
  recordings: Array<{ index: number; recording: Recording }>
  noMatch: number[]
  existingPartial: number[]
  rejected: Array<{ index: number; reason: 'owner_mismatch' | 'invalid_schedule' | 'unsupported_source' }>
  retryable: number[]
  retentionPending: boolean
  retentionChanged: boolean
}

export async function dvrEvaluateSeriesRules(programmes: ProgrammeCandidate[], ticket: number): Promise<SeriesEvaluationReceipt> {
  if (!isTauri()) throw new IngestError('blocked', 'DVR is only available in the native app.')
  try {
    const raw = await invoke<Record<string, unknown>>('dvr_evaluate_series_rules', { programmes, ticket })
    if (!raw || !Array.isArray(raw.recordings) || !Array.isArray(raw.noMatch) || !Array.isArray(raw.existingPartial) ||
        !Array.isArray(raw.rejected) || !Array.isArray(raw.retryable) || typeof raw.retentionPending !== 'boolean' ||
        typeof raw.retentionChanged !== 'boolean') {
      throw new Error('Invalid series receipt.')
    }
    const seen = new Set<number>()
    const index = (value: unknown): value is number => {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= programmes.length || seen.has(value)) return false
      seen.add(value)
      return true
    }
    if (!raw.recordings.every((row: { index?: unknown; recording?: unknown } | null) => {
      if (!row || !index(row.index) || !isSeriesRecordingReceipt(row.recording)) return false
      const candidate = programmes[row.index]!
      return row.recording.channelId === candidate.channelId && row.recording.programmeId === candidate.programmeId
    }) || !raw.rejected.every((r: { index?: unknown; reason?: unknown } | null) =>
      r && typeof r.reason === 'string' && ['owner_mismatch', 'invalid_schedule', 'unsupported_source'].includes(r.reason) && index(r.index)
    ) || !raw.retryable.every(index) || !raw.noMatch.every(index) || !raw.existingPartial.every(index) || seen.size !== programmes.length) {
      throw new Error('Invalid series outcomes.')
    }
    return raw as unknown as SeriesEvaluationReceipt
  } catch (e) {
    throw toIngestError(e, 'Kinora could not evaluate series recording rules.')
  }
}

const isIngestCode = (v: unknown): v is (typeof INGEST_CODES)[number] => INGEST_CODES.some((c) => c === v)
const isCount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
const isOptText = (v: unknown, max: number): v is string | null => v === null || isText(v, max)

const validBroadcastRole = (value: unknown): value is PlaylistBroadcastRole => value === 'channel' || value === 'radio' || value === 'unknown'

function parseChannel(raw: unknown): PlaylistChannel {
  const v = raw as Record<string, unknown> | null
  if (
    typeof v !== 'object' || v === null ||
    !isText(v.key, 600) || !isText(v.name, 1024) || !isText(v.streamUrl, 4096) || !isText(v.streamDisplay, 600) ||
    !isOptText(v.tvgId, 1024) || !isOptText(v.group, 1024) || !isOptText(v.logo, 2048) ||
    !isOptText(v.language, 1024) || !isOptText(v.country, 1024) ||
    !(v.chno === null || (isCount(v.chno, 99_999) && v.chno > 0)) ||
    !(v.broadcastRole === undefined || validBroadcastRole(v.broadcastRole)) ||
    !(v.catchup === undefined || isOptText(v.catchup, 128)) ||
    !(v.catchupDays === null || typeof v.catchupDays === 'undefined' || (isCount(v.catchupDays, 365) && v.catchupDays > 0)) ||
    !(v.catchupSource === undefined || isOptText(v.catchupSource, 4096)) ||
    !(v.httpUserAgent === undefined || isOptText(v.httpUserAgent, 2048)) ||
    !(v.httpReferrer === undefined || isOptText(v.httpReferrer, 4096))
  ) {
    throw new Error('The native shell returned a playlist channel in an unexpected shape.')
  }
  return {
    key: v.key,
    tvgId: v.tvgId,
    name: v.name,
    group: v.group,
    logo: v.logo,
    language: v.language,
    country: v.country,
    chno: v.chno,
    ...(validBroadcastRole(v.broadcastRole) ? { broadcastRole: v.broadcastRole } : {}),
    ...(v.catchup !== undefined ? { catchup: v.catchup as string | null } : {}),
    ...(v.catchupDays !== undefined ? { catchupDays: v.catchupDays as number | null } : {}),
    ...(v.catchupSource !== undefined ? { catchupSource: v.catchupSource as string | null } : {}),
    ...(v.httpUserAgent !== undefined ? { httpUserAgent: v.httpUserAgent as string | null } : {}),
    ...(v.httpReferrer !== undefined ? { httpReferrer: v.httpReferrer as string | null } : {}),
    streamUrl: v.streamUrl,
    streamDisplay: v.streamDisplay,
  }
}

export function parsePlaylistReport(raw: unknown): PlaylistReport {
  const v = raw as Record<string, unknown> | null
  if (
    typeof v !== 'object' || v === null ||
    !Array.isArray(v.channels) || v.channels.length > MAX_CHANNELS ||
    !isCount(v.skipped, Number.MAX_SAFE_INTEGER) || !isCount(v.duplicates, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(v.warnings) || v.warnings.length > 20 || !v.warnings.every((w): w is string => isText(w, 1024)) ||
    !isOptText(v.host, 256)
  ) {
    throw new Error('The native shell returned a playlist report in an unexpected shape.')
  }
  const epgUrls = Array.isArray(v.epgUrls)
    ? v.epgUrls.filter((u): u is string => isText(u, 2048)).slice(0, 5)
    : undefined
  return {
    channels: v.channels.map(parseChannel),
    skipped: v.skipped,
    duplicates: v.duplicates,
    warnings: [...v.warnings],
    host: v.host,
    ...(epgUrls && epgUrls.length > 0 ? { epgUrls } : {}),
  }
}

/** Turns an `invoke` rejection into a typed error. Unrecognised shapes are not echoed to the UI. */
export function toIngestError(raw: unknown, fallback = 'Kinora could not read that playlist.'): IngestError {
  const v = raw as Record<string, unknown> | null
  if (typeof v === 'object' && v !== null && isIngestCode(v.code) && isText(v.message, 500)) {
    return new IngestError(v.code, v.message)
  }
  return new IngestError('internal', fallback)
}

async function ingest(command: string, args: Record<string, string>): Promise<PlaylistReport> {
  let raw: unknown
  try {
    raw = await invoke(command, args)
  } catch (e) {
    throw toIngestError(e)
  }
  return parsePlaylistReport(raw)
}

/** Downloads and parses a playlist in Rust. `null` outside the native shell (browser dev, tests). */
export async function fetchPlaylist(url: string, operationId?: string): Promise<PlaylistReport | null> {
  if (!isTauri()) return null
  return ingest('fetch_playlist', { url, ...(operationId ? { operationId } : {}) })
}

/** Cancels one Setup-owned playlist, index, or guide fetch. Other source imports are unaffected. */
export async function cancelSetupFetch(operationId: string): Promise<boolean> {
  if (!isTauri()) return false
  try {
    const result: unknown = await invoke('cancel_setup_fetch', { operationId })
    return typeof result === 'boolean' ? result : false
  } catch {
    return false
  }
}

const LOGO_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
const MAX_LOGO_BYTES = 256 * 1024
/** Mirrors Policy::artwork().max_bytes (4 MB) in src-tauri/src/fetch.rs */
export const MAX_ARTWORK_BYTES = 4 * 1024 * 1024
type ChannelLogo = { mimeType: (typeof LOGO_MIMES)[number]; bytes: Uint8Array }

export function parseChannelLogo(raw: unknown): ChannelLogo | null {
  if (raw === null) return null
  const value = raw as Record<string, unknown> | null
  if (typeof value !== 'object' || value === null || !LOGO_MIMES.includes(value.mimeType as ChannelLogo['mimeType']) ||
    !Array.isArray(value.bytes) || value.bytes.length === 0 || value.bytes.length > MAX_LOGO_BYTES ||
    !value.bytes.every((byte) => isCount(byte, 255))) {
    throw new Error('The native shell returned an image in an unexpected shape.')
  }
  return { mimeType: value.mimeType as ChannelLogo['mimeType'], bytes: Uint8Array.from(value.bytes as number[]) }
}

export function parseArtwork(raw: unknown): ChannelLogo | null {
  return parseArtworkWithinLimit(raw,MAX_ARTWORK_BYTES)
}

function parseArtworkWithinLimit(raw:unknown,maxBytes:number):ChannelLogo|null {
  if (raw === null) return null
  const value = raw as Record<string, unknown> | null
  if (typeof value !== 'object' || value === null || !LOGO_MIMES.includes(value.mimeType as ChannelLogo['mimeType']) ||
    !Array.isArray(value.bytes) || value.bytes.length === 0 || value.bytes.length > maxBytes ||
    !value.bytes.every((byte) => isCount(byte, 255))) {
    throw new Error('The native shell returned an image in an unexpected shape.')
  }
  return { mimeType: value.mimeType as ChannelLogo['mimeType'], bytes: Uint8Array.from(value.bytes as number[]) }
}

const logoCache = new Map<string, Promise<string | null>>()

/** Fetches, caches and validates one small playlist logo in Rust; addresses stay out of the DOM. */
export async function loadChannelLogo(
  url: string | null,
  channelKey?: string | null,
  tvgId?: string | null,
): Promise<string | null> {
  if (!isTauri()) return null
  if (!url && !channelKey && !tvgId) return null
  const cacheKey = JSON.stringify([url ?? null, channelKey ?? null, tvgId ?? null])
  let pending = logoCache.get(cacheKey)
  if (!pending) {
    pending = invoke('fetch_channel_logo', {
      url: url || null,
      channelKey: channelKey || null,
      tvgId: tvgId || null,
    }).then((raw) => {
      const logo = parseChannelLogo(raw)
      if (!logo) return null
      let binary = ''
      for (let i = 0; i < logo.bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...logo.bytes.subarray(i, i + 0x8000))
      }
      return `data:${logo.mimeType};base64,${btoa(binary)}`
    })
    logoCache.set(cacheKey, pending)
    if (logoCache.size > 4096) {
      const oldest = logoCache.keys().next().value
      if (oldest) logoCache.delete(oldest)
    }
  }
  try {
    const resolved = await pending
    if (!resolved && logoCache.get(cacheKey) === pending) logoCache.delete(cacheKey)
    return resolved
  } catch {
    if (logoCache.get(cacheKey) === pending) logoCache.delete(cacheKey)
    return null
  }
}

const programmeArtCache = new Map<string, Promise<string | null>>()
const typedArtworkCache = new Map<string, Promise<string | null>>()
const localArtworkCache = new Map<string, Promise<string | null>>()

function bytesToDataUri(mimeType: string, bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return `data:${mimeType};base64,${btoa(binary)}`
}

export interface ArtworkCacheStats {
  fileCount: number
  totalBytes: number
  maxBytes: number
  failedCount: number
}

const ARTWORK_FAILURE_REASONS = [
  'blocked-address', 'authentication-required', 'request-rejected', 'http-error', 'timeout', 'too-large',
  'provider-unreachable', 'region-restricted', 'invalid-image', 'invalid-url',
] as const
export type ArtworkFailureReason = (typeof ARTWORK_FAILURE_REASONS)[number]
export interface ArtworkFailureStatus {
  reason: ArtworkFailureReason
  retryAt: number
  artworkKey: string
  url: string | null
}
const artworkFailures = new Map<string, ArtworkFailureStatus>()

export function getArtworkFailure(artworkKey: string, url: string | null): { reason: ArtworkFailureReason; retryAfterMs: number } | null {
  const failure = artworkFailures.get(`${artworkKey}|${url ?? ''}`)
  if (!failure) return null
  const retryAfterMs = Math.max(0, failure.retryAt - Date.now())
  if (!retryAfterMs) artworkFailures.delete(`${artworkKey}|${url ?? ''}`)
  return retryAfterMs ? { reason: failure.reason, retryAfterMs } : null
}

export function getArtworkFailureForItem(itemRef: string): { reason: ArtworkFailureReason; retryAfterMs: number } | null {
  const prefix = `art:${itemRef}:`
  for (const [cacheKey, failure] of [...artworkFailures].reverse()) {
    if (!cacheKey.startsWith(prefix)) continue
    const retryAfterMs = Math.max(0, failure.retryAt - Date.now())
    if (!retryAfterMs) artworkFailures.delete(cacheKey)
    else return { reason: failure.reason, retryAfterMs }
  }
  return null
}

export async function retryArtworkForItem(itemRef: string): Promise<void> {
  const prefix = `art:${itemRef}:`
  for (const [cacheKey, failure] of [...artworkFailures].reverse()) {
    if (!cacheKey.startsWith(prefix)) continue
    await loadCachedArtwork(failure.artworkKey, failure.url, true)
    return
  }
}

function parseArtworkFailure(raw: unknown): { reason: ArtworkFailureReason; retryAfterMs: number } | null {
  if (raw === null) return null
  const value = raw as Record<string, unknown> | null
  if (typeof value !== 'object' || value === null ||
    !ARTWORK_FAILURE_REASONS.includes(value.reason as ArtworkFailureReason) ||
    typeof value.retryAfterMs !== 'number' || !Number.isInteger(value.retryAfterMs) || value.retryAfterMs < 0 || value.retryAfterMs > 30_000) {
    throw new Error('The native shell returned artwork failure information in an unexpected shape.')
  }
  return { reason: value.reason as ArtworkFailureReason, retryAfterMs: value.retryAfterMs }
}

export interface MetadataCredentials {
  tmdbApiKey: string
  tvdbApiKey: string
  tvdbPin: string
  opensubtitlesApiKey?: string
  traktProfiles?: Record<string, TraktVaultCredentials>
}

export async function loadPodcastProfileVault(profileId: string): Promise<string | null> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) return null
  try {
    const raw = await invoke<unknown>('load_podcast_profile', { profileId })
    if (raw === null) return null
    if (typeof raw === 'string' && raw.length <= 16 * 1024 * 1024) return raw
    throw new Error('Unexpected podcast data shape.')
  } catch {
    throw new Error('Saved podcast data could not be read safely.')
  }
}

export async function savePodcastProfileVault(profileId: string, data: string): Promise<boolean> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) || data.length > 16 * 1024 * 1024) return false
  try {
    await invoke('save_podcast_profile', { profileId, data })
    return await loadPodcastProfileVault(profileId) === data
  } catch {
    return false
  }
}

export async function clearPodcastProfileVault(profileId: string): Promise<boolean> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) return false
  try {
    await invoke('clear_podcast_profile', { profileId })
    return await loadPodcastProfileVault(profileId) === null
  } catch {
    return false
  }
}

export interface TraktVaultCredentials {
  clientSecret: string
  accessToken: string
  refreshToken: string
  expiresAt: number
}

function sameMetadataCredentials(a: MetadataCredentials, b: MetadataCredentials): boolean {
  const profiles = (value: Record<string, TraktVaultCredentials> = {}) => JSON.stringify(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  )
  return a.tmdbApiKey === b.tmdbApiKey.trim() && a.tvdbApiKey === b.tvdbApiKey.trim() &&
    a.tvdbPin === b.tvdbPin.trim() && (a.opensubtitlesApiKey ?? '') === (b.opensubtitlesApiKey ?? '').trim() &&
    profiles(a.traktProfiles) === profiles(b.traktProfiles)
}

export async function loadMediaServerTokensVault(): Promise<Record<string, string> | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('load_media_server_tokens', {})
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    return Object.fromEntries(Object.entries(raw).filter(([id, token]) => id.length > 0 && typeof token === 'string')) as Record<string, string>
  } catch {
    return null
  }
}

export async function saveMediaServerTokensVault(tokens: Record<string, string>): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('save_media_server_tokens', { tokens }) === true
  } catch {
    return false
  }
}

export type OwnedProgrammeArtworkReceipt = { origin: ProgrammeArtworkOrigin; dataUrl: string; sha256: string }
export type OwnedProgrammeArtworkRetry =
  | { status: 'replaced' | 'changed'; artwork: OwnedProgrammeArtworkReceipt }
  | { status: 'same-bytes' | 'missing' | 'refused' | 'recovery-required' | 'owner-retired' | 'unavailable' }

export function programmeArtworkOriginKey(origin: ProgrammeArtworkOrigin): string {
  return JSON.stringify([origin.guide,origin.channel,origin.start,origin.stop,origin.publication,origin.role,origin.urlDigest])
}
function validProgrammeOrigin(origin: ProgrammeArtworkOrigin): boolean {
  try { return Boolean(parseProgrammeArtworkOrigin(origin,origin.guide,origin.channel,origin.start,origin.stop) &&
    isText(origin.guide,48) && /^gd-[a-z0-9-]+$/.test(origin.guide) && isText(origin.channel,1024) &&
    isTime(origin.start) && isTime(origin.stop) && origin.stop>origin.start) }
  catch { return false }
}
async function parseOwnedProgrammeArtwork(raw:unknown,origin:ProgrammeArtworkOrigin):Promise<OwnedProgrammeArtworkReceipt|null>{
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return null
  const value=raw as Record<string,unknown>
  if (!isArtworkDigest(value.sha256)) return null
  const exact=parseProgrammeArtworkOrigin(value.origin,origin.guide,origin.channel,origin.start,origin.stop)
  if (!exact || programmeArtworkOriginKey(exact)!==programmeArtworkOriginKey(origin)) return null
  const parsed=parseArtwork(raw)
  if (!parsed) return null
  const bytes=Uint8Array.from(parsed.bytes)
  const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.buffer))].map(b=>b.toString(16).padStart(2,'0')).join('')
  if (digest!==value.sha256) return null
  return {origin:exact,sha256:digest,dataUrl:bytesToDataUri(parsed.mimeType,bytes)}
}

/** No persistent renderer URL memo: exact native owner cache handles coalescing
 * and retry. Only simultaneous identical requests may share a promise. */
const ownedProgrammeArtPending=new Map<string,Promise<OwnedProgrammeArtworkReceipt|null>>()
export async function loadProgrammeArtworkReceipt(origin:ProgrammeArtworkOrigin):Promise<OwnedProgrammeArtworkReceipt|null>{
  if (!isTauri()||!validProgrammeOrigin(origin)) return null
  const key=programmeArtworkOriginKey(origin)
  let pending=ownedProgrammeArtPending.get(key)
  if (!pending) {
    if (ownedProgrammeArtPending.size>=4096) return null
    pending=invoke('programme_artwork_receipt',{origin}).then(raw=>parseOwnedProgrammeArtwork(raw,origin)).catch(()=>null)
    ownedProgrammeArtPending.set(key,pending)
  }
  try { return await pending }
  finally { if (ownedProgrammeArtPending.get(key)===pending) ownedProgrammeArtPending.delete(key) }
}
export async function retryProgrammeArtwork(origin:ProgrammeArtworkOrigin,failedSha256:string):Promise<OwnedProgrammeArtworkRetry>{
  if (!isTauri()||!validProgrammeOrigin(origin)||!isArtworkDigest(failedSha256)) return {status:'refused'}
  try {
    const raw=await invoke('programme_artwork_retry',{origin,failedSha256}) as Record<string,unknown>|null
    const status=raw?.status
    if (status==='replaced'||status==='changed') {
      const artwork=await parseOwnedProgrammeArtwork(raw?.artwork,origin)
      if (!artwork) return {status:'refused'}
      if (artwork.sha256===failedSha256) return {status:'same-bytes'}
      return {status,artwork}
    }
    if (status==='same-bytes'||status==='missing'||status==='refused'||status==='recovery-required'||status==='owner-retired'||status==='unavailable') return {status}
    return {status:'refused'}
  } catch { return {status:'refused'} }
}

/** Fetches, caches and validates programme artwork in Rust; returns base64 data URI or null. */
export async function loadProgrammeArtwork(url: string | null): Promise<string | null> {
  if (!url) return null
  if (!isTauri()) return null
  let pending = programmeArtCache.get(url)
  if (!pending) {
    pending = invoke('fetch_programme_artwork', { url }).then((raw) => {
      const art = parseArtwork(raw)
      if (!art) return null
      return bytesToDataUri(art.mimeType, art.bytes)
    })
    programmeArtCache.set(url, pending)
    if (programmeArtCache.size > 4096) {
      const oldest = programmeArtCache.keys().next().value
      if (oldest) programmeArtCache.delete(oldest)
    }
  }
  try {
    const resolved = await pending
    if (!resolved && programmeArtCache.get(url) === pending) programmeArtCache.delete(url)
    return resolved
  } catch {
    if (programmeArtCache.get(url) === pending) programmeArtCache.delete(url)
    return null
  }
}

/** Fetches and persistently caches typed artwork (movie poster, backdrop, season, still) in Rust. */
export async function loadCachedArtwork(
  artworkKey: string,
  url: string | null,
  forceRefresh = false,
): Promise<string | null> {
  if (!artworkKey) return null
  if (!isTauri()) return url
  const cacheMapKey = `${artworkKey}|${url ?? ''}`
  if (forceRefresh) {
    typedArtworkCache.delete(cacheMapKey)
    artworkFailures.delete(cacheMapKey)
  }
  let pending = typedArtworkCache.get(cacheMapKey)
  if (!pending) {
    const request = invoke('fetch_artwork', {
      artworkKey,
      url: url ?? null,
      forceRefresh,
    }).then((raw) => {
      const value = raw as Record<string, unknown> | null
      if (typeof value !== 'object' || value === null || !('artwork' in value) || !('failure' in value)) {
        throw new Error('The native shell returned artwork in an unexpected shape.')
      }
      const art = parseArtwork(value.artwork)
      const failure = parseArtworkFailure(value.failure)
      if (typedArtworkCache.get(cacheMapKey) === request) {
        if (failure) {
          artworkFailures.delete(cacheMapKey)
          artworkFailures.set(cacheMapKey, { reason: failure.reason, retryAt: Date.now() + failure.retryAfterMs, artworkKey, url })
          if (artworkFailures.size > 512) artworkFailures.delete(artworkFailures.keys().next().value!)
        }
        else artworkFailures.delete(cacheMapKey)
      }
      if (!art) return null
      return bytesToDataUri(art.mimeType, art.bytes)
    })
    pending = request
    typedArtworkCache.set(cacheMapKey, pending)
    if (typedArtworkCache.size > 4096) {
      const oldest = typedArtworkCache.keys().next().value
      if (oldest) typedArtworkCache.delete(oldest)
    }
  }
  try {
    const resolved = await pending
    if (!resolved && typedArtworkCache.get(cacheMapKey) === pending) typedArtworkCache.delete(cacheMapKey)
    return resolved
  } catch {
    if (typedArtworkCache.get(cacheMapKey) === pending) {
      artworkFailures.delete(cacheMapKey)
      typedArtworkCache.delete(cacheMapKey)
    }
    return null
  }
}

// Dedicated FLAC front-cover bound, matching native PICTURE admission.
// Generic artwork retains its separate 4 MiB limit.
export const MAX_EMBEDDED_COVER_BYTES=5*1024*1024
export function isNativeEmbeddedCoverOwnerId(value:string):boolean {
  if(!/^la_(?:0|[1-9][0-9]{0,19})$/.test(value))return false
  const decimal=value.slice(3)
  return decimal.length<20||decimal<='18446744073709551615'
}
// Embedded covers are admitted only for an indexed track and exact digest
// from the current native catalogue, never a caller-supplied file path.
export async function loadLocalEmbeddedCover(mediaId: string, expectedSha256: string): Promise<string | null> {
  if (!isTauri() || !isNativeEmbeddedCoverOwnerId(mediaId) || !/^[a-f0-9]{64}$/.test(expectedSha256)) return null
  try {
    const art = parseArtworkWithinLimit(await invoke('load_local_media_artwork', {mediaId,variant:'cover'}),MAX_EMBEDDED_COVER_BYTES)
    if (!art || (art.mimeType !== 'image/png' && art.mimeType !== 'image/jpeg')) return null
    const hash = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(art.bytes).buffer)
    const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('')
    return digest === expectedSha256 ? bytesToDataUri(art.mimeType,art.bytes) : null
  } catch { return null }
}

/** Reads validated local sidecar/folder artwork for a scanned local media item via Rust IPC. */
export async function loadLocalMediaArtwork(
  mediaId: string,
  variant: 'poster' | 'backdrop' | 'still' = 'poster',
  fresh = false,
): Promise<string | null> {
  if (!mediaId) return null
  if (!isTauri()) return null
  // Exact episode inspection may require a new authority receipt after a library rescan.
  // Neither the caller's path nor a guessed alternate role crosses the IPC boundary.
  if (fresh) {
    try {
      const art = parseArtwork(await invoke('load_local_media_artwork', { mediaId, variant }))
      return art ? bytesToDataUri(art.mimeType, art.bytes) : null
    } catch { return null }
  }
  const key = `${mediaId}:${variant}`
  let pending = localArtworkCache.get(key)
  if (!pending) {
    pending = invoke('load_local_media_artwork', { mediaId, variant }).then((raw) => {
      const art = parseArtwork(raw)
      if (!art) return null
      return bytesToDataUri(art.mimeType, art.bytes)
    })
    localArtworkCache.set(key, pending)
    if (localArtworkCache.size > 1024) {
      const oldest = localArtworkCache.keys().next().value
      if (oldest) localArtworkCache.delete(oldest)
    }
  }
  try {
    const resolved = await pending
    if (!resolved && localArtworkCache.get(key) === pending) localArtworkCache.delete(key)
    return resolved
  } catch {
    if (localArtworkCache.get(key) === pending) localArtworkCache.delete(key)
    return null
  }
}

export async function getArtworkCacheStats(): Promise<ArtworkCacheStats | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('artwork_cache_stats', {})
    if (!raw || typeof raw !== 'object') return null
    const r = raw as Record<string, unknown>
    return {
      fileCount: typeof r.fileCount === 'number' ? r.fileCount : 0,
      totalBytes: typeof r.totalBytes === 'number' ? r.totalBytes : 0,
      maxBytes: typeof r.maxBytes === 'number' ? r.maxBytes : 150 * 1024 * 1024,
      failedCount: typeof r.failedCount === 'number' ? r.failedCount : 0,
    }
  } catch {
    return null
  }
}

export async function clearArtworkCache(): Promise<number | null> {
  logoCache.clear()
  programmeArtCache.clear()
  typedArtworkCache.clear()
  localArtworkCache.clear()
  artworkFailures.clear()
  if (!isTauri()) return null
  try {
    const freed = await invoke('clear_artwork_cache', {})
    return typeof freed === 'number' ? freed : 0
  } catch {
    return null
  }
}

export async function retryFailedArtwork(): Promise<boolean> {
  programmeArtCache.clear()
  typedArtworkCache.clear()
  artworkFailures.clear()
  if (!isTauri()) return false
  try {
    await invoke('retry_failed_artwork', {})
    return true
  } catch {
    return false
  }
}

/** Reads a file the user picked with `<input type="file">` and parses it in Rust; no path is shared. */
export async function readPlaylistFile(file: File): Promise<PlaylistReport | null> {
  if (!isTauri()) return null
  if (file.size > MAX_PLAYLIST_BYTES) throw new IngestError('too-large', 'That file is larger than the 25 MB playlist limit.')
  return ingest('parse_playlist_text', { text: await file.text() })
}

/** Returns the platform's local `kstream` custom-protocol origin (`http://kstream.localhost` on Android/Windows WebViews, `kstream://localhost` on Linux/macOS). */
export function kstreamOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin === 'http://tauri.localhost') {
    return 'http://kstream.localhost'
  }
  return 'kstream://localhost'
}

/** Returns true when `url` is a local Kinora `kstream` protocol URL (either `kstream://localhost/...` or Android/Windows `http://kstream.localhost/...`). */
export function isKstreamUrl(url: string): boolean {
  return url.startsWith('kstream://localhost/') || url.startsWith('http://kstream.localhost/')
}

/** Mirrors `Opened` in src-tauri/src/stream.rs. */
export interface OpenedStream {
  /** `kstream://localhost/<handle>` (or `http://kstream.localhost/<handle>` on Android/Windows): the only address the page ever gets for a stream. */
  url: string
  session: number
  format?: 'hls' | 'dash' | 'direct'
}

export const STREAM_ADDRESS = /^(?:kstream:\/\/localhost|http:\/\/kstream\.localhost)\/[0-9a-f]{32}$/

export function parseOpenedStream(raw: unknown): OpenedStream {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || typeof v.url !== 'string' || !STREAM_ADDRESS.test(v.url) || !isCount(v.session, Number.MAX_SAFE_INTEGER) || v.session < 1) {
    throw new Error('The native shell returned a stream session in an unexpected shape.')
  }
  const format = v.format === 'dash' ? 'dash' as const : v.format === 'direct' ? 'direct' as const : v.format === 'hls' ? 'hls' as const : undefined
  return format ? { url: v.url, session: v.session, format } : { url: v.url, session: v.session }
}

/** Runs async commands one at a time, in the order they were asked for, whatever happens to each. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run)
    tail = next.catch(() => undefined)
    return next
  }
}

// Rust keeps one stream session: each open ends the previous one. The commands are async in Rust and
// may finish out of order, so they are sent one at a time: the session Rust keeps is then always the
// last one the page asked for (rapid channel changes, React's double-run effects in development).
const queued = serial()

/** Options passed when opening a stream, such as custom headers, User-Agent or Referrer overrides. */
export interface StreamOptions {
  userAgent?: string | null
  referrer?: string | null
  headers?: Record<string, string> | null
  /** Keep already-open Rust sessions alive (up to 4 concurrent streams, e.g. Live Mosaic). */
  keepExisting?: boolean
  /** Open extensionless media endpoints directly instead of parsing as HLS playlists. */
  direct?: boolean
}

/**
 * Starts a guarded playback session in Rust for a playlist channel's stream address and returns an
 * opaque `kstream` address for hls.js. `null` outside the native shell. Rejects with `IngestError`
 * (`unsupported-stream`, `blocked`...) when the stream cannot be played.
 */
export async function openStream(streamUrl: string, options?: StreamOptions): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  return queued(async () => {
    let raw: unknown
    try {
      if (streamUrl.startsWith('xtream://')) {
        const withoutPrefix = streamUrl.slice('xtream://'.length)
        const [hostAndPath, search] = withoutPrefix.split('?')
        const [sourceId = '', streamType = 'live', itemId = ''] = (hostAndPath ?? '').split('/')
        const params = new URLSearchParams(search ?? '')
        const extension = params.get('ext') ?? undefined
        const publication=params.get('publication')
        if(!validXtreamPublication(publication))throw new IngestError('storage','Select the current provider catalogue item again.')
        const parentSeries=params.get('parentSeries'), detailPublication=params.get('detailPublication')
        const series=streamType==='series'
        if(withoutPrefix.split('?').length!==2||(hostAndPath??'').split('/').length!==3||[...params.keys()].some(key=>!['ext','publication',...(series?['parentSeries','detailPublication']:[])].includes(key))||params.getAll('publication').length!==1||params.getAll('ext').length>1||
          (series&&(!extension||!/^[A-Za-z0-9]{1,12}$/.test(extension)||!parentSeries||!/^[A-Za-z0-9_-]{1,128}$/.test(parentSeries)||!validXtreamPublication(detailPublication)||params.getAll('parentSeries').length!==1||params.getAll('detailPublication').length!==1)))throw new IngestError('storage','Invalid provider selection.')
        raw = await invoke('open_xtream_stream', { sourceId, streamType, itemId, extension,publication,...(series?{parentSeries,detailPublication}:{}) })
      } else if (streamUrl.startsWith('stalker-owned://')) {
        const ref = parseOwnedStalkerStreamUrl(streamUrl)
        if (!ref) throw stalkerInvalid()
        raw = await invoke('stalker_open_saved', { ...ref })
      } else if (streamUrl.startsWith('stalker-owned-catchup://')) {
        const ref = parseOwnedStalkerCatchupUrl(streamUrl)
        if (!ref) throw stalkerInvalid()
        raw = await invoke('stalker_open_catchup_saved', ref)
      } else if (streamUrl.startsWith('stalker://') || streamUrl.startsWith('stalker-vod://') || streamUrl.startsWith('stalker-catchup://')) {
        throw new IngestError('storage','Reconnect the exact saved Stalker source in Sources. Legacy command-only addresses cannot be played.')
      } else {
        const payload: { url: string; options?: StreamOptions | null } = { url: streamUrl }
        if (options !== undefined) payload.options = options
        raw = await invoke('open_stream', payload)
      }
    } catch (e) {
      throw toIngestError(e)
    }
    return parseOpenedStream(raw)
  })
}

/** Ends a playback session in Rust, cancelling its requests. Closing an older session is harmless. */
export async function closeStream(session: number): Promise<void> {
  if (!isTauri()) return
  await queued(() => invoke('close_stream', { session }))
}

/** Mirrors `SavedChannel` in src-tauri/src/sources.rs: metadata only, never a stream address. */
export interface SavedChannel {
  key: string
  tvgId: string | null
  name: string
  group: string | null
  chno: number | null
  broadcastRole?: PlaylistBroadcastRole
  logo?: string | null
}

/** Mirrors `SavedSource` in src-tauri/src/sources.rs. `url` may carry a token: never display it. */
export interface SavedSource {
  id: string
  name: string
  origin: 'url' | 'file'
  url: string | null
  label: string
  addedAt: number
  lastSuccess: number | null
  skipped: number
  duplicates: number
  channels: SavedChannel[]
}

/** Mirrors `Notice` in sources.rs: why saved sources could not simply be loaded. */
export type StorageNotice = 'recovered' | 'newer-version' | 'unreadable'
const NOTICES: readonly StorageNotice[] = ['recovered', 'newer-version', 'unreadable']

const isNotice = (v: unknown): v is StorageNotice => NOTICES.some((n) => n === v)
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function parseSavedChannel(raw: unknown): SavedChannel {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.key, 600) || !isText(v.name, 1024) || !isOptText(v.tvgId, 1024) ||
      !(v.group === null || (typeof v.group === 'string' && v.group.length <= 1024)) || !(v.chno === null || (isCount(v.chno, 99_999) && v.chno > 0)) ||
      !(v.broadcastRole === undefined || validBroadcastRole(v.broadcastRole)) ||
      !(v.logo === undefined || v.logo === null || isText(v.logo, 2048))) {
    throw new Error('Saved channel data is in an unexpected shape.')
  }
  return { key: v.key, tvgId: v.tvgId, name: v.name, group: v.group, chno: v.chno, ...(validBroadcastRole(v.broadcastRole) ? { broadcastRole: v.broadcastRole } : {}), ...(v.logo ? { logo: v.logo as string } : {}) }
}

export function parseSavedSource(raw: unknown): SavedSource {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 48) || !/^pl-[a-z0-9-]+$/.test(v.id) || !isText(v.name, 200) || !isText(v.label, 480) ||
      !(v.origin === 'url' ? isText(v.url, 2048) : v.origin === 'file' && v.url === null) ||
      !isTime(v.addedAt) || !(v.lastSuccess === null || isTime(v.lastSuccess)) ||
      !isCount(v.skipped, 2 ** 32) || !isCount(v.duplicates, 2 ** 32) || !Array.isArray(v.channels) || v.channels.length > MAX_CHANNELS) {
    throw new Error('Saved source data is in an unexpected shape.')
  }
  const origin = v.origin === 'url' ? 'url' : 'file'
  return {
    id: v.id, name: v.name, origin, url: origin === 'url' && typeof v.url === 'string' ? v.url : null, label: v.label, addedAt: v.addedAt,
    lastSuccess: v.lastSuccess, skipped: v.skipped, duplicates: v.duplicates, channels: v.channels.map(parseSavedChannel),
  }
}

/** Mirrors `SavedGuide` in src-tauri/src/sources.rs. `url` may carry a token: never display it. */
export interface SavedGuide {
  id: string
  name: string
  origin: 'url' | 'file'
  url: string | null
  label: string
  addedAt: number
  lastSuccess: number | null
  /** Playlist sources whose channels this guide is matched against. */
  playlists: string[]
}

/** Mirrors `SavedMapping` in sources.rs: a playlist channel matched by hand to a guide channel. */
export interface SavedMapping {
  channel: string
  guide: string
  xmltvId: string
}

export interface SavedXtreamSource {
  id: string
  name: string
  addedAt: number
  lastSuccess: number | null
  movies: number
  series: number
  liveChannels?: number
  hasLive?: boolean
  hasVod?: boolean
  hasSeries?: boolean
  hasEpg?: boolean
  hasCatchup?: boolean
  status?: string | null
  expDate?: string | null
  enabled?: boolean
}

export function parseSavedXtreamSource(raw: unknown): SavedXtreamSource {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 48) || !/^xt-[a-z0-9-]+$/.test(v.id) || !isText(v.name, 48) ||
      !isTime(v.addedAt) || !(v.lastSuccess === null || isTime(v.lastSuccess)) ||
      !isCount(v.movies, 25_000) || !isCount(v.series, 25_000)) {
    throw new Error('Saved provider data is in an unexpected shape.')
  }
  return {
    id: v.id,
    name: v.name,
    addedAt: v.addedAt,
    lastSuccess: v.lastSuccess,
    movies: v.movies,
    series: v.series,
    liveChannels: typeof v.liveChannels === 'number' && isCount(v.liveChannels, 25_000) ? v.liveChannels : 0,
    hasLive: Boolean(v.hasLive),
    hasVod: typeof v.hasVod === 'boolean' ? v.hasVod : v.movies > 0,
    hasSeries: typeof v.hasSeries === 'boolean' ? v.hasSeries : v.series > 0,
    hasEpg: Boolean(v.hasEpg),
    hasCatchup: Boolean(v.hasCatchup),
    status: typeof v.status === 'string' ? v.status : null,
    expDate: typeof v.expDate === 'string' ? v.expDate : null,
    enabled: typeof v.enabled === 'boolean' ? v.enabled : true,
  }
}

/** Everything Rust saves (sources.rs `Saved`). */
export interface SavedState {
  sources: SavedSource[]
  guides: SavedGuide[]
  mappings: SavedMapping[]
  xtreamSources?: SavedXtreamSource[]
}

const MAX_GUIDES = 32
const GUIDE_ID = /^gd-[a-z0-9-]+$/

export function parseSavedGuide(raw: unknown): SavedGuide {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.id, 48) || !GUIDE_ID.test(v.id) || !isText(v.name, 200) || !isText(v.label, 480) ||
      !(v.origin === 'url' ? isText(v.url, 2048) : v.origin === 'file' && v.url === null) ||
      !isTime(v.addedAt) || !(v.lastSuccess === null || isTime(v.lastSuccess)) ||
      !Array.isArray(v.playlists) || v.playlists.length > 100 || !v.playlists.every((p): p is string => isText(p, 48))) {
    throw new Error('Saved guide data is in an unexpected shape.')
  }
  const origin = v.origin === 'url' ? 'url' : 'file'
  return {
    id: v.id, name: v.name, origin, url: origin === 'url' && typeof v.url === 'string' ? v.url : null, label: v.label,
    addedAt: v.addedAt, lastSuccess: v.lastSuccess, playlists: [...v.playlists],
  }
}

export function parseSavedMapping(raw: unknown): SavedMapping {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.channel, 8192) || !isText(v.guide, 48) || !isText(v.xmltvId, 1024)) {
    throw new Error('Saved guide match is in an unexpected shape.')
  }
  return { channel: v.channel, guide: v.guide, xmltvId: v.xmltvId }
}

/** Loads saved sources from Rust. `null` outside the native shell (browser dev and tests keep memory-only sources). */
export async function loadSources(options?: { receiptOnly?: boolean; sourceOperation?: boolean }): Promise<(SavedState & { notice: StorageNotice | null; guideCleanupPending?: boolean; providerCleanupPending?: boolean }) | null> {
  if (!isTauri()) return null
  const raw = await (options?.receiptOnly && options.sourceOperation
    ? invoke('read_saved_sources_receipt', {sourceOperation:true})
    : invoke(options?.receiptOnly ? 'read_saved_sources_receipt' : 'load_sources')) as Record<string, unknown> | null
  const notice = raw?.notice ?? null
  if (raw?.guideCleanupPending !== undefined && typeof raw.guideCleanupPending !== 'boolean') {
    throw new Error('Saved guide cleanup arrived in an unexpected shape.')
  }
  if(raw?.providerCleanupPending!==undefined&&typeof raw.providerCleanupPending!=='boolean'){
    throw new Error('Saved provider cleanup arrived in an unexpected shape.')
  }
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.sources) || !Array.isArray(raw.guides) || raw.guides.length > MAX_GUIDES ||
      !Array.isArray(raw.mappings) || raw.mappings.length > 50_000 || !(raw.xtreamSources === undefined || (Array.isArray(raw.xtreamSources) && raw.xtreamSources.length <= 100)) || !(notice === null || isNotice(notice))) {
    throw new Error('Saved sources arrived in an unexpected shape.')
  }
  return {
    sources: raw.sources.map(parseSavedSource), guides: raw.guides.map(parseSavedGuide), mappings: raw.mappings.map(parseSavedMapping), notice,
    ...(typeof raw.guideCleanupPending === 'boolean' ? { guideCleanupPending: raw.guideCleanupPending } : {}),
    ...(typeof raw.providerCleanupPending==='boolean'?{providerCleanupPending:raw.providerCleanupPending}:{}),
    ...(Array.isArray(raw.xtreamSources) ? { xtreamSources: raw.xtreamSources.map(parseSavedXtreamSource) } : {}),
  }
}

const saves = serial()
export type SavedSourceWriteLease = { ready: Promise<void>; release: () => void }
let sourceWriteLease: SavedSourceWriteLease | null = null
export function acquireSavedSourceWriteLease(): SavedSourceWriteLease | null {
  if (sourceWriteLease) return null
  const lease: SavedSourceWriteLease = {
    ready: saves(async () => {}),
    release: () => { if (sourceWriteLease === lease) sourceWriteLease = null },
  }
  sourceWriteLease = lease
  return lease
}

/** Replaces the saved sources, guides and matches. Saves run in order. */
export async function saveSources(saved: SavedState, lease?: SavedSourceWriteLease, checked = false, expected?: SavedState, guidePreview?: { id: string; publication: string }, replaceGuideDefinitions = false): Promise<void> {
  if (sourceWriteLease ? sourceWriteLease !== lease : lease !== undefined) {
    throw new Error('Saved source restoration owns the writer. Wait and reload sources before making changes.')
  }
  if (expected !== undefined && !checked) throw new IngestError('storage', 'A conditional source save must be checked.')
  if ((lease && replaceGuideDefinitions) || ((lease || replaceGuideDefinitions) && (expected !== undefined || guidePreview !== undefined))) throw new IngestError('storage', 'Source restoration cannot replace an admitted guide preview.')
  const native = isTauri()
  if (guidePreview !== undefined && (!native || !checked || !expected || !validXtreamPublication(guidePreview.publication))) {
    throw new IngestError('storage', 'Kinora could not verify the guide save.')
  }
  if (!native && expected !== undefined) throw new IngestError('storage', 'Kinora could not verify the source save.')
  if (!native) return
  await saves(async () => {
    try {
      const result = await invoke('save_sources', { saved, ...(checked ? {checked:true} : {}), ...(expected === undefined ? {} : { expected }), ...(guidePreview ? { guidePreview } : {}), ...(lease ? { replaceGuideDefinitions: 'restore' } : replaceGuideDefinitions ? { replaceGuideDefinitions: 'reset' } : {}) })
      // Conditional writes return null only after the native owner commits.
      if (expected !== undefined && result !== null) throw new IngestError('storage', 'Kinora could not verify the source save.')
    } catch (e) {
      throw toIngestError(e)
    }
  })
}

/** Conditional durable definition removal and exact native cache retirement. */
export async function removeSavedGuide(saved: SavedState, expected: SavedState, id: string): Promise<'removed' | 'cache-pending'> {
  if (!isTauri() || sourceWriteLease) throw new IngestError('storage', 'Saved sources are unavailable.')
  return saves(async () => {
    try {
      const result = await invoke('save_sources', { saved, expected, checked: true, retireGuide: id })
      if (result !== 'removed' && result !== 'cache-pending') throw new Error('Missing guide removal receipt.')
      return result
    } catch (error) { throw toIngestError(error, 'Guide removal could not be verified.') }
  })
}

/** Mirrors `MAX_GUIDE_BYTES` in src-tauri/src/fetch.rs: a downloaded or picked guide, before decompression. */
export const MAX_GUIDE_BYTES = 64 * 1024 * 1024

/** Mirrors `Summary` in src-tauri/src/guides.rs: what Rust holds for one guide. */
export interface GuideSummary {
  /** Opaque native publication, required to admit a newly read source. */
  publication?: string
  channels: number
  programmes: number
  /** Earliest start and latest stop kept (UTC ms); null when there are no programmes. */
  first: number | null
  last: number | null
  /** When the guide was read (UTC ms). */
  fetchedAt: number
  skipped: number
  duplicates: number
  warnings: string[]
}

const isOptTime = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v))

export function parseGuideSummary(raw: unknown): GuideSummary {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isCount(v.channels, 20_000) || !isCount(v.programmes, 150_000) ||
      !isOptTime(v.first) || !isOptTime(v.last) || !isTime(v.fetchedAt) || !isCount(v.skipped, 2 ** 32) || !isCount(v.duplicates, 2 ** 32) ||
      !Array.isArray(v.warnings) || v.warnings.length > 20 || !v.warnings.every((w): w is string => isText(w, 300))) {
    throw new Error('The native shell returned a guide summary in an unexpected shape.')
  }
  if (!validXtreamPublication(v.publication)) {
    throw new IngestError('storage', 'Kinora could not verify the guide cache. Refresh the guide or choose its file again.')
  }
  return { channels: v.channels, programmes: v.programmes, first: v.first, last: v.last, fetchedAt: v.fetchedAt, skipped: v.skipped, duplicates: v.duplicates, warnings: [...v.warnings], publication: v.publication }
}

async function guideCall(command: string, args: Parameters<typeof invoke>[1], options?: Parameters<typeof invoke>[2]): Promise<GuideSummary> {
  let raw: unknown
  try {
    raw = await invoke(command, args, options)
  } catch (e) {
    throw toIngestError(e)
  }
  return parseGuideSummary(raw)
}

/** Downloads and parses an XMLTV guide in Rust, under the page's id for it. `null` outside the native shell. */
export async function fetchGuide(id: string, url: string, operationId?: string, savedOwnerAddedAt?: number): Promise<GuideSummary | null> {
  if (!isTauri()) return null
  if (savedOwnerAddedAt !== undefined && !isTime(savedOwnerAddedAt)) throw new IngestError('storage', 'Select the current saved guide again.')
  return guideCall('fetch_guide', { id, url, ...(operationId ? { operationId } : {}), ...(savedOwnerAddedAt === undefined ? {} : { savedOwnerAddedAt }) })
}

/** Renderer-only refusal: the selected file was never submitted to the native guide importer. */
export class GuideFileAdmissionRetired extends Error {}

/** Sends the bytes of a guide file the user picked (plain or gzip) to Rust; no path is shared. */
export async function readGuideFile(id: string, file: File, savedOwnerAddedAt?: number, current:()=>boolean=()=>true): Promise<GuideSummary | null> {
  if (!isTauri()) return null
  if (savedOwnerAddedAt !== undefined && !isTime(savedOwnerAddedAt)) throw new IngestError('storage', 'Select the current saved guide again.')
  if (file.size > MAX_GUIDE_BYTES) throw new IngestError('too-large', 'That file is larger than the 64 MB guide limit.')
  const body=new Uint8Array(await file.arrayBuffer())
  if(!current())throw new GuideFileAdmissionRetired()
  return guideCall('import_guide_file', body, { headers: { 'x-guide-id': id, ...(savedOwnerAddedAt === undefined ? {} : { 'x-guide-owner-added-at': String(savedOwnerAddedAt) }) } })
}

/** What Rust holds for a guide (from this session or its cache); `null` when nothing is held or outside the shell. */
export async function loadGuide(id: string): Promise<GuideSummary | null> {
  if (!isTauri()) return null
  let raw: unknown
  try {
    raw = await invoke('load_guide', { id })
  } catch (e) {
    throw toIngestError(e)
  }
  return raw === null ? null : parseGuideSummary(raw)
}

/** Mirrors `GuideChannel` in src-tauri/src/xmltv.rs. */
export interface GuideChannel { id: string; name: string }

export async function guideChannels(id: string, publication?: string): Promise<GuideChannel[]> {
  if (!isTauri()) return []
  if (publication !== undefined && !validXtreamPublication(publication)) throw new Error('Invalid guide publication.')
  let raw: unknown
  try {
    raw = await invoke('guide_channels', publication === undefined ? { id } : { id, publication })
  } catch {
    throw new Error('Guide channels are unavailable.')
  }
  if (!Array.isArray(raw) || raw.length > 20_000) throw new Error('The native shell returned guide channels in an unexpected shape.')
  return raw.map((c: unknown) => {
    const v = c as Record<string, unknown> | null
    if (typeof v !== 'object' || v === null || !isText(v.id, 1024) || !isText(v.name, 1024)) throw new Error('The native shell returned a guide channel in an unexpected shape.')
    return { id: v.id, name: v.name }
  })
}

/** Mirrors `Listed` in src-tauri/src/guides.rs: one programme, with the guide channel id it belongs to. */
export interface GuideProgramme {
  channel: string
  start: number
  stop: number
  /** The guide gave no stop time; it is the next programme's start. */
  stopEstimated: boolean
  title: string
  subtitle: string | null
  desc: string | null
  category: string | null
  episode: string | null
  icon?: string | null
  artworkOrigin?: ProgrammeArtworkOrigin
  rating?: string | null
  ratingSystem?: string | null
  ratings?: ProgrammeRating[]
  isNew?: boolean
  isRepeat?: boolean
  credits?: string[] | null
}

/** The bridge consumes the native publication before exposing matches to the store. */
export interface GuideAnswer {
  guide: string
  /** False when the requested guide snapshot is unavailable. */
  loaded: boolean
  matches: { id: string; channel: string | null }[]
  programmes: GuideProgramme[]
}

export interface GuideQuery { guide: string; ids: string[] }

function parseProgrammeArtworkOrigin(raw: unknown, guide: string, channel: string, start: number, stop: number): ProgrammeArtworkOrigin | undefined {
  if (raw === undefined) return undefined
  const v=raw as Record<string,unknown>|null
  if (!v || typeof v!=='object' || Array.isArray(v) ||
    Object.keys(v).length!==7 || v.guide!==guide || v.channel!==channel || v.start!==start || v.stop!==stop ||
    v.role!=='programme-icon' || typeof v.publication!=='string' || !/^[0-9a-f]{32}$/.test(v.publication) ||
    typeof v.urlDigest!=='string' || !/^[0-9a-f]{64}$/.test(v.urlDigest)) {
    throw new Error('The native shell returned programme artwork origin in an unexpected shape.')
  }
  return {guide,channel,start,stop,role:'programme-icon',publication:v.publication,urlDigest:v.urlDigest}
}

// The Rust parser caps exact source pairs in order; old disk rows omit the field.
// A present empty list is authoritative, not a request to fall back to a scalar.
function parseProgrammeRatings(v: Record<string, unknown>): ProgrammeRating[] | undefined {
  if (v.ratings === undefined) return undefined
  const invalid = () => new Error('The native shell returned programme ratings in an unexpected shape.')
  const text = (x: unknown, max: number): x is string => typeof x === 'string' &&
    x.trim() === x && x.length > 0 && x.length <= max * 2 && [...x].length <= max && !/[\u0000-\u001f\u007f-\u009f\ufeff]/u.test(x)
  if (!Array.isArray(v.ratings) || v.ratings.length > 8) throw invalid()
  const results: ProgrammeRating[] = []
  for (const raw of v.ratings) {
    const r = raw as Record<string, unknown> | null
    if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).length !== 2 ||
        !text(r.value, 32) || !text(r.system, 64) ||
        results.some(prior => prior.value === r.value && prior.system === r.system)) throw invalid()
    results.push({value:r.value,system:r.system})
  }
  const first = results[0]
  if ((first?.value ?? null) !== (v.rating ?? null) || (first?.system ?? null) !== (v.ratingSystem ?? null)) throw invalid()
  return results
}

function parseGuideProgramme(raw: unknown, guide: string): GuideProgramme {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || !isText(v.channel, 1024) || !isTime(v.start) || !isTime(v.stop) || v.stop <= v.start ||
      typeof v.stopEstimated !== 'boolean' || !isText(v.title, 1000) || !isOptText(v.subtitle, 1000) || !isOptText(v.desc, 3000) ||
      !isOptText(v.category, 300) || !isOptText(v.episode, 200) || (v.icon !== undefined && !isOptText(v.icon, 2048)) ||
      (v.rating !== undefined && !isOptText(v.rating, 64)) ||
      (v.ratingSystem !== undefined && !isOptText(v.ratingSystem, v.ratings === undefined ? 64 : 128)) ||
      (v.isNew !== undefined && typeof v.isNew !== 'boolean') ||
      (v.isRepeat !== undefined && typeof v.isRepeat !== 'boolean') ||
      (v.credits !== undefined && v.credits !== null && (!Array.isArray(v.credits) || v.credits.length > 20 || !v.credits.every((c) => isText(c, 160))))) {
    throw new Error('The native shell returned a programme in an unexpected shape.')
  }
  const ratings = parseProgrammeRatings(v)
  const artworkOrigin=parseProgrammeArtworkOrigin(v.artworkOrigin,guide,v.channel,v.start,v.stop)
  if (artworkOrigin && !v.icon) throw new Error("The native shell returned programme artwork origin without an icon.")
  return {
    ...(artworkOrigin ? {artworkOrigin} : {}),
    channel: v.channel, start: v.start, stop: v.stop, stopEstimated: v.stopEstimated, title: v.title, subtitle: v.subtitle,
    desc: v.desc, category: v.category, episode: v.episode, icon: (v.icon as string | undefined) ?? null,
    rating: (v.rating as string | undefined) ?? null,
    // Old guide caches omitted the original authority; absence is not a licence or regional rating.
    ratingSystem: v.rating ? (v.ratingSystem as string | undefined) || 'unknown' : null,
    ...(ratings === undefined ? {} : {ratings}),
    isNew: v.isNew as boolean | undefined,
    isRepeat: v.isRepeat as boolean | undefined,
    credits: (v.credits as string[] | undefined) ?? null,
  }
}

type GuidePublications = ReadonlyMap<string, string | undefined>

export function parseGuideAnswers(raw: unknown, expected?: GuidePublications): GuideAnswer[] {
  if (!Array.isArray(raw) || raw.length > MAX_GUIDES) throw new Error('The native shell returned guide data in an unexpected shape.')
  return raw.map((a: unknown) => {
    const v = a as Record<string, unknown> | null
    if (typeof v !== 'object' || v === null || !isText(v.guide, 48) || typeof v.loaded !== 'boolean' || !Array.isArray(v.matches) || !Array.isArray(v.programmes)) {
      throw new Error('The native shell returned guide data in an unexpected shape.')
    }
    // Preserve the failed owner in the receipt so duplicates cannot authenticate each other.
    if (expected && (!v.loaded || !validXtreamPublication(v.publication) || expected.get(v.guide) !== v.publication)) {
      return { guide: v.guide, loaded: false, matches: [], programmes: [] }
    }
    const matches = v.matches.map((m: unknown) => {
      const x = m as Record<string, unknown> | null
      if (typeof x !== 'object' || x === null || !isText(x.id, 1024) || !isOptText(x.channel, 1024)) throw new Error('The native shell returned a guide match in an unexpected shape.')
      return { id: x.id, channel: x.channel }
    })
    const programmes = v.programmes.map(p => parseGuideProgramme(p, v.guide as string))
    // A valid guide receipt cannot authenticate artwork from another publication.
    if (expected && programmes.some(p => p.artworkOrigin && p.artworkOrigin.publication !== v.publication)) {
      return { guide: v.guide, loaded: false, matches: [], programmes: [] }
    }
    return { guide: v.guide, loaded: v.loaded, matches, programmes }
  })
}

/** Programmes overlapping `[from, to)` for the channel ids asked about, per guide. `null` outside the native shell. */
export async function guideProgrammes(
  queries: GuideQuery[], from: number, to: number, expected?: GuidePublications,
): Promise<GuideAnswer[] | null> {
  if (!isTauri()) return null
  let raw: unknown
  try {
    raw = await invoke('guide_programmes', { queries, from, to })
  } catch (e) {
    throw toIngestError(e)
  }
  return parseGuideAnswers(raw, expected)
}

/** Deletes what Rust holds for a guide (programmes and cache); any import still running is dropped. */
export async function removeGuide(id: string, publication?: string): Promise<void> {
  if (!isTauri()) return
  if (!validXtreamPublication(publication)) throw new IngestError('storage', 'The guide preview can no longer be identified.')
  try {
    await invoke('remove_guide', { id, publication })
  } catch (e) {
    throw toIngestError(e)
  }
}

export type SourceIndexEntryKind = 'playlist' | 'guide'

export interface SourceIndexEntry {
  id: string
  name: string
  url: string
  kind: SourceIndexEntryKind
  category: string
  country: string | null
  channels: number | null
}

export interface SourceIndexReport {
  sourceUrl: string
  resolvedUrl: string
  title: string
  fetchedAt: number
  entries: SourceIndexEntry[]
  skipped: number
}

export interface SavedSourceIndex extends SourceIndexReport {
  id: string
}

function parseSavedSourceIndex(raw: unknown): SavedSourceIndex {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : null
  if (!value || typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 128) {
    throw new IngestError('not-catalogue', 'A saved source index arrived in an unexpected shape.')
  }
  const report = value as unknown as SourceIndexReport
  if (typeof report.sourceUrl !== 'string' || report.sourceUrl.length === 0 || report.sourceUrl.length > 2048 ||
      typeof report.resolvedUrl !== 'string' || report.resolvedUrl.length === 0 || report.resolvedUrl.length > 2048 ||
      typeof report.title !== 'string' || report.title.length === 0 || report.title.length > 256 ||
      typeof report.fetchedAt !== 'number' || !Number.isSafeInteger(report.fetchedAt) || report.fetchedAt < 0 ||
      typeof report.skipped !== 'number' || !Number.isSafeInteger(report.skipped) || report.skipped < 0 ||
      !Array.isArray(report.entries) ||
      report.entries.length > 5000) {
    throw new IngestError('not-catalogue', 'A saved source index arrived in an unexpected shape.')
  }
  for (const entry of report.entries) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id.length === 0 || entry.id.length > 128 ||
        typeof entry.name !== 'string' || entry.name.length === 0 || entry.name.length > 256 ||
        typeof entry.url !== 'string' || entry.url.length === 0 || entry.url.length > 2048 ||
        (entry.kind !== 'playlist' && entry.kind !== 'guide') ||
        typeof entry.category !== 'string' || entry.category.length > 128 ||
        !(entry.country === null || (typeof entry.country === 'string' && entry.country.length <= 64)) ||
        !(entry.channels === null || (typeof entry.channels === 'number' && Number.isSafeInteger(entry.channels) && entry.channels >= 0))) {
      throw new IngestError('not-catalogue', 'A saved source index entry arrived in an unexpected shape.')
    }
  }
  return { id: value.id, ...report }
}

/**
 * Fetches and parses a user-supplied public source index (GitHub repo, Markdown table,
 * JSON manifest, or M3U/XMLTV URL list) through Rust's guarded fetcher.
 */
export async function fetchSourceIndex(url: string, operationId?: string): Promise<SourceIndexReport | null> {
  if (!isTauri()) return null
  let raw: unknown
  try {
    raw = await invoke('fetch_source_index', { url, ...(operationId ? { operationId } : {}) })
  } catch (e) {
    throw toIngestError(e, 'Kinora could not read this source index.')
  }
  const obj = raw as Record<string, unknown> | null
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.entries)) {
    throw new IngestError('not-catalogue', 'The source index format was not recognised.')
  }
  return {
    sourceUrl: String(obj.sourceUrl ?? url),
    resolvedUrl: String(obj.resolvedUrl ?? url),
    title: String(obj.title ?? 'Source Index'),
    fetchedAt: typeof obj.fetchedAt === 'number' ? obj.fetchedAt : Date.now(),
    skipped: typeof obj.skipped === 'number' ? obj.skipped : 0,
    entries: (obj.entries as Array<Record<string, unknown>>).map((e, i) => ({
      id: String(e.id ?? `idx-${i}`),
      name: String(e.name ?? 'Untitled'),
      url: String(e.url ?? ''),
      kind: e.kind === 'guide' ? 'guide' : 'playlist',
      category: String(e.category ?? 'General'),
      country: typeof e.country === 'string' ? e.country : null,
      channels: typeof e.channels === 'number' ? e.channels : null,
    })),
  }
}

const sourceIndexSaves = serial()

function assertUniqueSourceIndexes(indexes: SavedSourceIndex[]): void {
  // Remove targets an ID, Refresh matches the exact trimmed source URL.
  // Neither action may select two sources or redirect to the wrong row.
  if (new Set(indexes.map(index => index.id)).size !== indexes.length) {
    throw new IngestError('not-catalogue', 'Saved source indexes contain duplicate IDs. No changes were saved.')
  }
  if (new Set(indexes.map(index => index.sourceUrl.trim())).size !== indexes.length) {
    throw new IngestError('not-catalogue', 'Saved source indexes contain duplicate URLs. No changes were saved.')
  }
}

async function saveSourceIndexesNow(indexes: SavedSourceIndex[], isCurrent: () => boolean): Promise<boolean> {
  if (!isTauri() || !isCurrent()) return false
  assertUniqueSourceIndexes(indexes)
  try {
    await invoke('save_source_indexes', { indexes })
    return true
  } catch (e) {
    throw toIngestError(e)
  }
}

export async function loadSourceIndexes(isCurrent: () => boolean = () => true): Promise<SavedSourceIndex[] | null> {
  if (!isTauri()) return null
  return sourceIndexSaves(async () => {
    let raw: unknown
    try {
      raw = await invoke('load_source_indexes')
    } catch (e) {
      throw toIngestError(e)
    }
    if (!Array.isArray(raw) || raw.length > 32) {
      throw new IngestError('not-catalogue', 'Saved source indexes arrived in an unexpected shape.')
    }
    let indexes = raw.map(parseSavedSourceIndex)
    assertUniqueSourceIndexes(indexes)

    const legacyKey = 'kinora.source_indexes.v1'
    try {
      const cached = localStorage.getItem(legacyKey)
      if (cached) {
        // Reading indexes is allowed in restricted profiles; migrating legacy
        // bytes is a write and must use the same live owner admission as saves.
        if (!isCurrent()) return indexes
        const legacy = JSON.parse(cached) as unknown
        if (!Array.isArray(legacy)) throw new Error('Invalid saved index cache.')
        const known = new Set(indexes.map((item) => item.sourceUrl.trim()))
        const merged = [...indexes]
        for (const item of legacy) {
          const index = parseSavedSourceIndex(item)
          if (!known.has(index.sourceUrl.trim())) {
            known.add(index.sourceUrl.trim())
            merged.push(index)
          }
        }
        const saved = await saveSourceIndexesNow(merged, isCurrent)
        if (!saved || !isCurrent()) return indexes
        indexes = merged
        // A second window can replace the cache during the native write.
        // Retire only the exact bytes this migration observed.
        if (localStorage.getItem(legacyKey) === cached && isCurrent()) localStorage.removeItem(legacyKey)
      }
    } catch (e) {
      throw e instanceof IngestError ? e : toIngestError(e)
    }
    return indexes
  })
}

export async function saveSourceIndexes(indexes: SavedSourceIndex[], isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!isTauri()) return false
  // An owner lease may expire while this write waits behind another global
  // source-index operation. Recheck at the dispatch boundary, not only in the UI.
  return sourceIndexSaves(() => saveSourceIndexesNow(indexes, isCurrent))
}

export type ConnectionResultCategory =
  | 'success'
  | 'auth-required'
  | 'http-error'
  | 'dns-failure'
  | 'connection-refused'
  | 'timeout'
  | 'invalid-url'
  | 'security-blocked'
  | 'network-unavailable'
  | 'unknown'

export interface ConnectionTestResult {
  ok: boolean
  status: number | null
  host: string
  roundTripMs: number
  message: string
  category: ConnectionResultCategory
  detectedFormat?: string | null
}

export function parseConnectionTestResult(raw: unknown): ConnectionTestResult {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null) {
    throw new Error('The native shell returned a connection test result in an unexpected shape.')
  }
  const ok = typeof v.ok === 'boolean' ? v.ok : false
  const status = typeof v.status === 'number' && Number.isInteger(v.status) ? v.status : null
  const host = typeof v.host === 'string' ? v.host : 'unknown'
  const roundTripMs = typeof v.roundTripMs === 'number' && v.roundTripMs >= 0 ? Math.round(v.roundTripMs) : 0
  const message = typeof v.message === 'string' ? v.message : ''
  const validCategories: ConnectionResultCategory[] = [
    'success',
    'auth-required',
    'http-error',
    'dns-failure',
    'connection-refused',
    'timeout',
    'invalid-url',
    'security-blocked',
    'network-unavailable',
    'unknown',
  ]
  const category: ConnectionResultCategory = typeof v.category === 'string' && validCategories.includes(v.category as ConnectionResultCategory)
    ? (v.category as ConnectionResultCategory)
    : 'unknown'

  const detectedFormat = typeof v.detectedFormat === 'string' && v.detectedFormat.length <= 24 ? v.detectedFormat : null
  return detectedFormat !== null
    ? { ok, status, host, roundTripMs, message, category, detectedFormat }
    : { ok, status, host, roundTripMs, message, category }
}

/**
 * Safely tests connectivity to a remote source address in Rust using guarded network checks.
 * Returns null outside the native shell (mocking browser dev).
 */
export async function testSourceConnection(url: string): Promise<ConnectionTestResult | null> {
  if (!isTauri()) return null
  try {
    const raw: unknown = await invoke('test_source_connection', { url })
    return parseConnectionTestResult(raw)
  } catch (e) {
    const err = toIngestError(e)
    return {
      ok: false,
      status: null,
      host: 'unknown',
      roundTripMs: 0,
      message: err.message,
      category: err.code === 'blocked' ? 'security-blocked' : 'invalid-url',
    }
  }
}

/** Mirrors `StoredPin` in src-tauri/src/pin.rs (serde camelCase). */
export interface StoredPinV2 {
  algorithm: string
  salt: string
  hash: string
  iterations: number
  version: 2
}

/** Mirrors `VerifyPinResponse` in src-tauri/src/pin.rs. */
export interface VerifyPinResult {
  valid: boolean
  upgradedPin: StoredPinV2 | null
}

export function parseStoredPin(raw: unknown): StoredPinV2 {
  const v = raw as Record<string, unknown> | null
  if (
    typeof v !== 'object' || v === null ||
    v.algorithm !== 'pbkdf2-sha256' ||
    typeof v.salt !== 'string' || v.salt.length !== 32 || /[^0-9a-f]/i.test(v.salt) ||
    typeof v.hash !== 'string' || v.hash.length !== 64 || /[^0-9a-f]/i.test(v.hash) ||
    typeof v.iterations !== 'number' || !Number.isInteger(v.iterations) || v.iterations < 100_000 || v.iterations > 1_000_000 ||
    v.version !== 2
  ) {
    throw new Error('The native shell returned a stored PIN in an unexpected shape.')
  }
  return {
    algorithm: v.algorithm,
    salt: v.salt,
    hash: v.hash,
    iterations: v.iterations,
    version: 2,
  }
}

export function parseVerifyPinResult(raw: unknown): VerifyPinResult {
  const v = raw as Record<string, unknown> | null
  if (typeof v !== 'object' || v === null || typeof v.valid !== 'boolean') {
    throw new Error('The native shell returned a PIN verification result in an unexpected shape.')
  }
  const upgradedPin = v.upgradedPin === null ? null : parseStoredPin(v.upgradedPin)
  if (!v.valid && upgradedPin) throw new Error('The native shell returned an inconsistent PIN verification result.')
  return { valid: v.valid, upgradedPin }
}

/**
 * Hashes a 4-digit parental PIN using PBKDF2-HMAC-SHA256 (100,000 iterations) in Rust.
 * Returns null outside the native shell.
 */
export async function hashParentalPin(pin: string): Promise<StoredPinV2 | null> {
  if (!isTauri()) return null
  const raw = await invoke('hash_parental_pin', { pin })
  return parseStoredPin(raw)
}

/**
 * Verifies a 4-digit parental PIN in Rust with constant-time equality and automatic migration.
 * Returns null outside the native shell.
 */
export async function verifyParentalPin(pin: string, stored: unknown): Promise<VerifyPinResult | null> {
  if (!isTauri()) return null
  const raw = await invoke('verify_parental_pin', { pin, stored })
  return parseVerifyPinResult(raw)
}

/**
 * Queries an approved metadata provider (TMDB, TVmaze, or TVDB) via Rust IPC.
 * Strictly bounded by Policy::metadata(), with no URL leaking and direct connections only.
 * Returns null outside the native shell or when request fails.
 */
export async function fetchMetadata(url: string, authHeader?: string | null): Promise<string | null> {
  if (!isTauri()) {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (authHeader) headers['Authorization'] = authHeader
      const res = await fetch(url, { headers })
      if (!res.ok) return null
      return await res.text()
    } catch {
      return null
    }
  }
  try {
    return await invoke('fetch_metadata', { url, authHeader: authHeader ?? null })
  } catch {
    return null
  }
}

/** Native-generated, immutable person/title/role binding, never a renderer URL request. */
export type NativePersonPortraitOwner = {
  artworkKey:string;provider:'tmdb'|'tvmaze';titleKind:'movie'|'series';titleId:number;
  personId:number;role:'Cast'|'Director';portraitUrl:string
}
export function isNativePersonPortraitHandle(value:unknown):value is string {
  return typeof value==='string' && /^person-art-v1:[0-9a-f]{32}$/.test(value) && value.length===46
}
export async function setNativeMetadataPortraitConsent(tmdbEnabled:boolean,tvmazeEnabled:boolean):Promise<{tmdbEnabled:boolean;tvmazeEnabled:boolean}|null> {
  if(!isTauri())return null
  try{
    const raw=await invoke('set_metadata_portrait_consent',{tmdbEnabled,tvmazeEnabled}) as Record<string,unknown>
    if(!raw||typeof raw.tmdbEnabled!=='boolean'||typeof raw.tvmazeEnabled!=='boolean'||
       (!tmdbEnabled&&raw.tmdbEnabled)||raw.tvmazeEnabled!==tvmazeEnabled)return null
    return {tmdbEnabled:raw.tmdbEnabled,tvmazeEnabled:raw.tvmazeEnabled}
  }catch{return null}
}
export async function loadNativePersonPortrait(owner:NativePersonPortraitOwner):Promise<{dataUrl:string;sha256:string}|null>{
  if(!isTauri()||!isNativePersonPortraitHandle(owner.artworkKey))return null
  try{
    const raw=await invoke('metadata_person_portrait',{artworkKey:owner.artworkKey}) as Record<string,unknown>|null
    if(!raw||!isArtworkDigest(raw.sha256)||(['artworkKey','provider','titleKind','titleId','personId','role','portraitUrl'] as const).some(k=>raw[k]!==owner[k]))return null
    const art=parseArtwork(raw)
    if(!art||!['image/png','image/jpeg','image/webp'].includes(art.mimeType))return null
    const bytes=Uint8Array.from(art.bytes)
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.buffer))].map(b=>b.toString(16).padStart(2,'0')).join('')
    if(digest!==raw.sha256)return null
    return {dataUrl:bytesToDataUri(art.mimeType,bytes),sha256:digest}
  }catch{return null}
}

/**
 * Safely fetches subtitle data (JSON query or VTT/SRT text) from an approved subtitle provider.
 * Strictly bounded by Policy::subtitle(), with no URL leaking and direct connections only.
 * Returns null outside the native shell; request failures reject with the guarded native error.
 */
export async function fetchSubtitle(url: string, apiKey?: string | null): Promise<string | null> {
  if (!isTauri()) return null
  try {
    return await invoke('fetch_subtitle', { url, apiKey: apiKey ?? null })
  } catch (error) {
    if (error instanceof Error) throw error
    throw toIngestError(error, 'Could not fetch subtitles. Retry the search.')
  }
}

/**
 * Downloads an OpenSubtitles REST API v1 subtitle file via two-step guarded POST `/api/v1/download`
 * in Rust (`fetch::download_opensubtitles_file`). Returns null outside the native shell; request failures reject.
 */
export async function downloadOpensubtitlesFile(fileId: number, apiKey?: string | null): Promise<string | null> {
  if (!Number.isFinite(fileId) || fileId <= 0) return null
  if (!isTauri()) return null
  try {
    return await invoke('download_opensubtitles_file', {
      fileId: Math.floor(fileId),
      apiKey: apiKey?.trim() || null,
    })
  } catch (error) {
    if (error instanceof Error) throw error
    throw toIngestError(error, 'Could not download subtitles. Retry the download.')
  }
}

/**
 * Sends a bounded JSON POST request to an approved metadata provider (e.g. TVDB v4 login).
 */
export async function postMetadata(
  url: string,
  bodyJson: string,
  authHeader?: string | null,
  signal?:AbortSignal,
): Promise<string | null> {
  if(signal?.aborted)return null
  if (!isTauri()) {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      }
      if (authHeader) headers['Authorization'] = authHeader
      const res = await fetch(url, { method: 'POST', headers, body: bodyJson,...(signal?{signal}:{}) })
      if (!res.ok) return null
      return await res.text()
    } catch {
      return null
    }
  }
  try {
    const result=await invoke<string>('post_metadata',{url,bodyJson,authHeader:authHeader??null})
    return signal?.aborted?null:result
  } catch {
    return null
  }
}

export async function saveMetadataCredentialsVault(credentials: MetadataCredentials): Promise<boolean> {
  if (!isTauri()) return false
  try {
    await invoke('save_metadata_credentials', { credentials })
    const saved = await loadMetadataCredentialsVault()
    return saved !== null && sameMetadataCredentials(saved, credentials)
  } catch {
    return false
  }
}

export async function loadMetadataCredentialsVault(): Promise<MetadataCredentials | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke('load_metadata_credentials', {})
    if (!raw || typeof raw !== 'object') return null
    const r = raw as Record<string, unknown>
    const traktProfiles: Record<string, TraktVaultCredentials> = {}
    if (r.traktProfiles && typeof r.traktProfiles === 'object' && !Array.isArray(r.traktProfiles)) {
      for (const [profileId, value] of Object.entries(r.traktProfiles as Record<string, unknown>)) {
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) || !value || typeof value !== 'object' || Array.isArray(value)) continue
        const credentials = value as Record<string, unknown>
        if (typeof credentials.clientSecret !== 'string' || typeof credentials.accessToken !== 'string' ||
          typeof credentials.refreshToken !== 'string' || typeof credentials.expiresAt !== 'number' ||
          !Number.isSafeInteger(credentials.expiresAt) || credentials.expiresAt < 0) continue
        traktProfiles[profileId] = {
          clientSecret: credentials.clientSecret,
          accessToken: credentials.accessToken,
          refreshToken: credentials.refreshToken,
          expiresAt: credentials.expiresAt,
        }
      }
    }
    return {
      tmdbApiKey: typeof r.tmdbApiKey === 'string' ? r.tmdbApiKey : '',
      tvdbApiKey: typeof r.tvdbApiKey === 'string' ? r.tvdbApiKey : '',
      tvdbPin: typeof r.tvdbPin === 'string' ? r.tvdbPin : '',
      opensubtitlesApiKey: typeof r.opensubtitlesApiKey === 'string' ? r.opensubtitlesApiKey : '',
      traktProfiles,
    }
  } catch {
    return null
  }
}

export async function loadTraktCredentialsVault(profileId: string): Promise<TraktVaultCredentials | null> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) return null
  try {
    const raw = await invoke<unknown>('load_trakt_credentials', { profileId })
    if (raw === null) return null
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const value = raw as Record<string, unknown>
    if (typeof value.clientSecret !== 'string' || typeof value.accessToken !== 'string' ||
      typeof value.refreshToken !== 'string' || typeof value.expiresAt !== 'number' ||
      !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0) throw new Error('Saved Trakt credentials could not be read safely.')
    return { clientSecret: value.clientSecret, accessToken: value.accessToken, refreshToken: value.refreshToken, expiresAt: value.expiresAt }
  } catch {
    throw new Error('Saved Trakt credentials could not be read safely.')
  }
}

export async function saveTraktCredentialsVault(profileId: string, credentials: TraktVaultCredentials): Promise<boolean> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) ||
    credentials.clientSecret.length > 512 || credentials.accessToken.length > 4096 || credentials.refreshToken.length > 4096 ||
    !Number.isSafeInteger(credentials.expiresAt) || credentials.expiresAt < 0 ||
    [credentials.clientSecret, credentials.accessToken, credentials.refreshToken].some((value) => /[\u0000-\u001f\u007f]/.test(value))) return false
  try {
    await invoke('save_trakt_credentials', { profileId, credentials })
    const saved = await loadTraktCredentialsVault(profileId)
    return saved !== null && saved.clientSecret === credentials.clientSecret.trim() &&
      saved.accessToken === credentials.accessToken.trim() && saved.refreshToken === credentials.refreshToken.trim() &&
      saved.expiresAt === credentials.expiresAt
  } catch {
    return false
  }
}

export async function clearTraktCredentialsVault(profileId: string): Promise<boolean> {
  if (!isTauri() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) return false
  try {
    await invoke('clear_trakt_credentials', { profileId })
    return await loadTraktCredentialsVault(profileId) === null
  } catch {
    return false
  }
}

export async function clearMetadataCredentialsVault(): Promise<void> {
  if (!isTauri()) return
  try {
    await invoke('clear_metadata_credentials', {})
  } catch (e) {
    throw toIngestError(e, 'Could not clear saved metadata credentials.')
  }
}

export interface UpdateCheckResult {
  status: 'upToDate' | 'available' | 'unsupportedPlatform' | 'error'
  currentVersion: string
  latestVersion: string | null
  releaseDate: string | null
  releaseNotes: string | null
  downloadUrl: string | null
  hasSignature: boolean
  platformKey: string
  platformSupported: boolean
  error: string | null
  manifestUrl?: string | null
  assetSizeBytes?: number | null
  releaseUrl?: string | null
  cached?: boolean
  buildCommit?: string | null
  sameVersionRefresh?: boolean
  installKind?: string | null
  canSelfInstall?: boolean
  installHint?: string | null
  currentBuildCommit?: string | null
}

/**
 * Fetches a public RSS/Atom podcast feed or OPDS book catalogue document through
 * Rust's guarded HTTP client (anti-SSRF, no proxies, CSP-safe in Tauri production).
 * Returns null when running outside Tauri so browser dev and Vitest can fall back cleanly.
 */
export async function fetchFeedXml(url: string, accept?: string): Promise<string | null> {
  if (!inNativeShell()) return null
  const raw = await invoke('fetch_feed_xml', { url, accept: accept ?? null })
  return typeof raw === 'string' ? raw : null
}

/**
 * Checks for application updates from the official release manifest via Rust IPC.
 * Evaluates current platform, architecture, semver numbers, and ETag/TTL cache.
 */
export async function checkForUpdates(
  endpoint?: string | null,
  allowPrereleases = false,
  force = false,
): Promise<UpdateCheckResult | null> {
  if (!inNativeShell() || isStaging()) return null
  try {
    const payload: { endpoint?: string; allowPrereleases?: boolean; force?: boolean } = {}
    if (endpoint) payload.endpoint = endpoint
    if (allowPrereleases) payload.allowPrereleases = true
    if (force) payload.force = true
    const raw = await invoke('check_for_updates', payload)
    if (!raw || typeof raw !== 'object') return null
    const r = raw as Record<string, unknown>
    const status = r.status
    const current = typeof r.currentVersion === 'string' ? normalizeReleaseVersion(r.currentVersion) : null
    const latest = typeof r.latestVersion === 'string' ? normalizeReleaseVersion(r.latestVersion) : null
    if (typeof status !== 'string' || !['upToDate', 'available', 'unsupportedPlatform', 'error'].includes(status) ||
        !current || (r.latestVersion != null && !latest) ||
        (status === 'available' && !latest) ||
        typeof r.hasSignature !== 'boolean' || typeof r.platformSupported !== 'boolean' ||
        ['cached', 'sameVersionRefresh', 'canSelfInstall'].some(key => key in r && r[key] != null && typeof r[key] !== 'boolean') ||
        ['buildCommit', 'currentBuildCommit'].some(key => r[key] != null && (typeof r[key] !== 'string' || !/^[a-fA-F0-9]{8}$/.test(r[key] as string))) ||
        (r.sameVersionRefresh === true && !r.buildCommit)) return null
    const result: UpdateCheckResult = {
      status: status as UpdateCheckResult['status'],
      currentVersion: current,
      latestVersion: latest,
      releaseDate: typeof r.releaseDate === 'string' ? r.releaseDate : null,
      releaseNotes: typeof r.releaseNotes === 'string' ? r.releaseNotes : null,
      downloadUrl: typeof r.downloadUrl === 'string' ? r.downloadUrl : null,
      hasSignature: Boolean(r.hasSignature),
      platformKey: typeof r.platformKey === 'string' ? r.platformKey : 'unknown',
      platformSupported: Boolean(r.platformSupported),
      error: typeof r.error === 'string' ? r.error : null,
    }
    if ('manifestUrl' in r) {
      result.manifestUrl = typeof r.manifestUrl === 'string' ? r.manifestUrl : null
    }
    if ('assetSizeBytes' in r) {
      result.assetSizeBytes = typeof r.assetSizeBytes === 'number' ? r.assetSizeBytes : null
    }
    if ('releaseUrl' in r) {
      result.releaseUrl = typeof r.releaseUrl === 'string' ? r.releaseUrl : null
    }
    if ('cached' in r) {
      result.cached = Boolean(r.cached)
    }
    if ('buildCommit' in r) {
      result.buildCommit = typeof r.buildCommit === 'string' ? r.buildCommit : null
    }
    if ('sameVersionRefresh' in r) {
      result.sameVersionRefresh = Boolean(r.sameVersionRefresh)
    }
    if ('installKind' in r) {
      result.installKind = typeof r.installKind === 'string' ? r.installKind : null
    }
    if ('canSelfInstall' in r && typeof r.canSelfInstall === 'boolean') {
      result.canSelfInstall = r.canSelfInstall
    }
    if ('installHint' in r) {
      result.installHint = typeof r.installHint === 'string' ? r.installHint : null
    }
    if ('currentBuildCommit' in r) {
      result.currentBuildCommit = typeof r.currentBuildCommit === 'string' ? r.currentBuildCommit : null
    }
    return result
  } catch (e) {
    return {
      status: 'error',
      currentVersion: "unknown",
      latestVersion: null,
      releaseDate: null,
      releaseNotes: null,
      downloadUrl: null,
      hasSignature: false,
      platformKey: 'unknown',
      platformSupported: false,
      error: e instanceof Error ? e.message : 'Could not reach update service',
    }
  }
}

export interface UpdateInstallProgress {
  stage: 'downloading' | 'downloaded' | 'verifying' | 'verified' | 'installing' | 'restartRequired' | 'done'
  percent?: number
  downloadedBytes?: number
  totalBytes?: number
}

export interface UpdateInstallResult {
  success: boolean
  restartRequired?: boolean
  installedVersion?: string | null
  installedBuildCommit?: string | null
  error?: string
}

/**
 * Downloads, cryptographically verifies the Minisign signature against the bundled public key,
 * and installs a discovered update through Rust's `install_discovered_update` command.
 * Supports both Stable and Pre-release endpoints validated against official Kinora GitHub URLs.
 */
export async function installUpdate(
  onProgress?: (progress: UpdateInstallProgress) => void,
  manifestUrl?: string | null,
  expectedVersion?: string | null,
  expectedCommit?: string | null,
  allowPrereleases = false,
): Promise<UpdateInstallResult> {
  if (isStaging()) return { success: false, error: 'Staging updates are disabled until a signed staging manifest is available.' }
  if (!inNativeShell()) {
    return { success: false, error: 'Cannot install updates in web preview.' }
  }
  if (!expectedVersion || normalizeReleaseVersion(expectedVersion) !== expectedVersion || !expectedCommit || !/^[a-fA-F0-9]{8}$/.test(expectedCommit)) {
    return { success: false, error: 'No exact update version and build were selected.' }
  }
  let unlisten: (() => void) | null = null
  try {
    if (onProgress) {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        unlisten = await listen<{
          stage?: string
          percent?: number | null
          downloadedBytes?: number
          totalBytes?: number
        }>('kinora:update_progress', (event) => {
          const p = event.payload
          if (!p || typeof p.stage !== 'string') return
          const validStages: UpdateInstallProgress['stage'][] = [
            'downloading',
            'downloaded',
            'verifying',
            'verified',
            'installing',
            'restartRequired',
            'done',
          ]
          if (!validStages.includes(p.stage as UpdateInstallProgress['stage'])) return
          onProgress({
            stage: p.stage as UpdateInstallProgress['stage'],
            percent: typeof p.percent === 'number' ? p.percent : undefined,
            downloadedBytes: typeof p.downloadedBytes === 'number' ? p.downloadedBytes : undefined,
            totalBytes: typeof p.totalBytes === 'number' ? p.totalBytes : undefined,
          })
        })
      } catch {
        // Proceed even if event bridge is unavailable in mocked test shells
      }
    }

    const raw = await invoke('install_discovered_update', {
      manifestUrl: manifestUrl ?? null,
      expectedVersion: expectedVersion ?? null,
      expectedCommit,
      allowPrereleases,
    })
    if (!raw || typeof raw !== 'object') {
      return { success: false, error: 'Unexpected response from native updater.' }
    }
    const r = raw as Record<string, unknown>
    const installedVersion = typeof r.installedVersion === 'string' ? normalizeReleaseVersion(r.installedVersion) : null
    const installedBuildCommit = typeof r.installedBuildCommit === 'string' && /^[a-fA-F0-9]{8}$/.test(r.installedBuildCommit) ? r.installedBuildCommit : null
    if (typeof r.success !== 'boolean' || typeof r.restartRequired !== 'boolean' ||
        (r.success && (!r.restartRequired || !installedVersion || installedVersion !== expectedVersion ||
          installedBuildCommit !== expectedCommit))) {
      return { success: false, error: 'Native updater returned an unverified installation receipt.' }
    }
    const success = r.success
    return {
      success,
      restartRequired: Boolean(r.restartRequired),
      installedVersion,
      installedBuildCommit,
      error: typeof r.error === 'string' ? r.error : success ? undefined : 'Update installation failed.',
    }
  } catch (e) {
    if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
      return { success: false, error: (e as { message: string }).message }
    }
    return { success: false, error: e instanceof Error ? e.message : 'Update installation failed.' }
  } finally {
    if (unlisten) {
      try {
        unlisten()
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/** Cleanly restarts native Kinora after an installed update or to recover uncertain saved-source state. */
export async function restartApp(): Promise<void> {
  if (!inNativeShell()) return
  await invoke('restart_app')
}

export interface LocalLibrary {
  id: string
  name: string
  mediaType: 'movies' | 'tv' | 'music'
  folders: string[]
  lastScannedAt: number | null
  autoScan: boolean
  scanIntervalHours: number
}

export interface LocalSubtitleTrack {
  id: string
  label: string
  lang: string | null
  format: string
  filePath: string
  url?: string
}

export interface LocalMovie {
  id: string
  libraryId: string
  filePath: string
  title: string
  year: number | null
  edition: string | null
  resolution: string | null
  container: string
  fileSizeBytes: number
  durationSecs: number | null
  artPath: string | null
  backdropPath: string | null
  discoveredAt: number
  modifiedAt: number
  subtitles?: LocalSubtitleTrack[]
}

export interface LocalEpisode {
  id: string
  seriesId: string
  filePath: string
  seasonNumber: number
  episodeNumber: number
  title: string | null
  fileSizeBytes: number
  durationSecs: number | null
  artPath: string | null
  resolution: string | null
  container: string
  subtitles?: LocalSubtitleTrack[]
}

export interface LocalSeason {
  seasonNumber: number
  episodes: LocalEpisode[]
}

export interface LocalSeries {
  id: string
  libraryId: string
  folderPath: string
  title: string
  year: number | null
  artPath: string | null
  backdropPath: string | null
  seasons: LocalSeason[]
}

export interface LocalMusicTrack {
  id: string
  libraryId: string
  title: string
  artist: string | null
  album: string | null
  trackNumber: number | null
  discNumber?: number | null
  durationSecs: number
  format?: 'wav' | 'flac'
  embeddedCoverSha256?: string
  streamUrl: string
}

export interface LocalMediaCatalogue {
  movies: LocalMovie[]
  series: LocalSeries[]
  totalMediaBytes: number
  music?: LocalMusicTrack[]
}

export interface LocalScanResult {
  libraryId: string
  itemsIndexed: number
  itemsRemoved: number
  errors: string[]
  durationMs: number
}

export interface StorageVolumeInfo {
  id: string
  mountPoint: string
  label: string
  totalBytes: number
  availableBytes: number
  usedBytes: number
  percentUsed: number
}

export interface StorageVolumesSummary {
  volumes: StorageVolumeInfo[]
  totalDiskBytes: number
  availableDiskBytes: number
  usedDiskBytes: number
  percentUsed: number
  mediaIndexedBytes: number
  mediaItemCount: number
}

export async function getLocalLibraries(options?: { requireReceipt?: boolean; requireDurableReceipt?: boolean; requireNativeDurableReceipt?: boolean }): Promise<LocalLibrary[]> {
  try {
    if (options?.requireDurableReceipt && !isTauri()) throw new Error('Native folder storage is unavailable.')
    const native = isTauri()
    const strict = options?.requireReceipt || options?.requireDurableReceipt || options?.requireNativeDurableReceipt
    const raw = native
      ? await invoke<unknown>(options?.requireDurableReceipt || options?.requireNativeDurableReceipt ? 'get_backup_local_libraries' : 'get_local_libraries')
      : JSON.parse(localStorage.getItem('kinora.local_libraries.v1') ?? '[]')
    if (strict && (!Array.isArray(raw) || !raw.every(entry => (
      entry && typeof entry.id === 'string' && entry.id.trim() && typeof entry.name === 'string' && entry.name.trim() &&
      ['movies', 'tv', 'music'].includes(entry.mediaType) && Array.isArray(entry.folders) && entry.folders.length > 0 &&
      entry.folders.every((folder: unknown) => typeof folder === 'string' && folder.trim())
    )) || new Set(raw.map(entry => entry.id)).size !== raw.length)) throw new Error('Unconfirmed local folder list.')
    return (raw as LocalLibrary[] | null) ?? []
  } catch {
    if (options?.requireReceipt || options?.requireDurableReceipt || options?.requireNativeDurableReceipt) throw new Error('Could not read local media folders.')
    return []
  }
}

export async function saveLocalLibrary(library: LocalLibrary): Promise<LocalLibrary> {
  if (!isTauri()) {
    try {
      const saved = localStorage.getItem('kinora.local_libraries.v1')
      const libs: LocalLibrary[] = saved ? JSON.parse(saved) : []
      const idx = libs.findIndex((l) => l.id === library.id)
      if (idx >= 0) libs[idx] = library
      else libs.push(library)
      localStorage.setItem('kinora.local_libraries.v1', JSON.stringify(libs))
    } catch {
      throw new Error('Could not save local media folder.')
    }
    return library
  }
  return await invoke<LocalLibrary>('save_local_library', { library })
}

export async function deleteLocalLibrary(libraryId: string): Promise<boolean> {
  if (!isTauri()) {
    try {
      const saved = localStorage.getItem('kinora.local_libraries.v1')
      if (saved) {
        const libs: LocalLibrary[] = JSON.parse(saved)
        localStorage.setItem('kinora.local_libraries.v1', JSON.stringify(libs.filter((l) => l.id !== libraryId)))
      }
    } catch {
      return false
    }
    return true
  }
  return await invoke<boolean>('delete_local_library', { libraryId })
}

export async function scanLocalLibrary(libraryId: string): Promise<LocalScanResult> {
  if (!isTauri()) throw new Error('Local media scanning is only available in the native app.')
  return await invoke<LocalScanResult>('scan_local_library', { libraryId })
}

export async function checkLocalMediaChanges(): Promise<LocalScanResult[]> {
  if (!isTauri()) {
    return []
  }
  try {
    return await invoke<LocalScanResult[]>('check_local_media_changes')
  } catch {
    return []
  }
}

export const MAX_LOCAL_CATALOGUE_MUSIC_TRACKS = 25_000
const LOCAL_CATALOGUE_LIMIT_MESSAGE = 'Local music catalogue exceeds the 25,000-track aggregate limit. Remove an unneeded library or select smaller folders; no entries were silently truncated.'
const localMusicText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && Array.from(value).length <= max

export async function getLocalMediaCatalogue(options?: { requireReceipt?: boolean }): Promise<LocalMediaCatalogue> {
  if (!isTauri()) {
    if (options?.requireReceipt) throw new Error('Native local catalogue storage is unavailable.')
    return {
      movies: [],
      series: [],
      totalMediaBytes: 0,
    }
  }
  try {
    const raw = await invoke<any>('get_local_media_catalogue')
    if (options?.requireReceipt && (!Array.isArray(raw?.movies) ||
        (!Array.isArray(raw?.series) && !Array.isArray(raw?.shows)) ||
        (raw?.music !== undefined && !Array.isArray(raw.music)))) {
      throw new Error('Local catalogue could not be verified.')
    }
    const origin = kstreamOrigin()
    const mapLocalSubs = (mediaId: string, rawSubs: unknown): LocalSubtitleTrack[] =>
      Array.isArray(rawSubs)
        ? rawSubs.map((sub: Record<string, unknown>, idx: number) => ({
            id: typeof sub.id === 'string' ? sub.id : `${mediaId}-sub-${idx}`,
            label: typeof sub.label === 'string' ? sub.label : `Subtitle ${idx + 1}`,
            lang: typeof sub.lang === 'string' ? sub.lang : null,
            format: typeof sub.format === 'string' ? sub.format : 'vtt',
            filePath: typeof sub.filePath === 'string' ? sub.filePath : '',
            url: `${origin}/local/${mediaId}/sub-${idx}`,
          }))
        : []

    const movies = (Array.isArray(raw?.movies) ? raw.movies : []).map((m: LocalMovie) => ({
      ...m,
      artPath: m.artPath ? (m.artPath.startsWith('kstream://') || m.artPath.startsWith('http') || m.artPath.startsWith('data:') ? m.artPath : `${origin}/local/${m.id}/art`) : null,
      backdropPath: m.backdropPath ? (m.backdropPath.startsWith('kstream://') || m.backdropPath.startsWith('http') || m.backdropPath.startsWith('data:') ? m.backdropPath : `${origin}/local/${m.id}/backdrop`) : null,
      subtitles: mapLocalSubs(m.id, m.subtitles),
    }))
    const series = (Array.isArray(raw?.series) ? raw.series : Array.isArray(raw?.shows) ? raw.shows : []).map((s: LocalSeries) => ({
      ...s,
      artPath: s.artPath ? (s.artPath.startsWith('kstream://') || s.artPath.startsWith('http') || s.artPath.startsWith('data:') ? s.artPath : `${origin}/local/${s.id}/art`) : null,
      backdropPath: s.backdropPath ? (s.backdropPath.startsWith('kstream://') || s.backdropPath.startsWith('http') || s.backdropPath.startsWith('data:') ? s.backdropPath : `${origin}/local/${s.id}/backdrop`) : null,
      seasons: (s.seasons || []).map((sn: LocalSeason) => ({
        ...sn,
        episodes: (sn.episodes || []).map((e: LocalEpisode) => ({
          ...e,
          artPath: e.artPath ? (e.artPath.startsWith('kstream://') || e.artPath.startsWith('http') || e.artPath.startsWith('data:') ? e.artPath : `${origin}/local/${e.id}/art`) : null,
          subtitles: mapLocalSubs(e.id, e.subtitles),
        })),
      })),
    }))
    const musicRows: unknown[] = Array.isArray(raw?.music) ? raw.music : []
    if (musicRows.length > MAX_LOCAL_CATALOGUE_MUSIC_TRACKS) throw new IngestError('too-large', LOCAL_CATALOGUE_LIMIT_MESSAGE)
    const music = musicRows
      .flatMap((entry: unknown): LocalMusicTrack[] => {
        if (!entry || typeof entry !== 'object') return []
        const track = entry as Record<string, unknown>
        if (typeof track.id !== 'string' || !/^la_[A-Za-z0-9]{1,32}$/.test(track.id) ||
            !localMusicText(track.libraryId, 128) || !localMusicText(track.title, 200) || !isCount(track.durationSecs, 24 * 3600) ||
            (track.format !== undefined && track.format !== 'wav' && track.format !== 'flac')) return []
        return [{
          id: track.id, libraryId: track.libraryId, title: track.title,
          artist: localMusicText(track.artist, 200) ? track.artist : null,
          album: localMusicText(track.album, 200) ? track.album : null,
          trackNumber: isCount(track.trackNumber, 999) && track.trackNumber > 0 ? track.trackNumber : null,
          discNumber: isCount(track.discNumber, 999) && track.discNumber > 0 ? track.discNumber : null,
          durationSecs: track.durationSecs, format: track.format === 'flac' ? 'flac' : 'wav',
          ...(track.format === 'flac' && isNativeEmbeddedCoverOwnerId(track.id) && typeof track.embeddedCoverSha256 === 'string' && /^[a-f0-9]{64}$/.test(track.embeddedCoverSha256) ? {embeddedCoverSha256:track.embeddedCoverSha256} : {}), streamUrl: `${origin}/local/${track.id}/stream`,
        }]
      })
    // Receipt means all admitted native rows, not a silently reduced subset.
    if (options?.requireReceipt && (music.length !== musicRows.length || new Set(music.map(row => row.id)).size !== music.length)) {
      throw new Error('Local catalogue could not be verified.')
    }
    return {
      movies,
      series,
      music,
      totalMediaBytes: typeof raw?.totalMediaBytes === 'number' ? raw.totalMediaBytes : 0,
    }
  } catch (error) {
    if (options?.requireReceipt) {
      if (toIngestError(error).code === 'too-large') throw new IngestError('too-large', LOCAL_CATALOGUE_LIMIT_MESSAGE)
      throw new Error('Local catalogue could not be verified.')
    }
    return { movies: [], series: [], totalMediaBytes: 0 }
  }
}

function isStorageVolumesSummary(value: unknown): value is StorageVolumesSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const summary = value as Record<string, unknown>
  const bytes = (input: unknown): input is number => typeof input === 'number' && Number.isFinite(input) && input >= 0
  const percent = (input: unknown): input is number => bytes(input) && input <= 100
  return Array.isArray(summary.volumes) && summary.volumes.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    const volume = entry as Record<string, unknown>
    return typeof volume.id === 'string' && volume.id.length > 0 &&
      typeof volume.mountPoint === 'string' && typeof volume.label === 'string' &&
      bytes(volume.totalBytes) && bytes(volume.availableBytes) && bytes(volume.usedBytes) &&
      percent(volume.percentUsed)
  }) && bytes(summary.totalDiskBytes) && bytes(summary.availableDiskBytes) &&
    bytes(summary.usedDiskBytes) && percent(summary.percentUsed) &&
    bytes(summary.mediaIndexedBytes) && Number.isSafeInteger(summary.mediaItemCount) &&
    (summary.mediaItemCount as number) >= 0
}

export async function getStorageVolumesInfo(): Promise<StorageVolumesSummary | null> {
  if (!isTauri()) return null
  try {
    const receipt = await invoke<unknown>('get_storage_volumes_info')
    return isStorageVolumesSummary(receipt) ? receipt : null
  } catch {
    return null
  }
}

export type LocalMediaFolderPickerResult =
  | { status: 'selected'; path: string }
  | { status: 'cancelled' }
  | { status: 'unsupported' }

export async function selectLocalMediaFolder(folderPath?: string): Promise<LocalMediaFolderPickerResult> {
  if (!isTauri()) {
    return { status: 'unsupported' }
  }
  try {
    const selected = await invoke<string | null>('select_local_media_folder', { folderPath })
    return selected ? { status: 'selected', path: selected } : { status: 'cancelled' }
  } catch {
    throw new Error('Could not open the folder picker.')
  }
}

export async function openLocalMediaFolder(folderPath: string): Promise<boolean> {
  if (!isTauri()) return false
  try {
    await invoke('open_local_media_folder', { folderPath })
    return true
  } catch {
    return false
  }
}

export async function openLocalMediaStream(mediaId: string): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke<{ url: string; session: number; format?: string }>('open_local_media_stream', { mediaId })
    if (raw && typeof raw.url === 'string') {
      return {
        url: raw.url,
        session: raw.session || 0,
        format: raw.format === 'hls' ? 'hls' : 'direct',
      }
    }
    return null
  } catch {
    return null
  }
}

export interface RemotePlaybackState {
  title: string
  subtitle?: string | null
  isPlaying: boolean
  volume: number
  isMuted: boolean
  durationSec: number
  positionSec: number
  isLive?: boolean
  channelName?: string | null
  channelNumber?: number | null
}

export interface RemoteServerStatus {
  running: boolean
  port: number
  localIp: string
  pairingPin: string
  serverUrl: string
  tlsFingerprint: string
  connectedClients: number
  mode?: PlatformMode
  trustedDevicesCount?: number
}

export type PlatformMode = 'standalone' | 'server' | 'client'
export type DeviceType = 'phone' | 'tablet' | 'tv' | 'remoteWeb' | 'aiAgent' | 'desktopClient' | 'unknown'
export type DeviceCapability =
  | 'remoteControl'
  | 'playbackControl'
  | 'inputText'
  | 'mediaBrowse'
  | 'mediaCast'
  | 'aiAgent'
  | 'clientSync'

export interface TrustedDevice {
  id: string
  name: string
  deviceType: DeviceType
  capabilities: DeviceCapability[]
  pairedAt: number
  lastSeenAt: number
  ipAddress?: string | null
  userAgent?: string | null
  revoked: boolean
}

export interface ClientSyncHostProfile {
  id: string
  createdAt: number
}

export interface ClientSyncProfileAuthorityStatus {
  available: boolean
  configured: boolean
  generation: number | null
  profiles: ClientSyncHostProfile[]
  legacyLibraryAvailable: boolean
}

export interface ClientSyncDeviceProfileBinding {
  deviceId: string
  profileId: string
  profileCreatedAt: number
  epoch: number
}

export interface ClientSyncPrincipalReceipt {
  profileId: string
  profileCreatedAt: number
  epoch: number
  bindingGeneration: string
}

export interface AuditedAction {
  id: string
  timestamp: number
  deviceId: string
  deviceName: string
  capability: string
  action: string
  details: string
  status: string
}

export interface RemoteChannelSummary {
  id: string
  name: string
  number?: number | null
  group?: string | null
  logo?: string | null
  currentProgramme?: string | null
  streamUrl?: string | null
}

export interface DiscoveredServer {
  name: string
  ip: string
  port: number
  version: string
  mode: string
}

export interface PlatformModeInfo {
  mode: PlatformMode
  serverUrl?: string | null
  isServerActive: boolean
  trustedDevicesCount: number
  activeConnections: number
}

export interface RemoteCommandEvent {
  command: string
  payload?: Record<string, unknown> | null
  clientId?: string | null
  timestamp: number
}

export async function startRemoteServer(port?: number, pin?: string): Promise<RemoteServerStatus | null> {
  if (!isTauri()) return null
  try {
    return await invoke<RemoteServerStatus>('start_remote_server', { port, pin })
  } catch (err) {
    console.error('Failed to start remote server:', err)
    return null
  }
}

export async function stopRemoteServer(): Promise<boolean> {
  if (!isTauri()) return false
  try {
    await invoke('stop_remote_server')
    return true
  } catch {
    return false
  }
}

export async function getRemoteServerStatus(strict = false): Promise<RemoteServerStatus | null> {
  if (!isTauri()) {
    if (strict) throw new IngestError('blocked', 'This status is only available in the native app.')
    return null
  }
  try {
    return await invoke<RemoteServerStatus>('get_remote_server_status')
  } catch {
    if (strict) throw new Error('Could not read remote server status.')
    return null
  }
}

export async function updateRemotePlaybackState(state: RemotePlaybackState): Promise<boolean> {
  if (!isTauri()) return false
  try {
    await invoke('update_remote_playback_state', { state })
    return true
  } catch {
    return false
  }
}

export async function getTrustedDevices(strict = false): Promise<TrustedDevice[]> {
  if (!isTauri()) {
    if (strict) throw new IngestError('blocked', 'This status is only available in the native app.')
    return []
  }
  try {
    const result = await invoke<TrustedDevice[]>('get_trusted_devices')
    if (strict && (!Array.isArray(result) || result.some((row) =>
      !row || typeof row.id !== 'string' || typeof row.name !== 'string' ||
      typeof row.deviceType !== 'string' || typeof row.revoked !== 'boolean' ||
      !Array.isArray(row.capabilities) || row.capabilities.some((capability) => typeof capability !== 'string') ||
      (row.ipAddress != null && typeof row.ipAddress !== 'string')
    ))) throw new Error('Invalid trusted device receipt.')
    return result
  } catch {
    if (strict) throw new Error('Could not read trusted devices.')
    return []
  }
}

export async function getClientSyncProfileAuthority(): Promise<ClientSyncProfileAuthorityStatus | null> {
  if (!isTauri()) return null
  try {
    const result = await invoke<ClientSyncProfileAuthorityStatus>('get_client_sync_profile_authority')
    if (!result || typeof result.available !== 'boolean' || typeof result.configured !== 'boolean' || typeof result.legacyLibraryAvailable !== 'boolean' ||
        (result.generation !== null && (!Number.isSafeInteger(result.generation) || result.generation < 0)) ||
        !Array.isArray(result.profiles) || result.profiles.some(profile =>
          !profile || typeof profile.id !== 'string' || !Number.isSafeInteger(profile.createdAt) || profile.createdAt < 0)) {
      throw new Error('invalid receipt')
    }
    return result
  } catch {
    throw new Error('Could not read native profile protection status.')
  }
}

export async function bootstrapClientSyncProfileAuthority(
  profiles: ClientSyncHostProfile[], ownerPin: string, ownerPinConfirmation: string,
): Promise<ClientSyncProfileAuthorityStatus> {
  if (!isTauri()) throw new Error('Profile protection is available only in the native app.')
  try {
    return await invoke<ClientSyncProfileAuthorityStatus>('bootstrap_client_sync_profile_authority', {
      profiles, ownerPin, ownerPinConfirmation,
    })
  } catch {
    throw new Error('Could not set up native profile protection. Check the PIN and try again.')
  }
}

export async function refreshClientSyncOwnerProfiles(
  profiles: ClientSyncHostProfile[], expectedGeneration: number | null, ownerPin: string,
): Promise<ClientSyncProfileAuthorityStatus> {
  if (!isTauri()) throw new Error('Profile protection is available only in the native app.')
  try {
    return await invoke<ClientSyncProfileAuthorityStatus>('refresh_client_sync_owner_profiles', { profiles, expectedGeneration, ownerPin })
  } catch {
    throw new Error('Could not refresh native profile ownership. Confirm the owner PIN and try again.')
  }
}

export async function bindClientSyncDeviceProfile(
  profiles: ClientSyncHostProfile[], deviceId: string, profileId: string,
  expectedGeneration: number | null, expectedEpoch: number | null, ownerPin: string,
): Promise<ClientSyncPrincipalReceipt> {
  if (!isTauri()) throw new Error('Profile protection is available only in the native app.')
  try {
    return await invoke<ClientSyncPrincipalReceipt>('bind_client_sync_device_profile', {
      profiles, deviceId, profileId, expectedGeneration, expectedEpoch, ownerPin,
    })
  } catch {
    throw new Error('Could not bind this device. Confirm the owner PIN and current profile list.')
  }
}

export async function getClientSyncDeviceProfileBindings(): Promise<ClientSyncDeviceProfileBinding[]> {
  if (!isTauri()) return []
  try {
    const result = await invoke<ClientSyncDeviceProfileBinding[]>('get_client_sync_device_bindings')
    if (!Array.isArray(result) || result.some(binding => !binding || typeof binding.deviceId !== 'string' ||
        typeof binding.profileId !== 'string' || !Number.isSafeInteger(binding.profileCreatedAt) ||
        !Number.isSafeInteger(binding.epoch))) throw new Error('invalid receipt')
    return result
  } catch {
    throw new Error('Could not read device profile bindings.')
  }
}

/** Revokes one exact profile identity without deleting its retained server data. */
export async function retireClientSyncProfile(profileId: string, profileCreatedAt: number): Promise<boolean> {
  if (!isTauri()) return true
  try {
    return await invoke<boolean>('retire_client_sync_profile', { profileId, profileCreatedAt })
  } catch {
    return false
  }
}

export async function migrateClientSyncLegacyLibrary(
  ownerPin: string, profileId: string, profileCreatedAt: number, expectedGeneration: number | null,
): Promise<ClientSyncProfileAuthorityStatus> {
  if (!isTauri()) throw new Error('Profile protection is available only in the native app.')
  try {
    return await invoke<ClientSyncProfileAuthorityStatus>('migrate_client_sync_legacy_library', {
      ownerPin, profileId, profileCreatedAt, expectedGeneration,
    })
  } catch {
    throw new Error('Could not migrate the retained server sync data. Confirm the owner PIN and selected profile.')
  }
}

export async function revokeTrustedDevice(deviceId: string): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('revoke_trusted_device', { deviceId })
  } catch {
    return false
  }
}

export async function renameTrustedDevice(deviceId: string, newName: string): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('rename_trusted_device', { deviceId, newName })
  } catch {
    return false
  }
}

// The native IPC bridge is immutable. An explicitly opted-in Vite development
// smoke build may pause only the actual strict read receipt, never replace it.
// Production/staging builds and ordinary dev sessions expose no probe.
const devPlatformReceiptProbe = import.meta.env.DEV && import.meta.env.VITE_KINORA_NATIVE_SMOKE_PLATFORM_READ === '1' &&
  typeof window !== 'undefined' && isTauri() ? createDevNativePlatformReceiptProbe(true) : null
if (devPlatformReceiptProbe) Object.defineProperty(window, '__kinora_dev_platform_mode_receipt_probe', {
  value: devPlatformReceiptProbe.control,
})

export async function getPlatformMode(strict = false, readOwner?: 'settings'): Promise<PlatformModeInfo | null> {
  if (!isTauri()) {
    if (strict) throw new IngestError('blocked', 'Platform status is only available in the native app.')
    return {
      mode: 'standalone',
      serverUrl: null,
      isServerActive: false,
      trustedDevicesCount: 0,
      activeConnections: 0,
    }
  }
  try {
    const receipt = await invoke<PlatformModeInfo>('get_platform_mode')
    return strict && readOwner==='settings' && devPlatformReceiptProbe ? await devPlatformReceiptProbe.hold(receipt) : receipt
  } catch {
    if (strict) throw new Error('Could not read platform mode.')
    return null
  }
}

export async function setPlatformMode(mode: PlatformMode, serverUrl?: string | null): Promise<PlatformModeInfo | null> {
  if (!isTauri()) return null
  try {
    return await invoke<PlatformModeInfo>('set_platform_mode', { mode, serverUrl })
  } catch {
    return null
  }
}

export async function getAuditLog(strict = false): Promise<AuditedAction[]> {
  if (!isTauri()) {
    if (strict) throw new IngestError('blocked', 'This status is only available in the native app.')
    return []
  }
  try {
    const result = await invoke<AuditedAction[]>('get_audit_log')
    if (strict && (!Array.isArray(result) || result.some((row) =>
      !row || typeof row.id !== 'string' || !Number.isFinite(row.timestamp) ||
      typeof row.deviceName !== 'string' || typeof row.action !== 'string' ||
      typeof row.status !== 'string'
    ))) throw new Error('Invalid audit log receipt.')
    return result
  } catch {
    if (strict) throw new Error('Could not read audit log.')
    return []
  }
}

export async function updateRemoteChannels(channels: RemoteChannelSummary[]): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('update_remote_channels', { channels })
  } catch {
    return false
  }
}

export interface RemoteChannelOwner {
  id: string
  kind: 'playlist' | 'xtream'
  pending: boolean
}
export interface RemoteOwnedChannel {
  ownerId: string
  memberId: string
  role: 'channel'
  channel: RemoteChannelSummary
}
export interface RemoteOwnedChannelReceipt {
  published: number
  retainedPending: number
  omittedReady: number
  retiredLegacyUnowned: number
}

export async function updateRemoteOwnedChannels(owners: RemoteChannelOwner[], rows: RemoteOwnedChannel[], sources?: RemoteSourceSummary[]): Promise<RemoteOwnedChannelReceipt | null> {
  if (!isTauri()) return null
  try {
    const receipt=await invoke<RemoteOwnedChannelReceipt>('update_remote_owned_channels',{owners,rows,...(sources===undefined?{}:{sources})})
    if (!receipt||![receipt.published,receipt.retainedPending,receipt.omittedReady,receipt.retiredLegacyUnowned].every(value=>Number.isSafeInteger(value)&&value>=0)) return null
    if(receipt.published>300||receipt.retainedPending>receipt.published||receipt.omittedReady>rows.length||
      receipt.published!==receipt.retainedPending+rows.length-receipt.omittedReady)return null
    return receipt
  } catch { return null }
}

export interface RemoteSourceSummary {
  id: string
  label: string
  origin: string
  channelCount: number
  kind: string
}

export interface RemoteWatchProgressItem {
  itemRef: string
  title: string
  position: number
  duration: number
  updatedAt: number
}

export interface RemoteLibrarySummary {
  favourites: string[]
  watchlist: string[]
  watchProgress: RemoteWatchProgressItem[]
}

export interface RemoteEpgProgramme {
  channelId: string
  title: string
  subtitle?: string | null
  description?: string | null
  start: number
  stop: number
  category?: string | null
  episode?: string | null
}

export interface RemoteMediaItem {
  id: string
  kind: 'movie' | 'series' | 'local' | string
  title: string
  year?: number | null
  overview?: string | null
  genres: string[]
  rating?: number | null
  durationSecs?: number | null
  artworkKey?: string | null
  backdropKey?: string | null
  sourceId?: string | null
  streamUrl?: string | null
}

export async function updateRemoteSources(sources: RemoteSourceSummary[]): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('update_remote_sources', { sources })
  } catch {
    return false
  }
}

export async function updateRemoteLibrary(library: RemoteLibrarySummary): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('update_remote_library', { library })
  } catch {
    return false
  }
}

export async function updateRemoteEpg(programmes: RemoteEpgProgramme[]): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('update_remote_epg', { programmes })
  } catch {
    return false
  }
}

// Order binding changes even across renderer Store remounts. Never queue
// a change of owner behind a potentially slow catalogue replacement.
let remoteMediaBinding = Promise.resolve<number | null>(null)
export function bindRemoteMediaOwner(owner: string | null): Promise<number | null> {
  if (!isTauri()) return Promise.resolve(null)
  remoteMediaBinding = remoteMediaBinding.then(async () => {
    try {
      const generation = await invoke<number | null>('update_remote_media', { update: { action: 'bind', owner } })
      if (owner === null) return generation === 0 ? 0 : null
      return owner && generation !== null && Number.isSafeInteger(generation) && generation > 0 ? generation : null
    } catch {
      return null
    }
  })
  return remoteMediaBinding
}

export async function updateRemoteMedia(media: RemoteMediaItem[], generation: number | null): Promise<boolean> {
  if (!isTauri() || generation === null || !Number.isSafeInteger(generation) || generation <= 0) return false
  try {
    return await invoke<number | null>('update_remote_media', { update: { action: 'replace', generation, media } }) === generation
  } catch {
    return false
  }
}

export async function discoverKinoraServers(timeoutSecs?: number): Promise<DiscoveredServer[]> {
  if (!isTauri()) return []
  const failure = new Error('Kinora server discovery could not be confirmed.')
  try {
    const servers = await invoke<unknown>('discover_kinora_servers', { timeoutSecs })
    // Beacons are unauthenticated. Never interpret a path, userinfo or host
    // name as the literal IP field used to populate a pairing address.
    if (!Array.isArray(servers) || !servers.every((server): server is DiscoveredServer => {
      if (!server || !isText(server.ip, 45) || !/^[a-f\d.:]+$/i.test(server.ip)
        || !Number.isInteger(server.port) || server.port < 1 || server.port > 65535
        || !isText(server.name, 200) || !isText(server.version) || !isText(server.mode)) return false
      const host = server.ip.includes(':') ? `[${server.ip}]` : server.ip
      const parsed = new URL(`https://${host}`)
      return host.startsWith('[') || (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && parsed.hostname === host)
    })) throw failure
    return servers
  } catch {
    throw failure
  }
}

/** Checks whether local media folder paths exist on this machine (for backup migration pre-flight). */
export async function checkLocalPathsExist(paths: string[]): Promise<boolean[]> {
  if (paths.length === 0) return []
  if (!isTauri()) throw new Error('Local folder availability requires the native app.')
  try {
    const verified: boolean[] = []
    // Rust command returns at most 64 receipts per request; preserve input order.
    for (let offset = 0; offset < paths.length; offset += 64) {
      const chunk = paths.slice(offset, offset + 64)
      const result = await invoke<unknown>('check_local_paths_exist', { paths: chunk })
      if (!Array.isArray(result) || result.length !== chunk.length || !result.every(flag => typeof flag === 'boolean')) {
        throw new Error('Unconfirmed local folder availability.')
      }
      verified.push(...result)
    }
    return verified

  } catch {
    throw new Error('Local folder availability could not be verified.')
  }
}

export async function fetchTrakt(
  url: string,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  clientId: string,
  accessToken?: string | null,
  body?: string | null
): Promise<string> {
  if (!isTauri()) {
    throw new Error('Trakt requires the desktop application.')
  }
  return await invoke<string>('fetch_trakt', {
    url,
    method,
    clientId,
    accessToken: accessToken ?? null,
    body: body ?? null,
  })
}

/** Discovered DLNA / UPnP MediaRenderer device from SSDP scan. */
export interface DlnaDevice {
  /** Native scan receipt, distinct from the device id and cast session receipt. */
  admissionId: string
  id: string
  name: string
  model: string
  manufacturer: string
  location: string
  ip: string
  port: number
  avTransportUrl?: string | null
  renderingControlUrl?: string | null
}

/** Opens a proxied channel or media stream on a paired LAN Kinora Server through the native kstream bridge. */
export async function openClientServerStream(
  serverUrl: string,
  fingerprint: string,
  authToken: string,
  target: string | { channelId?: string; mediaId?: string }
): Promise<OpenedStream | null> {
  if (!isTauri()) return null
  const channelId = typeof target === 'string' ? target : target.channelId ?? null
  const mediaId = typeof target === 'string' ? null : target.mediaId ?? null
  const raw = await invoke<{ url: string; session: number; format: 'hls' | 'dash' | 'direct' }>(
    'open_client_server_stream',
    { serverUrl, fingerprint, authToken, channelId, mediaId }
  )
  if (!raw || typeof raw.url !== 'string' || typeof raw.session !== 'number') return null
  return {
    url: raw.url,
    session: raw.session,
    format: raw.format === 'direct' ? 'direct' : raw.format === 'dash' ? 'dash' : 'hls',
  }
}

/** Fetches a cached raster artwork asset from a paired LAN Kinora Server as a safe data URL. */
export async function fetchClientServerArtwork(
  serverUrl: string,
  fingerprint: string,
  authToken: string,
  artworkKey: string
): Promise<string | null> {
  if (!isTauri()) return null
  try {
    const raw = await invoke<{ mimeType: string; bytes: number[] } | null>(
      'fetch_client_server_artwork',
      { serverUrl, fingerprint, authToken, artworkKey }
    )
    const parsed = parseArtwork(raw)
    if (!parsed) return null
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < parsed.bytes.length; i += chunk) {
      binary += String.fromCharCode(...parsed.bytes.subarray(i,i+chunk))
    }
    return `data:${parsed.mimeType};base64,${btoa(binary)}`
  } catch {
    return null
  }
}

/** Closes a Client-to-Server LAN playback bridge session. */
export async function closeClientServerStream(session: number): Promise<void> {
  if (!isTauri()) return
  await invoke('close_client_server_stream', { session }).catch(() => {})
}

export interface ClientServerResponse {
  status: number
  ok: boolean
  body: string
}

/** Executes a CSP-safe LAN API request to a paired Kinora Server through Rust IPC. */
export async function clientServerRequest(
  serverUrl: string,
  fingerprint: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  authToken?: string | null,
  body?: string | null
): Promise<ClientServerResponse> {
  if (!isTauri()) {
    throw new Error('Native LAN request bridge requires the Tauri desktop shell.')
  }
  return invoke<ClientServerResponse>('client_server_request', {
    serverUrl,
    fingerprint,
    method,
    path,
    authToken: authToken ?? null,
    body: body ?? null,
  })
}

export interface MediaServerNativeResponse {
  status: number
  ok: boolean
  body: string
}

/**
 * Executes a guarded HTTP request to a user-configured Jellyfin, Emby, or Plex server
 * through Rust IPC so Tauri's strict CSP remains intact and redirects/cloud-metadata are blocked.
 */
export async function mediaServerRequest(
  url: string,
  method: 'GET' | 'POST' | 'DELETE',
  headers: Record<string, string>,
  body?: string | null,
): Promise<MediaServerNativeResponse> {
  if (!isTauri()) {
    throw new Error('Native media server transport requires the Tauri desktop shell.')
  }
  try {
    return await invoke<MediaServerNativeResponse>('media_server_request', {
      url,
      method,
      headers,
      body: body ?? null,
    })
  } catch (e) {
    throw toIngestError(e)
  }
}

/** Connects a CSP-safe background SSE stream from a paired Kinora Server via Rust IPC. */
export async function connectClientServerSse(
  serverUrl: string,
  fingerprint: string,
  authToken: string,
  streamId: string
): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await invoke<boolean>('client_server_sse_connect', { serverUrl, fingerprint, authToken, streamId })
  } catch {
    return false
  }
}

/** Disconnects the active Client-to-Server native SSE stream. */
export async function disconnectClientServerSse(): Promise<void> {
  if (!isTauri()) return
  await invoke('client_server_sse_disconnect').catch(() => {})
}

/** Discovers DLNA / UPnP MediaRenderer devices across the local subnet. */
export async function discoverDlnaRenderers(): Promise<DlnaDevice[]> {
  if (!isTauri()) return []
  const result=await invoke<unknown>('discover_dlna_renderers')
  if (!Array.isArray(result) || !result.every((entry): entry is DlnaDevice =>
    typeof entry==='object' && entry!==null && typeof entry.id==='string' &&
    typeof entry.admissionId==='string' && /^[0-9a-f]{32}$/.test(entry.admissionId) &&
    typeof entry.avTransportUrl==='string'
  )) throw new Error('Native receiver discovery did not return an exact admission receipt. Scan again.')
  return result
}

export interface GoogleCastDevice {
  id: string
  name: string
  model: string | null
  ip: string
}

export interface GoogleCastStatus {
  state: 'idle' | 'playing' | 'paused' | 'buffering'
  volume: number
  muted: boolean
  position: number
  duration: number
}

export type GoogleCastAction =
  | { kind: 'status' | 'stop' | 'play' | 'pause' }
  | { kind: 'seek' | 'volume'; value: number }
  | { kind: 'mute'; value: boolean }

export async function discoverGoogleCast(): Promise<GoogleCastDevice[]> {
  if (!isTauri()) return []
  const result = await invoke<unknown>('discover_google_cast')
  if (!Array.isArray(result) || result.length > 32) return []
  return result.filter((device): device is GoogleCastDevice =>
    !!device && isText(device.ip, 15) && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(device.ip) &&
    device.id === `cast-${device.ip}` && isText(device.name, 200) &&
    (device.model === null || typeof device.model === 'string' && device.model.length <= 200))
}

function parseGoogleCastStatus(raw: unknown): GoogleCastStatus {
  const status = raw as Partial<GoogleCastStatus> | null
  if (!status || !['idle', 'playing', 'paused', 'buffering'].includes(status.state ?? '') ||
    typeof status.volume !== 'number' || !Number.isInteger(status.volume) || status.volume < 0 || status.volume > 100 ||
    typeof status.muted !== 'boolean' ||
    typeof status.position !== 'number' || !Number.isFinite(status.position) || status.position < 0 ||
    typeof status.duration !== 'number' || !Number.isFinite(status.duration) || status.duration < 0) {
    throw new Error('Unexpected Google Cast playback status.')
  }
  return status as GoogleCastStatus
}

export async function startGoogleCast(request: {
  deviceId: string
  source: string
  live: boolean
  position?: number
}): Promise<GoogleCastStatus | null> {
  return isTauri() ? parseGoogleCastStatus(await invoke('start_google_cast', { request })) : null
}

export async function controlGoogleCast(action: GoogleCastAction): Promise<GoogleCastStatus | null> {
  if (!isTauri()) return null
  const result = await invoke<unknown>('control_google_cast', { action })
  return result === null ? null : parseGoogleCastStatus(result)
}

/** Starts a receiver-bound native HLS relay. A receipt confirms delivery only. */
export async function castDlnaMedia(
  deviceId: string,
  controlUrl: string,
  admissionId: string,
  source: string,
  title: string,
): Promise<string | null> {
  if (!isTauri() || !/^[0-9a-f]{32}$/.test(admissionId) || !/^(?:kstream:\/\/localhost|http:\/\/kstream\.localhost)\/[0-9a-f]{32}$/.test(source)) return null
  try {
    const receipt = await invoke<unknown>('cast_dlna_media', { deviceId, controlUrl, admissionId, source, title })
    return typeof receipt === 'string' && /^[0-9a-f]{32}$/.test(receipt) ? receipt : null
  } catch (error) {
    throw toIngestError(error, 'The receiver-safe playback relay could not start.')
  }
}

/** An exact previously admitted native receipt owns every DLNA command.
 * Status confirms only the local relay lifetime, never remote decoder state. */
export async function controlDlnaPlayback(
  deviceId: string,
  sessionId: string,
  action: 'play' | 'pause' | 'stop' | 'volume' | 'status',
  volume?: number,
): Promise<boolean> {
  if (!isTauri() || !/^[0-9a-f]{32}$/.test(sessionId)) return false
  if (action === 'volume' && (!Number.isInteger(volume) || volume === undefined || volume < 0 || volume > 100)) return false
  try {
    return (await invoke<unknown>('control_dlna_playback', { deviceId, sessionId, action, volume: volume ?? null })) === true
  } catch (error) {
    throw toIngestError(error, 'The receiver command could not be confirmed.')
  }
}

/** Checks whether the optional native Linux offline speech helper is available. */
export async function linuxSpeechAvailable(): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return Boolean(await invoke<boolean>('linux_speech_available'))
  } catch {
    return false
  }
}

/** Captures a bounded single utterance via the optional native Linux speech helper. */
export async function transcribeLinuxSpeech(sessionId: number): Promise<string> {
  if (!isTauri()) return ''
  const raw = await invoke<unknown>('transcribe_linux_speech', { sessionId })
  return typeof raw === 'string' ? raw : ''
}

/** Cancels an active native Linux speech capture session. */
export async function cancelLinuxSpeech(sessionId: number): Promise<void> {
  if (!isTauri()) return
  await invoke('cancel_linux_speech', { sessionId }).catch(() => {})
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { __kinora_native?: Record<string, unknown> }).__kinora_native = {
    fetchPlaylist,
    fetchGuide,
    saveSources,
  }
}

