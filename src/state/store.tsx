import { defaultSoundCategoryLevels, sanitizeSoundCategoryLevels, type SoundCategoryLevels } from '../lib/soundEffects'
import { reserveProfilePreferenceMutation } from './profilePreferenceAuthority'
import { KPlayMark } from '../components/KPlayMark'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createChannelTuningIndex } from '../lib/channelTuning'
import { flushSync } from 'react-dom'
import { hydrateMetadataCredentialsFromVault, loadMetadataConfig } from '../data/metadataProviders'
import { artworkEngine } from '../data/artworkEngine'
import { addDays, channels as demoChannels, nextProgramme as demoNext, programmeAt as demoAt, scheduleFor as demoSchedule, startOfDay } from '../data/channels'
import { parseProfileLibrary, readProfileLibrary, restoreLibraryRawReceipt, sameProfileLibraryReceipt, writeProfileLibrary, type ProfileLibraryRead } from './profileLibraryStorage'
import { demoSources } from '../data/sources'
import type { Channel, Collection, Library, Programme, Progress, Ref, Source, StreamVariant, XtreamTitle } from '../data/types'
import {
  IngestError, disconnectXtream, commitPreparedXtreamSource, fetchGuide, fetchPlaylist, getPlatformMode, guideProgrammes, inNativeShell, restartApp, isXtreamConnected, loadGuide, loadSources, loadXtreamCatalogue, loadXtreamSeries, readGuideFile, readPlaylistFile, refreshXtream,
  addOwnedStalkerSource, reconnectLegacyStalkerSource, refreshOwnedStalkerSource, getOwnedStalkerStatus, cancelSetupFetch, type OwnedStalkerSourceReceipt,
  removeSavedGuide, saveSources, acquireSavedSourceWriteLease, type SavedSourceWriteLease, loadXtreamVodDetails, loadXtreamEpg, updateRemoteOwnedChannels, updateRemoteLibrary, updateRemoteEpg, bindRemoteMediaOwner, updateRemoteMedia,
  dvrGetRecordings, dvrStartRecording, dvrStopRecording, recordingStopOwner, dvrScheduleRecording, dvrCancelRecording, recordingCancelOwner, dvrDeleteRecording, dvrProtectRecording,
  dvrGetRules, dvrSaveRule, dvrDeleteRule, dvrGetConfig, dvrSaveConfig, dvrGetStorageInfo, dvrEvaluateSeriesRules, dvrBindScheduledSources, beginSeriesEvaluation, retireSeriesEvaluation,
  type GuideSummary, type PlaylistReport, type SavedState, type SavedXtreamSource, type StorageNotice, type XtreamCatalogue, type XtreamEntry, type XtreamSeriesDetails,
  type XtreamCategory, type XtreamLiveStream, type XtreamUserInfo, type XtreamServerInfo, type XtreamCapabilities, type XtreamEpisode,
  type Recording, type SeriesRule, type DvrConfig, type StorageInfo,
} from '../lib/native'
import { browsableXtreamCatalogue } from '../lib/browsableXtreamCatalogue'
import { ownedXtreamStreamUrl, validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { mapPairedXtreamCatalogue,projectPairedXtreamMedia } from '../lib/pairedXtreamArtwork'
import { runOwnedSeriesEvaluation } from './seriesEvaluationOwner'
import { SeriesWorkQueue } from './seriesWorkQueue'
import { scheduledSourceBindings, seriesGuideCandidates } from './scheduledSources'
import { canProtectRecording, confirmedRecordingProtection, recordingFinishPending, recordingOwners } from '../lib/recordingPlayback'
import { captureActionEligible, recordingCaptureFeedback, recheckRecordingCapture, type RecordingCaptureAction } from '../lib/recordingCaptureFeedback'
import { createGuideRequestTracker, withoutGuideDays } from './guideRequests'
import { DEFAULT_TASK_FEEDBACK_DETAIL, TASK_FEEDBACK_LEVELS, type TaskFeedbackDetail } from '../lib/taskFeedback'
import { changedGuideMembers, createGuideScope, guideDisplayBindings, readGuideScopeReceipts, retainGuideFallback, withoutGuideMembers, type GuideWindowReadiness } from './guideScope'
import { createGuideReadQueue } from './guideReadQueue'
import { sameSourceDocument, sourceAddPreimage, sourceDocument } from './sourceAddReceipt'
import { createGuide, guideQueries, includePlaylistsInGuides, needsGuideRefresh, programmesFor, resolveMatches, restoreGuide, runGuideImport, toSavedGuide, type GuideImportOutcome, type GuideMatch, type GuideSource, type Mapping } from './guides'
import { ACCENTS, ACCENT_ROLES, SPATIAL_ENVIRONMENTS, THEME_BG, THEME_PRESETS, defaultAppearance, safeHex, type AccentName, type AppearanceConfig, type ThemeName } from '../lib/theme'
import { defaultSpatialMaterial, sanitizeMaterial, type MaterialConfig } from '../lib/material'
import { defaultGeometry, sanitizeGeometry, type GeometryConfig } from '../lib/geometry'
import { defaultTypography, sanitizeTypography, type TypographyConfig } from '../lib/typography'
import { defaultMotion, sanitizeMotion, type MotionConfig } from '../lib/motion'
import { activeChannels, PLAYLIST_RADIO_ID_PREFIX, playlistRadioEntries, xtreamBroadcastRole, type ImportedRadioEntry, cancelImport, capturePlaylistPlaybackLineage, createPlaylistImportOwners, createSource, fileLabel, playlistImportSuperseded, playlistImportIgnored, removeSource, restoreSource, runImport, selectPlaylistLineup, toSaved, toChannels, type PlaylistImportObserver, type PlaylistImportOutcome, type PlaylistSource } from './playlists'
import { combineChannels, projectGuideChannels } from './channel-matching'
import { projectChannelPreferences } from '../lib/channelPreferenceProjection'
import { registerRecordingLookup, registerResourceLookup } from '../data/refs'
import { usePersonalMediaLibrary, type AudioTrackState } from './mediaLibrary'
import { parseSubtitleAppearanceDocument, readSubtitleAppearance, subtitleAppearanceKey, subtitleAppearanceStorageEvent } from '../lib/subtitleAppearance'
import { calibrationStorageKey, parseCalibrationDocument, readCalibration, notifyCalibrationRestored } from '../lib/playerCalibration'
import { writePortableBackupSections } from '../lib/portableBackupTransaction'
import { useUserPreferencesStore } from './userPreferences'
import { getProfileRestoreGeneration, isProfileStoreMutationAllowed, useProfiles, type ProfileRestoreLease } from './profiles'
import { readStoredProfileRegistry } from './profileRegistry'
import { filterKidSafeChannels, filterKidSafeProgrammes, filterKidSafeXtreamTitles, isProgrammeKidSafe } from '../lib/kidsMode'
import { PlaybackProvider } from './playbackContext'
import { clientSyncManager, mergeRemoteLibraryIntoLocal, useClientSync, type RemoteMembershipBatchOutcome } from '../lib/clientSync'
import { migrateCurrentCatchupIdentity, type CatchupOwnerReceipt } from '../lib/xtreamCatchupIdentity'
import { ownedStalkerReport, publishOwnedStalkerVod, retireOwnedStalkerVod, currentOwnedStalkerPublication, retainOwnedStalkerSources } from '../lib/stalker'
import { emptyOnboardingRecord, loadOnboardingRecord, persistOnboardingRecord, onboardingStorageKey, ONBOARDING_LEGACY_KEY, shouldOfferOnboarding, updateOnboardingRecord, type OnboardingInterest, type OnboardingPath, type OnboardingRecord } from '../lib/onboarding'

export type { Collection, Library, Progress, Ref, XtreamTitle }

/** Reinsert removed members in original relative order, without reordering newer members. */
function restoreMembershipOrder(current: readonly Ref[], original: readonly Ref[], restoring: readonly Ref[]): Ref[] {
  const present = new Set(current), wanted = new Set(restoring)
  const before = new Map<Ref | null, Ref[]>()
  let anchor: Ref | null = null
  for (let i = original.length - 1; i >= 0; i--) {
    const ref = original[i]!
    if (present.has(ref)) anchor = ref
    else if (wanted.has(ref)) {
      const group = before.get(anchor) ?? []
      group.push(ref)
      before.set(anchor, group)
    }
  }
  const next: Ref[] = []
  for (const ref of current) {
    for (const item of (before.get(ref) ?? []).reverse()) next.push(item)
    next.push(ref)
  }
  for (const item of (before.get(null) ?? []).reverse()) next.push(item)
  return next
}

export interface StreamFailure {
  channelId: string
  at: number
  message: string
  canRetry: boolean
}

export interface XtreamSource extends SavedXtreamSource {
  connected: boolean
  /** True when the native connection check did not give a reliable answer. */
  connectionUnknown?: boolean
  /** Kept only in React memory so the form can reconnect during this app session. */
  server: string | null
  capabilities?: XtreamCapabilities | null
  userInfo?: XtreamUserInfo | null
  serverInfo?: XtreamServerInfo | null
}

export type XtreamRemovalResult = 'saved' | 'cleanup-pending' | 'session-only' | 'failed' | 'uncertain'
function savedXtreamRow({ id, name, addedAt, lastSuccess, movies, series, liveChannels, hasLive, hasVod, hasSeries, hasEpg, hasCatchup, status, expDate, enabled }: XtreamSource): SavedXtreamSource {
  return { id, name, addedAt, lastSuccess, movies, series, liveChannels: liveChannels ?? 0,
    hasLive: Boolean(hasLive), hasVod: Boolean(hasVod), hasSeries: Boolean(hasSeries),
    hasEpg: Boolean(hasEpg), hasCatchup: Boolean(hasCatchup), status: status ?? null,
    expDate: expDate ?? null, enabled: enabled !== false }
}
function sameSavedXtreamRow(a:SavedXtreamSource,b:SavedXtreamSource):boolean{
  return sameSourceDocument({sources:[],guides:[],mappings:[],xtreamSources:[a]},
    {sources:[],guides:[],mappings:[],xtreamSources:[b]})
}
export type XtreamRefreshReceipt = { sourceId: string; publication: string; revision: number }

export interface XtreamCatalogueState {
  movies: XtreamTitle[]
  series: XtreamTitle[]
  liveStreams: (XtreamLiveStream & { sourceId: string })[]
  liveCategories: (XtreamCategory & { sourceId: string })[]
  vodCategories: (XtreamCategory & { sourceId: string })[]
  seriesCategories: (XtreamCategory & { sourceId: string })[]
}

function xtreamStreamToChannel(stream: XtreamLiveStream, sourceId: string, _sourceName: string, categoryName?: string): Channel {
  const cat = categoryName || 'Uncategorised'
  return {
    id: `${sourceId}~${stream.id}`,
    name: stream.name,
    number: stream.num ?? 0,
    streamUrl: ownedXtreamStreamUrl(sourceId,'live',stream.id,stream.playbackPublication),
    xtreamPlaybackPublication:stream.playbackPublication,
    logoUrl: stream.streamIcon ?? null,
    mark: { text: stream.name.slice(0, 2).toUpperCase(), tone: '#3d4650' },
    // The Xtream live catalogue does not carry measured or explicitly declared resolution.
    hd: false,
    tvgId: stream.epgChannelId || stream.name,
    group: cat,
    categories: [cat],
    sourceId,
    tvArchive: stream.tvArchive,
    tvArchiveDuration: stream.tvArchiveDuration,
    xtreamStreamId: stream.id,
  }
}

export interface Prefs {
  theme: ThemeName
  accent: AccentName | 'custom'
  customAccent: string
  density: 'compact' | 'comfortable' | 'spacious'
  textSize: 'standard' | 'large'
  reduceMotion: boolean
  contextualGuidance?: boolean
  reduceTransparency: boolean
  movieLayout: 'poster' | 'landscape'
  hideWatched: boolean
  keepHistory: boolean
  autoplayNext: boolean
  resume: 'resume' | 'ask' | 'start'
  quality: 'auto' | '2160p' | '1080p' | '720p' | '480p'
  audioLanguage: string
  subtitles: boolean
  subtitleLanguage: string
  subtitleSize: 'small' | 'medium' | 'large'
  subtitleStyle: 'shadow' | 'outline' | 'boxed'
  timeFormat: '24h' | '12h'
  guideZoom: 1 | 2 | 3 | 4
  guideArt: boolean
  guideColumnWidth: 'narrow' | 'standard' | 'wide'
  guideShowMetadata: boolean
  guidePrimeTimeHour: number
  guideShowOverview: boolean
  guideStart: 'now' | 'day'
  broadcastHubSize: 'compact' | 'standard' | 'wide'
  broadcastHubPosition: 'start' | 'center' | 'end'
  broadcastHubShowExtras: boolean
  broadcastHubDensity: 'standard' | 'compact' | 'comfortable'
  broadcastHubDismissMs: 3500 | 8000 | 0
  /** Fictional sample content, only when the user asks for it and has no real source. */
  demoMode: boolean
  sidebarCollapsed: boolean
  homeHubCollapsed: boolean
  layoutMode: 'standard' | 'compact' | 'wide' | 'tv'
  desktopLayoutMode: 'standard' | 'compact' | 'wide'
  viewMode: 'desktop' | 'tv'
  showArtworkBackgrounds: boolean
  animatedTransitions: boolean
  showMediaRatings: boolean
  /** 'system' follows the OS colour scheme; the resolved theme is stored in `theme`. */
  themeMode: 'dark' | 'midnight' | 'dim' | 'slate' | 'oled' | 'light' | 'system'
  appearanceVersion: 3
  appearance: AppearanceConfig
  material: MaterialConfig
  geometry: GeometryConfig
  typography: TypographyConfig
  motion: MotionConfig
  /** Optional custom User-Agent override for stream playback. Empty string means default Kinora agent. */
  customUserAgent: string
  /** Optional custom HTTP Referrer override for stream playback. Empty string means none. */
  customReferrer: string
  /** Background scheduled refresh interval for remote playlists and guides (Finding 18). */
  refreshSchedule: '4h' | '8h' | '12h' | '24h' | 'manual'
  /** Whether upcoming programme reminders trigger notifications (Finding 19). */
  reminderAlerts: boolean
  /** Interface feedback tones on channel changes. Off silences the whole feedback path. */
  soundFeedback: boolean
  /** Feedback-only amplitude (0–100); not the media decoder volume. */
  interfaceSoundLevel: number
  interfaceSoundCategories: SoundCategoryLevels
  /** Whether scheduled DVR recording events trigger notifications. */
  recordingAlerts: boolean
  /** Whether background source refresh completions trigger notifications. */
  refreshAlerts: boolean
  /** How much of an actual background task receipt is visible to this profile. */
  taskFeedbackDetail: TaskFeedbackDetail
}

type SetupDraft = {
  playlistUrl: string
  playlistName: string
  sourceIndexUrl: string
  sourceIndexQuery: string
  guideUrl: string
}

const emptySetupDraft = (): SetupDraft => ({ playlistUrl: '', playlistName: '', sourceIndexUrl: '', sourceIndexQuery: '', guideUrl: '' })

export const SCHEDULE_MS: Record<'4h' | '8h' | '12h' | '24h' | 'manual', number | null> = {
  '4h': 4 * 3600 * 1000,
  '8h': 8 * 3600 * 1000,
  '12h': 12 * 3600 * 1000,
  '24h': 24 * 3600 * 1000,
  manual: null,
}

/** Source-checking settings removed in D3.1: nothing used them. Stripped from saved prefs so they stop being stored. */
type RemovedPrefs = {
  autoRefresh?: unknown; refreshInterval?: unknown; validateOnAdd?: unknown; dropAfterFailures?: unknown; parallelChecks?: unknown
  // Removed after the completion audit: nothing could honour them (WebKit decides decoding and audio output).
  hardwareDecoding?: unknown; skipIntros?: unknown; audioOutput?: unknown; dialogueBoost?: unknown; normaliseVolume?: unknown
}

const DAY = 86_400_000

export const defaultPrefs: Prefs = {
  theme: 'slate', accent: 'teal', customAccent: '#0b7d74', density: 'comfortable', textSize: 'standard', reduceMotion: false, contextualGuidance: true, reduceTransparency: false, movieLayout: 'poster', hideWatched: false, keepHistory: true,
  autoplayNext: true, resume: 'resume', quality: 'auto',
  audioLanguage: 'English',
  subtitles: false, subtitleLanguage: 'English', subtitleSize: 'medium', subtitleStyle: 'shadow',
  timeFormat: '24h', guideZoom: 3, guideArt: true, guideColumnWidth: 'standard', guideShowMetadata: true, guidePrimeTimeHour: 20, guideShowOverview: true, guideStart: 'now', demoMode: false, sidebarCollapsed: false, homeHubCollapsed: false,
  broadcastHubSize: 'standard', broadcastHubPosition: 'center', broadcastHubShowExtras: true, broadcastHubDensity: 'standard', broadcastHubDismissMs: 3500,
  layoutMode: 'standard', desktopLayoutMode: 'standard', viewMode: 'desktop', showArtworkBackgrounds: true, animatedTransitions: true, showMediaRatings: true, themeMode: 'slate',
  appearanceVersion: 3, appearance: { ...defaultAppearance, accentDistribution: 'balanced', accentIntensity: 0.62, secondaryAccentMode: 'custom', secondaryAccent: SPATIAL_ENVIRONMENTS[0].secondary, environmentTint: SPATIAL_ENVIRONMENTS[0].tint }, material: defaultSpatialMaterial,
  geometry: defaultGeometry, typography: defaultTypography, motion: defaultMotion,
  customUserAgent: '', customReferrer: '', refreshSchedule: '12h',
  reminderAlerts: true, recordingAlerts: true, refreshAlerts: false, soundFeedback: true, interfaceSoundLevel: 100, interfaceSoundCategories: defaultSoundCategoryLevels,
  taskFeedbackDetail: DEFAULT_TASK_FEEDBACK_DETAIL,
}

export const emptyLibrary: Library = {
  favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [],
}

/** Sample activity for sample mode only. It is kept apart from the real library and never mixed with it. */
export function demoLibrary(now: number): Library {
  const p = (pos: number, dur: number, daysAgo: number): Progress => ({ pos, dur, at: now - daysAgo * DAY })
  const ninthS1 = [1, 2, 3, 4, 5, 6].map((e) => `episode:ninth-ward/s1e${e}`)
  return {
    favourites: ['channel:northlight-one', 'channel:pitchside', 'channel:habitat', 'channel:encore', 'movie:harbour-lights', 'movie:velvet-hour', 'movie:cartographer', 'series:ninth-ward', 'series:kingsmoor'],
    watchlist: ['movie:low-orbit', 'series:fathom', 'movie:signal-fire', 'movie:undertow', 'series:static'],
    progress: {
      'movie:glasshouse': p(3900, 6240, 0.2),
      'episode:ninth-ward/s2e3': p(1250, 3120, 0.6),
      'episode:kingsmoor/s1e2': p(2500, 3360, 1.4),
      'movie:northern-trace': p(3120, 6840, 2.2),
      'movie:northbound': p(1400, 7020, 3),
      'episode:understudies/s1e4': p(400, 1680, 4),
    },
    watched: [...ninthS1, 'episode:ninth-ward/s2e1', 'episode:ninth-ward/s2e2', 'episode:kingsmoor/s1e1', 'movie:velvet-hour', 'movie:long-quiet', 'episode:understudies/s1e1', 'episode:understudies/s1e2', 'episode:understudies/s1e3'],
    history: [
      { ref: 'movie:glasshouse', at: now - 0.2 * DAY },
      { ref: 'channel:meridian-news', at: now - 0.4 * DAY },
      { ref: 'episode:ninth-ward/s2e3', at: now - 0.6 * DAY },
      { ref: 'episode:ninth-ward/s2e2', at: now - 0.7 * DAY },
      { ref: 'episode:kingsmoor/s1e2', at: now - 1.4 * DAY },
      { ref: 'movie:northern-trace', at: now - 2.2 * DAY },
      { ref: 'channel:pitchside', at: now - 2.5 * DAY },
      { ref: 'movie:northbound', at: now - 3 * DAY },
      { ref: 'episode:understudies/s1e4', at: now - 4 * DAY },
      { ref: 'movie:velvet-hour', at: now - 6 * DAY },
      { ref: 'movie:long-quiet', at: now - 9 * DAY },
    ],
    collections: [
      { id: 'c-rainy', name: 'Rainy Sunday', items: ['movie:velvet-hour', 'movie:northbound', 'series:kingsmoor', 'movie:cartographer'], createdAt: now - 20 * DAY },
      { id: 'c-night', name: 'Night shift', items: ['movie:harbour-lights', 'series:ninth-ward', 'series:static', 'movie:undertow'], createdAt: now - 12 * DAY },
      { id: 'c-family', name: 'Family film night', items: ['movie:paper-kingdoms', 'movie:midnight-arcade'], createdAt: now - 5 * DAY },
    ],
    reminders: [],
    recentSearches: ['harbour', 'football', 'kingsmoor'],
  }
}

const sampleSourcesKey = 'kinora.sources.v1'
function readSampleSources(): { raw: string | null | undefined; sources: Source[] } {
  try {
    const raw = localStorage.getItem(sampleSourcesKey)
    if (raw === null) return { raw, sources: [] }
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed?.sources) && parsed.sources.every((s: Source) => typeof s?.id === 'string')) {
      return { raw, sources: parsed.sources }
    }
  } catch { /* An unreadable snapshot cannot authorize a replacement. */ }
  return { raw: undefined, sources: [] }
}

function load<T>(key: string, fallback: () => T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback(), ...(JSON.parse(raw) as T) } : fallback()
  } catch {
    // Corrupt or unavailable storage: start from the fallback rather than crash the shell.
    return fallback()
  }
}

function usePersisted<T>(key: string, fallback: () => T, sanitize: (v: T) => T = (v) => v, exactReceipt?: {current:T|null}, ownerCurrent?: () => boolean) {
  const [value, setValue] = useState<T>(() => sanitize(load(key, fallback)))
  useEffect(() => {
    if (ownerCurrent && !ownerCurrent()) return
    if (exactReceipt?.current === value) { exactReceipt.current=null;return }
    if (exactReceipt) exactReceipt.current=null
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Storage full or blocked (private mode). State still works for this session.
    }
  }, [key, value, exactReceipt, ownerCurrent])
  return [value, setValue] as const
}

/** Change the effective layout and view together, preserving this profile's desktop choice. */
export function prefsForViewMode(prefs: Prefs, requestedMode?: Prefs['viewMode']): Prefs {
  const mode = requestedMode ?? (prefs.viewMode === 'tv' ? 'desktop' : 'tv')
  if (mode === 'tv') {
    return { ...prefs, viewMode: 'tv', layoutMode: 'tv', desktopLayoutMode: prefs.layoutMode === 'tv' ? prefs.desktopLayoutMode : prefs.layoutMode }
  }
  const layout = prefs.layoutMode === 'tv' ? prefs.desktopLayoutMode : prefs.layoutMode
  return { ...prefs, viewMode: 'desktop', layoutMode: layout }
}

/** Stored preferences come from localStorage, so out-of-range values (or ones from older builds) fall back to defaults. */
export function sanitizePrefs(stored: Prefs & RemovedPrefs): Prefs {
  const {
    autoRefresh: _a, refreshInterval: _r, validateOnAdd: _v, dropAfterFailures: _d, parallelChecks: _p,
    hardwareDecoding: _h, skipIntros: _s, audioOutput: _o, dialogueBoost: _b, normaliseVolume: _n, ...p
  } = stored
  const pick = <K extends keyof Prefs>(key: K, allowed: readonly Prefs[K][]) => (allowed.includes(p[key]) ? p[key] : defaultPrefs[key])
  const appearance = p.appearance && typeof p.appearance === 'object' ? p.appearance : defaultAppearance
  const savedLayout = pick('layoutMode', ['standard', 'compact', 'wide', 'tv'])
  const savedDesktopLayout = pick('desktopLayoutMode', ['standard', 'compact', 'wide'])
  const theme = pick('theme', Object.keys(THEME_BG) as ThemeName[])
  const themeModes = [...(Object.keys(THEME_BG) as ThemeName[]), 'system'] as const
  const themeMode = themeModes.includes(p.themeMode as ThemeName | 'system') ? p.themeMode : theme
  const storedRoleOverrides = appearance.roleOverrides && typeof appearance.roleOverrides === 'object' && !Array.isArray(appearance.roleOverrides)
    ? appearance.roleOverrides as Record<string, unknown>
    : {}
  const roleOverrides = Object.fromEntries(ACCENT_ROLES.flatMap((role) => {
    const value = storedRoleOverrides[role]
    return typeof value === 'number' && Number.isFinite(value) ? [[role, Math.max(0, Math.min(1, value))]] : []
  }))
  const secondaryAccent = typeof appearance.secondaryAccent === 'string' ? safeHex(appearance.secondaryAccent) : null
  const validSecondaryMode = ['automatic', 'inherited', 'custom'].includes(appearance.secondaryAccentMode)
  const legacyPreset = !validSecondaryMode && secondaryAccent
    ? THEME_PRESETS.find((preset) => preset.theme === theme && preset.theme === themeMode && preset.accent === p.accent && preset.secondaryAccentHex.toLowerCase() === secondaryAccent && preset.glowIntensity === appearance.accentIntensity && appearance.accentDistribution === 'balanced' && !appearance.environmentTint)
    : undefined
  const secondaryAccentMode = validSecondaryMode
    ? appearance.secondaryAccentMode
    : legacyPreset ? 'inherited' : secondaryAccent ? 'custom' : 'automatic'
  return {
    ...p,
    theme,
    accent: pick('accent', [...(Object.keys(ACCENTS) as AccentName[]), 'custom']),
    customAccent: safeHex(p.customAccent) ?? defaultPrefs.customAccent,
    density: pick('density', ['compact', 'comfortable', 'spacious']),
    contextualGuidance: p.contextualGuidance !== false,
    reduceTransparency: p.reduceTransparency === true,
    sidebarCollapsed: Boolean(p.sidebarCollapsed),
    homeHubCollapsed: Boolean(p.homeHubCollapsed),
    layoutMode: savedLayout,
    desktopLayoutMode: savedLayout === 'tv' ? savedDesktopLayout : savedLayout,
    viewMode: (p.viewMode === 'tv' || p.layoutMode === 'tv') ? 'tv' : pick('viewMode', ['desktop', 'tv']),
    showArtworkBackgrounds: p.showArtworkBackgrounds !== false,
    animatedTransitions: p.animatedTransitions !== false,
    showMediaRatings: p.showMediaRatings !== false,
    themeMode,
    appearanceVersion: 3,
    appearance: {
      accentDistribution: ['minimal', 'balanced', 'immersive', 'custom'].includes(appearance.accentDistribution) ? appearance.accentDistribution : defaultAppearance.accentDistribution,
      accentIntensity: typeof appearance.accentIntensity === 'number' && Number.isFinite(appearance.accentIntensity) ? Math.min(1, Math.max(0, appearance.accentIntensity)) : defaultAppearance.accentIntensity,
      secondaryAccentMode,
      secondaryAccent: secondaryAccentMode === 'custom' ? secondaryAccent : null,
      environmentTint: typeof appearance.environmentTint === 'string' ? safeHex(appearance.environmentTint) : null,
      roleOverrides,
    },
    material: sanitizeMaterial(p.material),
    geometry: sanitizeGeometry(p.geometry),
    typography: sanitizeTypography(p.typography),
    motion: sanitizeMotion(p.motion),
    refreshSchedule: pick('refreshSchedule', ['4h', '8h', '12h', '24h', 'manual']),
    reminderAlerts: p.reminderAlerts !== false,
    soundFeedback: p.soundFeedback !== false,
    interfaceSoundCategories: sanitizeSoundCategoryLevels(p.interfaceSoundCategories),
    interfaceSoundLevel: typeof p.interfaceSoundLevel === 'number' && Number.isFinite(p.interfaceSoundLevel)
      ? Math.max(0, Math.min(100, Math.round(p.interfaceSoundLevel))) : defaultPrefs.interfaceSoundLevel,
    recordingAlerts: p.recordingAlerts !== false,
    refreshAlerts: p.refreshAlerts === true,
    subtitles: p.subtitles === true,
    subtitleSize: pick('subtitleSize', ['small', 'medium', 'large']),
    subtitleStyle: pick('subtitleStyle', ['shadow', 'outline', 'boxed']),
    subtitleLanguage: typeof p.subtitleLanguage === 'string' && p.subtitleLanguage.trim()
      ? p.subtitleLanguage : defaultPrefs.subtitleLanguage,
    taskFeedbackDetail: pick('taskFeedbackDetail', TASK_FEEDBACK_LEVELS),
    timeFormat: pick('timeFormat', ['12h', '24h']),
    guideZoom: pick('guideZoom', [1, 2, 3, 4]),
    guideColumnWidth: pick('guideColumnWidth', ['narrow', 'standard', 'wide']),
    guideShowMetadata: p.guideShowMetadata !== false,
    guidePrimeTimeHour: typeof p.guidePrimeTimeHour === 'number' && Number.isFinite(p.guidePrimeTimeHour) ? Math.min(23, Math.max(0, Math.floor(p.guidePrimeTimeHour))) : defaultPrefs.guidePrimeTimeHour,
    guideShowOverview: p.guideShowOverview !== false,
    guideStart: pick('guideStart', ['now', 'day']),
    broadcastHubSize: pick('broadcastHubSize', ['compact', 'standard', 'wide']),
    broadcastHubPosition: pick('broadcastHubPosition', ['start', 'center', 'end']),
    broadcastHubShowExtras: p.broadcastHubShowExtras !== false,
    broadcastHubDensity: pick('broadcastHubDensity', ['standard', 'compact', 'comfortable']),
    broadcastHubDismissMs: pick('broadcastHubDismissMs', [3500, 8000, 0]),
  }
}

/** Removes one playlist source's channels from favourites, watchlist, history and collections; nothing else. */
export function dropSourceRefs(l: Library, sourceId: string, remap: ReadonlyMap<string, string> = new Map()): Library {
  const prefix = `channel:${sourceId}~`
  const rewrite = (r: Ref): Ref | null => {
    if (!r.startsWith('channel:')) return r
    const id = r.slice('channel:'.length)
    const replacement = remap.get(id)
    if (replacement) return `channel:${replacement}`
    return r.startsWith(prefix) ? null : r
  }
  const refs = (values: Ref[]) => [...new Set(values.map(rewrite).filter((r): r is Ref => r !== null))]
  const progress = Object.fromEntries(Object.entries(l.progress).flatMap(([ref, value]) => {
    const next = rewrite(ref)
    return next ? [[next, value]] : []
  }))
  const reminders = l.reminders.map((id) => {
    for (const [from, to] of remap) if (id.startsWith(`${from}@`)) return `${to}${id.slice(from.length)}`
    return id
  })
  return {
    ...l,
    favourites: refs(l.favourites),
    watchlist: refs(l.watchlist),
    progress,
    watched: refs(l.watched),
    history: l.history.flatMap((h) => { const ref = rewrite(h.ref); return ref ? [{ ...h, ref }] : [] }),
    collections: l.collections.map((c) => ({ ...c, items: refs(c.items) })),
    reminders: [...new Set(reminders)],
  }
}

/** How long to wait for the saved-sources file before starting without it (and without saving over it). */
const RESTORE_TIMEOUT_MS = 5000

type SourceRemovalResult = 'saved' | 'saved-cache-pending' | 'session' | 'failed' | 'uncertain'
type SourceRemovalTarget = { kind: 'playlist'; id: string; actorId: string } | { kind: 'guide'; id: string }
type SourceRemoval = SourceRemovalTarget & { started: boolean; resolve: (result: SourceRemovalResult) => void }

const toggleIn = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [item, ...list])

type Epg = {
  matches: Map<string, GuideMatch>
  days: Map<number, Map<string, Programme[]>>
  failed: Map<number, Set<string>>
  observed: Map<number, Set<string>>
  incomplete: Map<number, Set<string>>
}

function fingerprintJson(json: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b) >>> 0
  }
  return `${json.length}:${h1.toString(16)}:${h2.toString(16)}`
}

const newGuideOwner = () => ({ registration: Symbol(), op: 0, running: false })

function sameGuideMatch(previous: GuideMatch | undefined, next: GuideMatch): boolean {
  if (!previous || previous.state !== next.state) return false
  return next.state !== 'matched' || (
    previous.state === 'matched' && previous.guide === next.guide &&
    previous.channel === next.channel && previous.manual === next.manual
  )
}
const NO_DAYS = new Map<number, Map<string, Programme[]>>()
const NO_FAILURES = new Map<number, Set<string>>()
const NO_GUIDE_OBSERVATIONS = new Map<number, Set<string>>()

/** A failed read has no authority to replace persistent bytes. */
export function loadProfileLibrary(profileId = 'default'): ProfileLibraryRead {
  try { return readProfileLibrary(localStorage,profileId) }
  catch { return {status:'unavailable',profileId} }
}

export type PreferenceWriteResult = 'saved' | 'refused' | 'uncertain'

function loadProfilePrefs(profileId: string, initialDemo: boolean): Prefs {
  const key = profileId === 'default' ? 'kinora.prefs.v2' : `kinora.prefs.v2.${profileId}`
  try {
    const raw = localStorage.getItem(key)
    if (raw) return sanitizePrefs(JSON.parse(raw))
  } catch {}
  return { ...defaultPrefs, demoMode: initialDemo }
}

function useStoreValue(
  initialPlaylists: PlaylistSource[],
  initialGuides: GuideSource[],
  initialMappings: Mapping[],
  initialDemo: boolean,
  initialXtreamSources: XtreamSource[] = [],
  initialXtreamCatalogue: Partial<XtreamCatalogueState> = { movies: [], series: [] },
  initialStreamFailures?: Map<string, StreamFailure> | Record<string, StreamFailure>,
) {
  const { activeProfile, isKidsMode, profiles, remoteProjection, getProfileOwnershipSnapshot, isProfileOwnershipCurrent } = useProfiles()
  const liveProfileIds = useRef(new Set(profiles.map(({ id }) => id)))
  liveProfileIds.current = new Set(profiles.map(({ id }) => id))
  const profileId = activeProfile?.id ?? 'default'
  const renderedProfileOwnership=getProfileOwnershipSnapshot()
  const renderedProfileEpoch=renderedProfileOwnership?.epoch??null
  const renderedWriteOwner=useMemo(()=>({profileId,epoch:renderedProfileEpoch}),[profileId,renderedProfileEpoch])
  const currentWriteOwner=useRef(renderedWriteOwner)
  currentWriteOwner.current=renderedWriteOwner
  const writeOwnerMounted=useRef(true)
  useLayoutEffect(()=>{
    writeOwnerMounted.current=true
    return ()=>{writeOwnerMounted.current=false}
  },[])
  // Current durable registry plus this exact mounted render owner. Unlike a
  // restore lease admission this predicate is also usable by the existing
  // transaction's owner-bound personal-media and Setup callbacks.
  const canWriteProfileOwner=useCallback(()=>{
    if(!writeOwnerMounted.current||currentWriteOwner.current!==renderedWriteOwner||!isProfileOwnershipCurrent())return false
    try{
      const owner=getProfileOwnershipSnapshot()
      return owner===null?renderedWriteOwner.epoch===null:
        owner.profileId===renderedWriteOwner.profileId&&owner.epoch===renderedWriteOwner.epoch&&
        localStorage.getItem('kinora.active_profile.v1')===renderedWriteOwner.profileId
    }catch{return false}
  },[renderedWriteOwner,getProfileOwnershipSnapshot,isProfileOwnershipCurrent])
  const canPublishProfileRestore=useCallback((lease?:ProfileRestoreLease)=>
    isProfileStoreMutationAllowed(lease)&&canWriteProfileOwner(),[canWriteProfileOwner])
  const clientSync = useClientSync()

  // Track real-play stream failures in session state (in-memory only, no background probing).
  const [streamFailures, setStreamFailures] = useState<Map<string, StreamFailure>>(() => {
    if (!initialStreamFailures) return new Map()
    if (initialStreamFailures instanceof Map) return new Map(initialStreamFailures)
    return new Map(Object.entries(initialStreamFailures))
  })

  const recordStreamFailure = useCallback((channelId: string, error: { message: string; canRetry?: boolean }) => {
    setStreamFailures((prev) => {
      const existing = prev.get(channelId)
      if (existing && existing.message === error.message && existing.canRetry === (error.canRetry ?? true)) {
        return prev
      }
      const next = new Map(prev)
      next.set(channelId, {
        channelId,
        at: Date.now(),
        message: error.message,
        canRetry: error.canRetry ?? true,
      })
      return next
    })
  }, [])

  const clearStreamFailure = useCallback((channelId: string) => {
    setStreamFailures((prev) => {
      if (!prev.has(channelId)) return prev
      const next = new Map(prev)
      next.delete(channelId)
      return next
    })
  }, [])

  const getStreamFailure = useCallback((channelId: string): StreamFailure | undefined => {
    return streamFailures.get(channelId)
  }, [streamFailures])

  // Auto-reconnect to the paired Kinora Server on startup when running in Client mode.
  useEffect(() => {
    let active = true
    const current = clientSyncManager.getState()
    if (!current.serverUrl || !current.authToken || current.status !== 'disconnected') return
    void getPlatformMode().then((info) => {
      if (!active) return
      const savedMode = info?.mode ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.platform.mode.v1') : null)
      if (savedMode === 'client') {
        void clientSyncManager.connect()
      }
    })
    return () => {
      active = false
    }
  }, [])

  const [realLibState, setRealLibState] = useState(() => loadProfileLibrary(profileId))
  const realLibraryOwner = useRef({owner:renderedWriteOwner, receipt:realLibState})
  // A new profile epoch must read its own receipt before exposing any library.
  if (realLibraryOwner.current.owner !== renderedWriteOwner) {
    realLibraryOwner.current = {owner:renderedWriteOwner,receipt:loadProfileLibrary(profileId)}
  }
  const realReceipt = realLibraryOwner.current.receipt
  const realLib = realReceipt.status === 'ready' ? realReceipt.value : emptyLibrary
  const publishRealReceipt = useCallback((receipt:ProfileLibraryRead) => {
    if (realLibraryOwner.current.owner !== renderedWriteOwner) return
    const held = realLibraryOwner.current.receipt
    // Exact durable no-op receipts do not change the library owner or its
    // value. Preserve identity instead of scheduling another render and
    // republishing the same playback/history or remote state.
    if (sameProfileLibraryReceipt(held, receipt) ||
        (held.status === 'unavailable' && receipt.status === 'unavailable' && held.profileId === receipt.profileId)) return
    realLibraryOwner.current.receipt = receipt
    setRealLibState(receipt)
  },[renderedWriteOwner])
  const readCurrentRealLibrary = useCallback((lease?:ProfileRestoreLease): ProfileLibraryRead | null => {
    if (!canPublishProfileRestore(lease) || realLibraryOwner.current.owner !== renderedWriteOwner) return null
    const before = realLibraryOwner.current.receipt
    if (before.status !== 'ready') return null
    const current = loadProfileLibrary(profileId)
    if (!sameProfileLibraryReceipt(before,current)) {
      publishRealReceipt({status:'unavailable',profileId})
      return null
    }
    return before
  }, [canPublishProfileRestore,renderedWriteOwner,profileId,publishRealReceipt])
  const setRealLib = useCallback((updater: Library | ((prev: Library) => Library), lease?:ProfileRestoreLease, exact = false):boolean => {
    const before = readCurrentRealLibrary(lease)
    if (!before || before.status !== 'ready') return false
    const next = typeof updater === 'function' ? updater(before.value) : updater
    const result = writeProfileLibrary(localStorage,before,next,exact)
    publishRealReceipt(result.receipt)
    return result.saved
  },[readCurrentRealLibrary,publishRealReceipt])
  const retryLibraryAccess = useCallback(() => {
    if (!canPublishProfileRestore()) return
    const current = loadProfileLibrary(profileId)
    publishRealReceipt(current)
    if (current.status === 'ready' && current.raw === null) {
      const result = writeProfileLibrary(localStorage,current,current.value)
      publishRealReceipt(result.saved ? result.receipt : {status:'unavailable',profileId})
    }
  },[canPublishProfileRestore,profileId,publishRealReceipt])

  useEffect(() => {
    // Parent ProfileProvider persists its active ID in a passive effect.
    // Defer this initialization until both effects have run, never write
    // from the render or from a stale profile's effect.
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !canPublishProfileRestore() || realLibraryOwner.current.owner !== renderedWriteOwner) return
      const before = realLibraryOwner.current.receipt
      const current = loadProfileLibrary(profileId)
      if (!sameProfileLibraryReceipt(before,current)) {
        publishRealReceipt({status:'unavailable',profileId})
        return
      }
      if (current.status === 'ready' && current.raw === null) {
        const result = writeProfileLibrary(localStorage,current,current.value)
        publishRealReceipt(result.saved ? result.receipt : {status:'unavailable',profileId})
      } else {
        publishRealReceipt(current)
      }
    })
    return () => {cancelled=true}
  },[renderedWriteOwner,canPublishProfileRestore,publishRealReceipt,profileId])
  useEffect(() => {
    const key=profileId === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileId}`
    const changed=(event:StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== null && event.key !== key && !(profileId==='default' && event.key==='kinora.library.v1'))) return
      if (realLibraryOwner.current.owner !== renderedWriteOwner) return
      const held=realLibraryOwner.current.receipt
      if (!sameProfileLibraryReceipt(held,loadProfileLibrary(profileId))) publishRealReceipt({status:'unavailable',profileId})
    }
    window.addEventListener('storage',changed)
    return () => window.removeEventListener('storage',changed)
  },[profileId,renderedWriteOwner,publishRealReceipt])

  const sampleExactReceipt=useRef<Library|null>(null)
  const [demoLib, setDemoLib] = usePersisted<Library>('kinora.demoLibrary.v1', () => demoLibrary(Date.now()),v=>v,sampleExactReceipt,canWriteProfileOwner)
  const [prefsState, setPrefsState] = useState(() => ({ profileId, value: loadProfilePrefs(profileId, initialDemo) }))
  const prefs = prefsState.profileId === profileId ? prefsState.value : loadProfilePrefs(profileId, initialDemo)

  useEffect(() => {
    setPrefsState({ profileId, value: loadProfilePrefs(profileId, initialDemo) })
  }, [profileId, initialDemo])

  type PreferenceWriteIssue = { id: number; result: 'refused' | 'uncertain'; owner: typeof renderedWriteOwner }
  const preferenceIssueSequence = useRef(0)
  const preferenceIssueRef = useRef<PreferenceWriteIssue | null>(null)
  const [preferenceIssue, setPreferenceIssue] = useState<PreferenceWriteIssue | null>(null)
  const claimPreferenceWriteIssue = useCallback((id: number): 'refused' | 'uncertain' | null => {
    const issue = preferenceIssueRef.current
    if (issue?.id !== id || issue.owner !== renderedWriteOwner || !canPublishProfileRestore()) return null
    preferenceIssueRef.current = null
    setPreferenceIssue(current => current?.id === id ? null : current)
    return issue.result
  }, [renderedWriteOwner, canPublishProfileRestore])
  // Do not write from a React state updater: it can be deferred or repeated.
  // Admit the latest durable current-owner bytes, then use the same checked
  // write/readback and conditional rollback as portable preference restores.
  // Back-to-back changes therefore merge the preceding confirmed write.
  const writeCheckedProfilePrefs = useCallback((
    updater: Prefs | ((previous: Prefs) => Prefs), lease?: ProfileRestoreLease,
  ): PreferenceWriteResult => {
    const ownerCurrent = () => canPublishProfileRestore(lease)
    if (!ownerCurrent()) return 'refused'
    const key = profileId === 'default' ? 'kinora.prefs.v2' : `kinora.prefs.v2.${profileId}`
    try {
      const raw = localStorage.getItem(key)
      const stored = raw === null ? { ...defaultPrefs, demoMode: initialDemo } : JSON.parse(raw)
      if (!stored || typeof stored !== 'object' || Array.isArray(stored) || !ownerCurrent()) return 'refused'
      const previous = sanitizePrefs(stored)
      const next = sanitizePrefs(typeof updater === 'function' ? updater(previous) : updater)
      if (!ownerCurrent()) return 'refused'
      const result = writePortableBackupSections(localStorage, [[key, next]], {
        expected: new Map([[key, raw]]), ownerCurrent,
      })
      if (result === 'rollback-incomplete') return 'uncertain'
      if (result !== 'saved') return 'refused'
      if (!ownerCurrent()) return 'uncertain'
      setPrefsState({ profileId, value: next })
      return 'saved'
    } catch {
      return 'refused'
    }
  }, [profileId, initialDemo, canPublishProfileRestore])
  const setPrefs = useCallback((updater: Prefs | ((previous: Prefs) => Prefs)): boolean => {
    const result = writeCheckedProfilePrefs(updater)
    if (result !== 'saved' && canPublishProfileRestore()) {
      const issue: PreferenceWriteIssue = { id: ++preferenceIssueSequence.current, owner: renderedWriteOwner, result }
      preferenceIssueRef.current = issue
      setPreferenceIssue(issue)
    }
    return result === 'saved'
  }, [writeCheckedProfilePrefs, canPublishProfileRestore, renderedWriteOwner])
  const readSetupForOwner = useCallback(():OnboardingRecord => {
    if (typeof localStorage === 'undefined') return { ...emptyOnboardingRecord(), persistence: 'session_only' }
    // Reading a missing checkpoint initializes it. Never call that helper on
    // a render whose exact household/profile authority has been retired.
    if (!canWriteProfileOwner()) return { ...emptyOnboardingRecord(), status: 'recovery_required', recoveryIssue: 'storage_unavailable', persistence: 'failed' }
    return loadOnboardingRecord(localStorage, profileId)
  }, [profileId, canWriteProfileOwner])
  const [setupState, setSetupState] = useState(() => ({ profileId, value: readSetupForOwner() }))
  const setupRecordsRef = useRef(new Map<string, OnboardingRecord>())
  const setup = setupState.profileId === profileId ? setupState.value : setupRecordsRef.current.get(profileId) ?? readSetupForOwner()
  setupRecordsRef.current.set(profileId, setup)
  const activeSetupOperations = useRef(new Set<string>())
  const setupOperationProfiles = useRef(new Map<string, string>())
  const setupInterruptedOperations = setup.pendingOperations.filter((id) => !activeSetupOperations.current.has(id))
  const [setupDrafts, setSetupDrafts] = useState<Record<string, SetupDraft>>({})
  const setupDraft = setupDrafts[profileId] ?? emptySetupDraft()
  const updateSetupDraft = useCallback((changes: Partial<SetupDraft>) => {
    if (!canWriteProfileOwner()) return
    setSetupDrafts((current) => ({
      ...current,
      [profileId]: { ...(current[profileId] ?? emptySetupDraft()), ...changes },
    }))
  }, [profileId, canWriteProfileOwner])
  const clearSetupDraft = useCallback(() => {
    if (!canWriteProfileOwner()) return
    setSetupDrafts((current) => {
      if (!(profileId in current)) return current
      const next = { ...current }
      delete next[profileId]
      return next
    })
  }, [profileId, canWriteProfileOwner])
  useEffect(() => {
    const profileIds = new Set(profiles.map(({ id }) => id))
    setSetupDrafts((current) => {
      const entries = Object.entries(current).filter(([id]) => profileIds.has(id))
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries)
    })
    for (const id of setupRecordsRef.current.keys()) if (!profileIds.has(id)) setupRecordsRef.current.delete(id)
    for (const [id, owner] of setupOperationProfiles.current) {
      if (!profileIds.has(owner)) {
        setupOperationProfiles.current.delete(id)
        activeSetupOperations.current.delete(id)
      }
    }
  }, [profiles])
  const [continuedRecoveryProfile, setContinuedRecoveryProfile] = useState<string | null>(null)
  useEffect(() => {
    if (!canWriteProfileOwner()) return
    setSetupState({ profileId, value: readSetupForOwner() })
  }, [profileId, readSetupForOwner, canWriteProfileOwner])
  const preserveLegacyConfiguration = useCallback((configured: boolean) => {
    if (!canWriteProfileOwner()) return
    if (!configured || profileId !== 'default' || typeof localStorage === 'undefined') return
    let value: OnboardingRecord
    try {
      if (localStorage.getItem(ONBOARDING_LEGACY_KEY) !== null) return
      const previous = localStorage.getItem(onboardingStorageKey(profileId))
      if (!canWriteProfileOwner()) return
      if (previous === null) {
        // Even the first write may have been refused. Carry the detected
        // configuration into the retry instead of replaying an empty setup.
        value = loadOnboardingRecord(localStorage, profileId, Date.now(), true)
      } else {
        const current = loadOnboardingRecord(localStorage, profileId)
        if (current.status !== 'not_started' || current.legacyConfigured || current.path || current.startedAt !== null || current.interests.length > 0) return
        const migrated = updateOnboardingRecord(current, { legacyConfigured: true })
        if (!canWriteProfileOwner()) return
        value = persistOnboardingRecord(localStorage, profileId, current, migrated, canWriteProfileOwner)
      }
    } catch {
      // An unreadable checkpoint gives us no safe value to retry over.
      value = { ...emptyOnboardingRecord(), status: 'recovery_required', recoveryIssue: 'storage_unavailable', persistence: 'failed' }
    }
    if (!canWriteProfileOwner()) return
    setupRecordsRef.current.set(profileId, value)
    setSetupState({ profileId, value })
  }, [profileId, canWriteProfileOwner])
  // Leaving Setup can discard private form data. Confirm the exact checkpoint
  // before publishing success on the first attempt as well as on recovery.
  const commitSetupCheckpoint = useCallback((next: OnboardingRecord): boolean => {
    const current = setupRecordsRef.current.get(profileId)
    if (!current || current.recoveryIssue === 'storage_conflict' || !canWriteProfileOwner()) return false
    const value = persistOnboardingRecord(localStorage, profileId, current, next, canWriteProfileOwner)
    if (!canWriteProfileOwner() || setupRecordsRef.current.get(profileId) !== current) return false
    setupRecordsRef.current.set(profileId, value)
    setSetupState({ profileId, value })
    return value.persistence === 'durable'
  }, [profileId, canWriteProfileOwner])
  const updateSetup = useCallback((changes: Partial<OnboardingRecord>) => {
    if (!canWriteProfileOwner()) return false
    const current = setupRecordsRef.current.get(profileId) ?? setup
    if (current.status === 'recovery_required') return false
    const next = updateOnboardingRecord(current, changes)
    if (typeof localStorage === 'undefined') {
      const value = { ...next, persistence: 'session_only' as const }
      setupRecordsRef.current.set(profileId, value)
      setSetupState({ profileId, value })
      return true
    }
    return commitSetupCheckpoint({ ...next, persistence: 'durable' })
  }, [profileId, setup, setupState, canWriteProfileOwner, commitSetupCheckpoint])
  // A retried terminal checkpoint must retire the same private form data
  // as a successful first attempt. A pause or failed write stays resumable.
  const commitSetupRecovery = useCallback((next: OnboardingRecord) => {
    if (!commitSetupCheckpoint(next)) return
    if (next.status === 'completed' || next.status === 'deferred' || next.status === 'cancelled' || next.status === 'not_started') {
      clearSetupDraft()
    }
  }, [commitSetupCheckpoint, clearSetupDraft])
  const retrySetupPersistence = useCallback(() => {
    if (!canWriteProfileOwner()) return
    const current = setupState.profileId === profileId ? setupState.value : setup
    if (current.recoveryIssue !== 'persistence_failed' || setupRecordsRef.current.get(profileId) !== current) return
    const next = { ...current, status: current.recoveryResumeStatus ?? 'in_progress', recoveryIssue: null, recoveryResumeStatus: null, persistence: 'durable' as const }
    commitSetupRecovery(next)
  }, [profileId, setup, setupState, canWriteProfileOwner, commitSetupRecovery])
  const resetSetup = useCallback(() => {
    if (!canWriteProfileOwner()) return
    const next = emptyOnboardingRecord()
    if (typeof localStorage === 'undefined') {
      const value = { ...next, persistence: 'session_only' as const }
      setupRecordsRef.current.set(profileId, value)
      setSetupState({ profileId, value })
      clearSetupDraft()
      return
    }
    commitSetupRecovery(next)
  }, [profileId, canWriteProfileOwner, clearSetupDraft, commitSetupRecovery])
  // Start with zero hardcoded sample sources; demonstration sources appear only when demo mode is opted into.
  const [src, setSrc] = useState(readSampleSources)

  // Imported playlists: saved by Rust (sources.rs), never in localStorage. Restored once at start.
  const [playlists, publishPlaylists] = useState<PlaylistSource[]>(() => {
    if (initialPlaylists && initialPlaylists.length > 0) return initialPlaylists
    if (!inNativeShell()) {
      try {
        const raw = localStorage.getItem('kinora.browser_playlists.v1')
        if (raw) return JSON.parse(raw)
      } catch {}
    }
    return initialPlaylists
  })
  // Keep exact source ownership current before React schedules its next render.
  // All source mutations use this single setter, including async import receipts.
  const playlistAuthority = useRef(playlists)
  const setPlaylists = useCallback((update: PlaylistSource[] | ((current: PlaylistSource[]) => PlaylistSource[])) => {
    const next = typeof update === 'function' ? update(playlistAuthority.current) : update
    playlistAuthority.current = next
    publishPlaylists(next)
  }, [])
  useEffect(() => {
    if (!inNativeShell() && playlists.length > 0) preserveLegacyConfiguration(true)
  }, [playlists.length, preserveLegacyConfiguration])
  const lastOp = useRef(0)
  const playlistImportOwners = useRef(createPlaylistImportOwners())
  const sourceRestoreGate = useRef(false)
  const [sourceWriteEpoch,setSourceWriteEpoch]=useState(0)
  const stalkerRefreshOps=useRef(new Map<string,{op:number;operationId:string}>())
  const playlistRefreshOps=useRef(new Map<string,{op:number;operationId:string;requested:boolean}>())
  const sourceRestoreNativeLease = useRef<SavedSourceWriteLease | null>(null)
  const [sourceRestartRequired, setSourceRestartRequired] = useState<string | null>(null)
  const sourceWrites = useRef(new Set<Promise<void>>())
  const acknowledgedSources=useRef<SavedState|null>(null)
  const normalSourceSave = (saved: SavedState, checked = false, expected?:SavedState, guidePreview?:{id:string;publication:string}) => {
    const write = checked ? (guidePreview ? saveSources(saved, undefined, true, expected, guidePreview) : saveSources(saved, undefined, true, expected)) : saveSources(saved)
    sourceWrites.current.add(write)
    void write.then(() => {acknowledgedSources.current=sourceDocument(saved);sourceWrites.current.delete(write)}, () => sourceWrites.current.delete(write))
    return write
  }
  const forbidStaleSourceEdit=()=>{
    if(sourceRestoreGate.current)throw new Error('Source restoration is in progress. Reload sources before editing.')
  }
  const runOwnedPlaylistImport = useCallback(async (
    id: string,
    load: (isCurrent: () => boolean,operationId?:string) => Promise<PlaylistReport | null>,
    observe?: PlaylistImportObserver,
    options?:{current?:()=>boolean;nativeCancelable?:boolean},
  ): Promise<PlaylistImportOutcome> => {
    if(sourceRestoreGate.current||(options?.current&&!options.current()))return playlistImportIgnored
    const op = ++lastOp.current
    const owner = playlistImportOwners.current.claim(id, op, observe)
    if (!owner) return playlistImportIgnored
    const isCurrent = () => playlistImportOwners.current.isCurrent(id, owner)
    const operationId=options?.nativeCancelable&&inNativeShell()?`playlist-${typeof globalThis.crypto?.randomUUID==='function'?globalThis.crypto.randomUUID():Date.now().toString(36)+'-'+op.toString(36)+'-'+Math.random().toString(36).slice(2,10)}`:undefined
    try {
      if(!isCurrent())return playlistImportSuperseded
      if(options?.current&&!options.current())return playlistImportIgnored
      if(operationId)playlistRefreshOps.current.set(id,{op,operationId,requested:false})
      const result = await runImport(setPlaylists, id, op, () => load(isCurrent,operationId), Date.now, isCurrent)
      return isCurrent() ? result : playlistImportSuperseded
    } finally {
      if(playlistRefreshOps.current.get(id)?.op===op)playlistRefreshOps.current.delete(id)
      playlistImportOwners.current.finish(id, owner)
    }
  }, [])
  // Defer metadata enrichment until after initial paint so first load stays snappy.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void hydrateMetadataCredentialsFromVault().then(() => {
        const cfg = loadMetadataConfig()
        if (cfg.tmdbEnabled || cfg.tvmazeEnabled) {
          void artworkEngine.runEnrichment()
        }
      })
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [])
  const [restored, setRestored] = useState(() => !inNativeShell())
  const [storageNotice, setStorageNotice] = useState<StorageNotice | 'save-failed' | null>(null)
  const [guideCleanupPending, setGuideCleanupPending] = useState(false)
  const canSave = useRef(false)
  const lastSaved = useRef('')
  const [sourceRemoval, setSourceRemoval] = useState<SourceRemoval | null>(null)
  const pendingSourceRemoval = useRef<SourceRemoval | null>(null)
  type CheckedSourceAdd = { status:'saved'; id:string } | { status:'failed'; reason?:'guide-preview-stale' } | { status:'uncertain' }
  type SourceAddIntent = (
    { kind:'playlist'; source:PlaylistSource } | { kind:'guide'; source:GuideSource }
  ) & { started:boolean; isCurrent:()=>boolean; ownerCurrent:()=>boolean; resolve:(result:CheckedSourceAdd)=>void }
  const [setupPlaylistSave, setSetupPlaylistSave] = useState<SourceAddIntent | null>(null)
  const pendingSetupPlaylistSave = useRef<SourceAddIntent | null>(null)
  const queueSourceAdd = useCallback((source: { kind:'playlist'; source:PlaylistSource } | { kind:'guide'; source:GuideSource }, isCurrent:()=>boolean):Promise<CheckedSourceAdd> => {
    if (sourceRestoreGate.current || !inNativeShell() || !restored || !canSave.current ||
        pendingSourceRemoval.current || pendingSetupPlaylistSave.current || !canWriteProfileOwner() || !isCurrent()) return Promise.resolve({status:'failed'})
    return new Promise(resolve => {
      const intent:SourceAddIntent = { ...source, started:false, ownerCurrent:canWriteProfileOwner, isCurrent:()=>canWriteProfileOwner()&&isCurrent(), resolve }
      pendingSetupPlaylistSave.current = intent
      setSetupPlaylistSave(intent)
    })
  }, [restored,canWriteProfileOwner])
  const addCheckedPlaylist = useCallback((input: Parameters<typeof createSource>[1], report: PlaylistReport, isCurrent:()=>boolean) => {
    const now = Date.now()
    const id = `pl-${now.toString(36)}-${(++lastOp.current).toString(36)}-${Math.random().toString(36).slice(2,8)}`
    return queueSourceAdd({kind:'playlist',source:createSource(id,input,report,now)},isCurrent)
  }, [queueSourceAdd])
  const addCheckedGuide=useCallback((id:string,input:Parameters<typeof createGuide>[1],summary:GuideSummary,isCurrent:()=>boolean):Promise<CheckedSourceAdd> =>
    validXtreamPublication(summary.publication)
      ? queueSourceAdd({kind:'guide',source:createGuide(id,input,summary,Date.now())},isCurrent)
      : Promise.resolve({status:'failed',reason:'guide-preview-stale'}),[queueSourceAdd])
  const applyPlaylistRemoval = useRef<(id: string, actor: string | null) => void>(() => {})
  const queueSourceRemoval = useCallback((target: SourceRemovalTarget): Promise<SourceRemovalResult> => {
    if (sourceRestoreGate.current || !restored || !canSave.current || pendingSourceRemoval.current || pendingSetupPlaylistSave.current) return Promise.resolve('failed')
    return new Promise((resolve) => {
      const intent: SourceRemoval = { ...target, started: false, resolve }
      pendingSourceRemoval.current = intent
      setSourceRemoval(intent)
    })
  }, [restored])
  // XMLTV guides (definitions and hand-picked matches); their programmes are held by Rust.
  const [guides, setGuides] = useState<GuideSource[]>(initialGuides)
  const guideImportOwners = useRef(new Map(initialGuides.map(g => [g.id, newGuideOwner()])))
  const runOwnedGuideImport = useCallback(async (
    id: string,
    load: (current:()=>boolean) => Promise<GuideSummary | null>,
    onlyUntouched = false,
    appliedFileLabel?: string,
    admission?:{current:()=>boolean;onAdmitted:()=>void;priorStatus?:GuideSource['status']},
  ): Promise<GuideImportOutcome> => {
    if(sourceRestoreGate.current||(admission&&!admission.current()))return {kind:'ignored'}
    const previous = guideImportOwners.current.get(id)
    if (!previous || previous.running || (onlyUntouched && previous.op !== 0)) return { kind: 'ignored' }
    const owner = { registration: previous.registration, op: ++lastOp.current, running: true }
    let settled = previous
    guideImportOwners.current.set(id, owner)
    const isCurrent = () => guideImportOwners.current.get(id) === owner
    try {
      admission?.onAdmitted()
      if(!isCurrent())return {kind:'superseded'}
      if(admission&&!admission.current())return {kind:'ignored'}
      const current=()=>!sourceRestoreGate.current&&isCurrent()&&(!admission||admission.current())&&!sourceRestoreGate.current&&isCurrent()
      const result = await runGuideImport(setGuides,id,owner.op,()=>load(current),Date.now,isCurrent,appliedFileLabel,admission?.priorStatus)
      if (result.kind !== 'ignored') settled = { ...owner, running: false }
      return result
    } finally {
      if (isCurrent()) guideImportOwners.current.set(id, settled)
    }
  }, [])
  const [restoringGuideIds, setRestoringGuideIds] = useState<ReadonlySet<string>>(() => new Set())
  const [mappings, setMappings] = useState<Mapping[]>(initialMappings)
  const [xtreamSources, setXtreamSources] = useState<XtreamSource[]>(initialXtreamSources)
  const [xtreamCatalogue, setXtreamCatalogue] = useState<XtreamCatalogueState>(() => ({
    movies: initialXtreamCatalogue.movies ?? [],
    series: initialXtreamCatalogue.series ?? [],
    liveStreams: initialXtreamCatalogue.liveStreams ?? [],
    liveCategories: initialXtreamCatalogue.liveCategories ?? [],
    vodCategories: initialXtreamCatalogue.vodCategories ?? [],
    seriesCategories: initialXtreamCatalogue.seriesCategories ?? [],
  }))
  const [xtreamSeriesDetails, setXtreamSeriesDetails] = useState<Record<string, XtreamSeriesDetails>>({})
  // Catalogue receipts invalidate only their own provider, even when IDs/URLs
  // are unchanged. Ref ownership fences asynchronous writes before React renders.
  type XtreamDetailOwner = { revision: number; enabled: boolean; lineage: object }
  const xtreamDetailClock = useRef(0)
  const xtreamDetailOwners = useRef(new Map<string, XtreamDetailOwner>(
    initialXtreamSources.map(source => [source.id, { revision: 0, enabled: source.enabled !== false, lineage: {} }]),
  ))
  const [xtreamSourceRevisions, setXtreamSourceRevisions] = useState<Record<string, number>>({})
  const xtreamMutationPending = useRef(new Set<string>())
  const [xtreamPendingIds, setXtreamPendingIds] = useState<ReadonlySet<string>>(() => new Set())
  const beginXtreamMutation = useCallback((sourceId: string) => {
    if (xtreamMutationPending.current.has(sourceId)) return false
    xtreamMutationPending.current.add(sourceId)
    setXtreamPendingIds(new Set(xtreamMutationPending.current))
    return true
  }, [])
  const endXtreamMutation = useCallback((sourceId: string) => {
    xtreamMutationPending.current.delete(sourceId)
    setXtreamPendingIds(new Set(xtreamMutationPending.current))
  }, [])
  // This is the committed renderer state, never a speculative render.
  const renderedXtream = useRef({ sources: xtreamSources, catalogue: xtreamCatalogue, revisions: xtreamSourceRevisions })
  useLayoutEffect(() => {
    renderedXtream.current = { sources: xtreamSources, catalogue: xtreamCatalogue, revisions: xtreamSourceRevisions }
  }, [xtreamSources, xtreamCatalogue, xtreamSourceRevisions])
  const renderedSourceDocument = useRef<SavedState>({sources:playlists.map(toSaved), guides:guides.map(toSavedGuide), mappings, xtreamSources:xtreamSources.map(savedXtreamRow)})
  useLayoutEffect(()=>{
    renderedSourceDocument.current = {sources:playlistAuthority.current.map(toSaved), guides:guides.map(toSavedGuide), mappings, xtreamSources:xtreamSources.map(savedXtreamRow)}
  },[playlists,guides,mappings,xtreamSources])
  const xtreamDetailReads = useRef(new Map<string, { owner: XtreamDetailOwner; promise: Promise<XtreamSeriesDetails> }>())
  const advanceXtreamDetailOwner = useCallback((sourceId: string, enabled: boolean | null, replaceConnection = false) => {
    const revision = ++xtreamDetailClock.current
    if (enabled === null) xtreamDetailOwners.current.delete(sourceId)
    else xtreamDetailOwners.current.set(sourceId, { revision, enabled, lineage: replaceConnection ? {} : xtreamDetailOwners.current.get(sourceId)?.lineage ?? {} })
    const prefix = sourceId + ':'
    for (const key of xtreamDetailReads.current.keys()) {
      if (key.startsWith(prefix)) xtreamDetailReads.current.delete(key)
    }
    setXtreamSourceRevisions(current => ({ ...current, [sourceId]: revision }))
    setXtreamSeriesDetails(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix))))
  }, [])

  const [providerConfigKnown, setProviderConfigKnown] = useState(() => !inNativeShell())
  const [knownProviderCatalogues, setKnownProviderCatalogues] = useState(
    () => new Set(initialXtreamSources.map((source) => source.id)),
  )
  // Retire the old projection even if no eligible provider data arrives.
  // Bind separately from updates so in-flight writes cannot block a switch.
  const remoteMediaPublication = useRef(Promise.resolve())
  const remoteMediaBinding = useRef<Promise<number | null>>(Promise.resolve(null))
  const mediaOwnerKey = clientSync.status === 'connected' ? null : JSON.stringify([profileId, activeProfile?.createdAt, isKidsMode])
  useLayoutEffect(() => {
    remoteMediaPublication.current = Promise.resolve()
    remoteMediaBinding.current = remoteProjection?.suspended ? Promise.resolve(null) : bindRemoteMediaOwner(mediaOwnerKey)
  }, [renderedWriteOwner, mediaOwnerKey, remoteProjection])
  useLayoutEffect(() => () => { void bindRemoteMediaOwner(null) }, [])
  // A station grant is in-memory only, exact source channel object + profile
  // generation. A refresh/reclassification/removal retires the old object;
  // an A→B→A URL or profile transition cannot revive a captured grant.
  // Keep the actual provider publication object and synchronous source revision
  // with each qualified radio row. A stale rendered row cannot resurrect an
  // owner across disable/reconnect/reclassification A→B→A.
  const providerRadioEntries=useMemo(()=>{
    const entries:(ImportedRadioEntry&{detailOwner:XtreamDetailOwner|undefined;stream:XtreamLiveStream&{sourceId:string}})[]=[]
    for(const source of xtreamSources){
      if(source.enabled===false)continue
      const own=xtreamCatalogue.liveStreams.filter(stream=>stream.sourceId===source.id)
      const counts=new Map<string,number>()
      for(const stream of own)counts.set(stream.id,(counts.get(stream.id)??0)+1)
      const cats=new Map(xtreamCatalogue.liveCategories.filter(c=>c.sourceId===source.id).map(c=>[c.id,c.name]))
      for(const stream of own){
        if(xtreamBroadcastRole(stream.streamType)!=='radio'||counts.get(stream.id)!==1)continue
        const detailOwner=xtreamDetailOwners.current.get(source.id)
        const playable=inNativeShell()&&providerConfigKnown&&source.connected&&!source.connectionUnknown&&knownProviderCatalogues.has(source.id)&&Boolean(detailOwner?.enabled)&&
          /^xt-[a-z0-9-]+$/.test(source.id)&&/^[A-Za-z0-9_-]{1,128}$/.test(stream.id)
        const channel:Channel={...xtreamStreamToChannel(stream,source.id,source.name,stream.categoryId?cats.get(stream.categoryId):undefined),broadcastRole:'radio',
          streamUrl:playable?ownedXtreamStreamUrl(source.id,'live',stream.id,stream.playbackPublication):null}
        entries.push({id:PLAYLIST_RADIO_ID_PREFIX+channel.id,source:{id:source.id,name:source.name},channel,kind:'xtream',playable,
          unavailableLabel:'Reconnect or refresh the original provider in Sources to play',detailOwner,stream})
      }
    }
    return entries
  },[xtreamSources,xtreamCatalogue.liveStreams,xtreamCatalogue.liveCategories,knownProviderCatalogues,providerConfigKnown,xtreamSourceRevisions])
  const importedRadioEntries:ImportedRadioEntry[]=useMemo(()=>[...playlistRadioEntries(playlists),...providerRadioEntries],[playlists,providerRadioEntries])
  type RadioGrant={owner:object;sourceId:string;channel:Channel;kind:'playlist'}|{owner:object;sourceId:string;channel:Channel;kind:'xtream';detailOwner:XtreamDetailOwner;stream:XtreamLiveStream&{sourceId:string}}
  const radioGrants = useRef(new WeakMap<AudioTrackState, RadioGrant>())
  const [radioGrantEpoch, setRadioGrantEpoch] = useState(0)
  const retireRadioGrants = useCallback(() => {
    radioGrants.current = new WeakMap()
    setRadioGrantEpoch(epoch => epoch + 1)
  }, [])
  const radioKids = useRef(isKidsMode)
  radioKids.current = isKidsMode
  const importedRadioCurrent = useCallback((track: AudioTrackState) => {
    const grant = radioGrants.current.get(track)
    if (!grant || grant.owner !== renderedWriteOwner || !canWriteProfileOwner() ||
        radioKids.current || sourceRestoreGate.current || track.mediaType !== 'radio') return false
    if(grant.kind==='xtream'){
      const current=providerRadioEntries.find(entry=>entry.stream===grant.stream&&entry.source.id===grant.sourceId)
      return Boolean(current?.playable&&current.detailOwner===grant.detailOwner&&xtreamDetailOwners.current.get(grant.sourceId)===grant.detailOwner&&
        track.id===current.id&&track.streamUrl===current.channel.streamUrl&&/^xtream:\/\//.test(track.streamUrl))
    }
    const source = playlistAuthority.current.find(entry => entry.id === grant.sourceId)
    return Boolean(source?.channels.includes(grant.channel) && source.channels.filter(c => c.id === grant.channel.id).length === 1 && grant.channel.broadcastRole === 'radio' &&
      track.id === PLAYLIST_RADIO_ID_PREFIX + grant.channel.id &&
      track.streamUrl === grant.channel.streamUrl && /^https?:\/\//i.test(track.streamUrl))
  }, [renderedWriteOwner, canWriteProfileOwner, playlists, providerRadioEntries, isKidsMode, radioGrantEpoch])
  const mediaLibrary = usePersonalMediaLibrary(profileId, canWriteProfileOwner, renderedWriteOwner, importedRadioCurrent)
  const playPlaylistRadio = useCallback((sourceId: string, channel: Channel) => {
    const streamUrl = channel.streamUrl
    const source = playlistAuthority.current.find(entry => entry.id === sourceId)
    if (!source?.channels.includes(channel) || !streamUrl || channel.broadcastRole !== 'radio' ||
        !/^https?:\/\//i.test(streamUrl) || !canWriteProfileOwner() || radioKids.current || sourceRestoreGate.current) return
    const track: AudioTrackState = { id: PLAYLIST_RADIO_ID_PREFIX + channel.id, name: channel.name,
      provider: source.name, streamUrl, mediaType: 'radio' }
    radioGrants.current.set(track, { owner: renderedWriteOwner, sourceId, channel,kind:'playlist' })
    mediaLibrary.playAudio(track)
  }, [renderedWriteOwner, canWriteProfileOwner, mediaLibrary.playAudio])

  const playXtreamRadio=useCallback((sourceId:string,channel:Channel)=>{
    const current=providerRadioEntries.find(entry=>entry.source.id===sourceId&&entry.channel===channel)
    if(!current?.playable||!current.detailOwner||xtreamDetailOwners.current.get(sourceId)!==current.detailOwner||!channel.streamUrl||radioKids.current||sourceRestoreGate.current||!canWriteProfileOwner())return
    const track:AudioTrackState={id:current.id,name:channel.name,provider:current.source.name,streamUrl:channel.streamUrl,mediaType:'radio'}
    radioGrants.current.set(track,{owner:renderedWriteOwner,sourceId,channel,kind:'xtream',detailOwner:current.detailOwner,stream:current.stream})
    mediaLibrary.playAudio(track)
  },[providerRadioEntries,renderedWriteOwner,canWriteProfileOwner,mediaLibrary.playAudio])

  const userPreferences = useUserPreferencesStore(profileId, canWriteProfileOwner, renderedWriteOwner)

  type StalkerMutation = {kind:'add';ownerId:string;portalUrl:string;mac:string;name:string} |
    {kind:'legacy';ownerId:string;mac:string} | {kind:'refresh';ownerId:string}
  const runStalkerMutation=useCallback(async (mutation:StalkerMutation,operationId:string,admission?:()=>boolean):Promise<OwnedStalkerSourceReceipt>=>{
    if(!inNativeShell()||!canSave.current||sourceRestoreGate.current||pendingSourceRemoval.current||pendingSetupPlaylistSave.current)
      throw new Error('Saved sources are busy or unavailable. Reload Sources before retrying.')
    const lease=acquireSavedSourceWriteLease()
    if(!lease)throw new Error('Saved source writer is busy. Retry after the current action.')
    sourceRestoreGate.current=true
    let retainGate=false
    let nativeInvoked=false
    try {
      await Promise.all([lease.ready,...sourceWrites.current])
      if(admission&&!admission())throw new IngestError('busy','Stalker refresh was not submitted because its originating owner changed.')
      // Native durable commit itself owns source metadata+credential. Do not
      // use generic playlist add or localStorage credential persistence.
      nativeInvoked=mutation.kind!=='refresh'
      const receipt=mutation.kind==='add'
        ? await addOwnedStalkerSource(mutation.ownerId,mutation.portalUrl,mutation.mac,mutation.name,operationId,lease)
        : mutation.kind==='legacy'
          ? await reconnectLegacyStalkerSource(mutation.ownerId,mutation.mac,operationId,lease)
          : await refreshOwnedStalkerSource(mutation.ownerId,operationId,lease,()=>{if(admission&&!admission())return false;nativeInvoked=true;return true})
      const status=await getOwnedStalkerStatus(mutation.ownerId)
      if(status.status!=='ready'||status.publication!==receipt.catalogue.publication)throw new Error('Stalker source publication changed; reload Sources.')
      const report=ownedStalkerReport(receipt)
      const restored=restoreSource(receipt.source)
      // Commit the exact native row in React before releasing source writer.
      // A later ordinary save must not overwrite a just-admitted owner with an
      // earlier renderer snapshot. All unrelated live edits remain included.
      flushSync(()=>{
        setPlaylists(current=>{
          const existing=current.find(row=>row.id===restored.id)
          const source:PlaylistSource={...restored,status:'parsed',stalkerPublication:receipt.catalogue.publication,op:existing?.op??0,channels:toChannels(restored.id,report.channels),error:null}
          return existing?current.map(row=>row.id===restored.id?source:row):[...current,source]
        })
        if(mutation.kind==='add')setGuides(current=>includePlaylistsInGuides(current,[receipt.source.id]))
      })
      if(!publishOwnedStalkerVod(receipt))throw new Error('Stalker catalogue publication was superseded.')
      return receipt
    } catch(error) {
      // A cancelled-before-admission native action never committed. On any
      // other error, reload the exact durable owner row before resuming generic
      // writes: a malformed/late IPC acknowledgement can follow a real commit.
      if(nativeInvoked&&!(error&&typeof error==='object'&&'code'in error&&error.code==='cancelled')){
        try{
          const saved=await loadSources({receiptOnly:true})
          if(!saved||saved.notice)throw new Error('Source receipt unavailable.')
          const row=saved.sources.find(entry=>entry.id===mutation.ownerId)
          const status=row?await getOwnedStalkerStatus(mutation.ownerId).catch(()=>null):null
          const current=playlistAuthority.current.find(entry=>entry.id===mutation.ownerId)
          const sameRow=current&&row&&JSON.stringify(toSaved(current))===JSON.stringify(row)
          // Failed native refresh retains its old current publication. Only
          // retire display if the durable row/publication is now different.
          const oldPublication=currentOwnedStalkerPublication(mutation.ownerId)
          const unchanged=Boolean(sameRow&&status?.status==='ready'&&status.publication===oldPublication)
          if(!unchanged){
            retireOwnedStalkerVod(mutation.ownerId)
            flushSync(()=>setPlaylists(entries=>{
              if(!row)return entries.filter(entry=>entry.id!==mutation.ownerId)
              const restored={...restoreSource(row),op:current?.op??0,lastAttempt:current?.lastAttempt??row.lastSuccess??row.addedAt}
              return entries.some(entry=>entry.id===row.id)?entries.map(entry=>entry.id===row.id?restored:entry):[...entries,restored]
            }))
            if(row&&mutation.kind==='add')flushSync(()=>setGuides(entries=>includePlaylistsInGuides(entries,[row.id])))
          }
        }catch{
          // Never replay a stale source document over uncertain native commit.
          retainGate=true
          sourceRestoreNativeLease.current=lease
          setSourceRestartRequired('The Stalker source save could not be verified. Restart Kinora to reload the exact saved sources before editing.')
        }
      }
      throw error
    }finally{
      if(!retainGate){
        lease.release()
        sourceRestoreGate.current=false
        setSourceWriteEpoch(epoch=>epoch+1)
      }
    }
  },[])
  const refreshStalker=useCallback(async (id:string,observe?:PlaylistImportObserver,admission?:()=>boolean):Promise<PlaylistImportOutcome>=>{
    if(sourceRestoreGate.current||stalkerRefreshOps.current.has(id)||(admission&&!admission()))return playlistImportIgnored
    const op=++lastOp.current
    const operationId=`stalker-refresh-${Date.now().toString(36)}-${op.toString(36)}`
    stalkerRefreshOps.current.set(id,{op,operationId})
    try{observe?.()}catch(error){stalkerRefreshOps.current.delete(id);throw error}
    if(admission&&!admission()){stalkerRefreshOps.current.delete(id);return playlistImportIgnored}
    const previous=playlistAuthority.current.find(row=>row.id===id)
    setPlaylists(rows=>rows.map(row=>row.id===id?{...row,status:'importing',op,lastAttempt:Date.now(),error:null}:row))
    try{
      const status=await getOwnedStalkerStatus(id)
      if(status.status==='reconnect-required')throw new Error('Reconnect this exact saved Stalker source using its registered MAC address.')
      if(admission&&!admission())throw new IngestError('busy','Stalker refresh was not submitted because its originating owner changed.')
      await runStalkerMutation({kind:'refresh',ownerId:id},operationId,admission)
      return {ok:true}
    }catch(error){
      if(error instanceof IngestError&&error.code==='busy'&&error.message==='Stalker refresh was not submitted because its originating owner changed.'){
        if(previous)setPlaylists(rows=>rows.map(row=>row.id===id&&row.op===op?{...row,status:previous.status,op:previous.op,lastAttempt:previous.lastAttempt,error:previous.error}:row))
        return playlistImportIgnored
      }
      const cancelled=Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='cancelled')
      const message=cancelled?'Refresh cancelled':error instanceof Error?error.message:'Stalker refresh failed.'
      setPlaylists(rows=>rows.map(row=>row.id===id&&row.op===op?{...row,status:cancelled&&row.lastSuccess?'parsed':'failed',error:message}:row))
      if(cancelled)return {ok:false,error:message,cancelled:true}
      return {ok:false,error:message}
    }finally{
      if(stalkerRefreshOps.current.get(id)?.op===op)stalkerRefreshOps.current.delete(id)
    }
  },[runStalkerMutation])
  const addStalkerSource=useCallback((input:{portalUrl:string;mac:string;name:string},operationId:string)=>{
    if(isKidsMode||!canWriteProfileOwner())return Promise.reject(new Error('A grown-up current profile is required to add Stalker sources.'))
    const ownerId=`pl-${Date.now().toString(36)}-${(++lastOp.current).toString(36)}-${Math.random().toString(36).slice(2,8)}`
    return runStalkerMutation({kind:'add',ownerId,...input},operationId)
  },[isKidsMode,canWriteProfileOwner,runStalkerMutation])
  const reconnectStalkerSource=useCallback((ownerId:string,mac:string,operationId:string)=>{
    if(isKidsMode||!canWriteProfileOwner()||!playlistAuthority.current.some(row=>row.id===ownerId&&row.label==='Stalker Portal'))return Promise.reject(new Error('Select the exact saved Stalker source to reconnect.'))
    return runStalkerMutation({kind:'legacy',ownerId,mac},operationId)
  },[isKidsMode,canWriteProfileOwner,runStalkerMutation])
  const cancelStalkerRefresh=useCallback(async(id:string,op:number,callerCurrent:()=>boolean=()=>true)=>{
    const current=stalkerRefreshOps.current.get(id)
    return callerCurrent()&&current?.op===op&&canWriteProfileOwner()&&callerCurrent()&&stalkerRefreshOps.current.get(id)===current?cancelSetupFetch(current.operationId):false
  },[canWriteProfileOwner])

  useEffect(()=>{
    retainOwnedStalkerSources(playlists.filter(row=>row.label==='Stalker Portal'&&row.stalkerPublication!==undefined&&row.stalkerPublication===currentOwnedStalkerPublication(row.id)).map(row=>row.id))
  },[playlists])

  // Restore saved sources, then refresh URL sources one at a time through the guarded Rust fetcher.
  // Until a refresh succeeds a restored source's channels are listed but have no stream address.
  useEffect(() => {
    let live = true
    let timer = 0
    const timeout = new Promise<'timeout'>((resolve) => { timer = window.setTimeout(() => resolve('timeout'), RESTORE_TIMEOUT_MS) })
    void Promise.race([loadSources(), timeout])
      .then(async (loaded) => {
        if (!live || loaded === null) return // browser preview: sources stay in memory
        if (loaded === 'timeout') return setStorageNotice('unreadable') // never save over what could not be read
        if(loaded.providerCleanupPending===true){
          sourceRestoreGate.current=true
          setSourceRestartRequired('Provider removal was saved, but cached file cleanup remains pending. Restore storage access and restart Kinora to retry cleanup.')
          return
        }
        setStorageNotice(loaded.notice)
        setGuideCleanupPending(loaded.guideCleanupPending === true)
        acknowledgedSources.current=sourceDocument(loaded)
        const list = loaded.sources.map(restoreSource)
        const restoredGuides = includePlaylistsInGuides(loaded.guides.map(restoreGuide), list.map((source) => source.id))
        const restoredXtream: XtreamSource[] = await Promise.all(
          (loaded.xtreamSources ?? []).map(async (source) => {
            const connected = await isXtreamConnected(source.id).catch(() => null)
            return {
              ...source,
              connected: connected === true,
              connectionUnknown: connected === null,
              server: null,
              enabled: source.enabled !== false,
            }
          }),
        )
        if (!live) return
        preserveLegacyConfiguration(list.length > 0 || restoredGuides.length > 0 || restoredXtream.length > 0)
        canSave.current = loaded.notice !== 'newer-version' && loaded.notice !== 'unreadable'
        setProviderConfigKnown(canSave.current)
        lastSaved.current = fingerprintJson(JSON.stringify({
          sources: list.map(toSaved), guides: restoredGuides.map(toSavedGuide), mappings: loaded.mappings,
          xtreamSources: restoredXtream.map(({ id, name, addedAt, lastSuccess, movies, series, liveChannels, hasLive, hasVod, hasSeries, hasEpg, hasCatchup, status, expDate, enabled }) => ({
            id, name, addedAt, lastSuccess, movies, series,
            liveChannels: liveChannels ?? 0,
            hasLive: Boolean(hasLive),
            hasVod: Boolean(hasVod),
            hasSeries: Boolean(hasSeries),
            hasEpg: Boolean(hasEpg),
            hasCatchup: Boolean(hasCatchup),
            status: status ?? null,
            expDate: expDate ?? null,
            enabled: enabled !== false,
          })),
        }))
        setPlaylists((current) => (current.length > 0 ? current : list))
        for (const { id } of restoredGuides) {
          if (!guideImportOwners.current.has(id)) guideImportOwners.current.set(id, newGuideOwner())
        }
        setGuides((current) => (current.length > 0 ? current : restoredGuides))
        setMappings((current) => (current.length > 0 ? current : loaded.mappings))
        if (xtreamDetailOwners.current.size === 0 && xtreamDetailClock.current === 0) {
          for (const source of restoredXtream) {
            advanceXtreamDetailOwner(source.id, source.enabled !== false)
          }
          setXtreamSources((current) => current.length > 0 ? current : restoredXtream)
        }
        if (loaded.guides.length > 0) setRestoringGuideIds(new Set(loaded.guides.map((g) => g.id)))
        setRestored(true)
        // Guides: restore cached programmes immediately; only re-download stale/uncached address guides in bounded parallel.
        void (async () => {
          const owners = new Map(guideImportOwners.current)
          const stillRegistered = (id: string) => {
            const initial = owners.get(id)
            return initial !== undefined && initial.registration === guideImportOwners.current.get(id)?.registration
          }
          const reads = await Promise.all(loaded.guides.map(async guide => ({
            guide, summary: await loadGuide(guide.id).catch(() => null),
          })))
          if (!live) return
          if (loaded.guides.length > 0) setRestoringGuideIds(new Set())
          const current = reads.filter(({ guide }) => stillRegistered(guide.id))
          if (current.some(({ summary }) => summary)) {
            const byId = new Map(current.map(read => [read.guide.id, read]))
            setGuides(list => list.map(row => {
              const read = byId.get(row.id)
              if (!read?.summary || (row.status !== 'saved' && row.status !== 'importing') || row.summary || row.addedAt !== read.guide.addedAt ||
                  row.origin !== read.guide.origin || row.url !== read.guide.url) return row
              return { ...row, summary: read.summary }
            }))
          }
          const nowMs = Date.now()
          const staleGuides = current.filter(({ guide, summary }) => needsGuideRefresh(guide, summary, nowMs))
          // A preceding batch may have outlived removal and reuse of the same ID.
          for (let i = 0; i < staleGuides.length; i += 2) {
            if (!live) return
            await Promise.all(staleGuides.slice(i, i + 2).map(({ guide }) => {
              if (!stillRegistered(guide.id)) return
              return runOwnedGuideImport(guide.id, () => fetchGuide(guide.id, guide.url!, undefined, guide.addedAt), true)
            }))
          }
        })()
        // Xtream: restore ALL cached catalogues in parallel and commit ONE batched state update (avoids N re-indexes).
        void (async () => {
          const xtList = loaded.xtreamSources ?? []
          if (xtList.length === 0) return
          const loadedCats = await Promise.all(
            xtList.map(async (xs) => {
              const owner = xtreamDetailOwners.current.get(xs.id)
              return { xs, owner, cat: owner ? await loadXtreamCatalogue(xs.id).catch(() => null) : null }
            }),
          )
          if (!live) return
          const valid = loadedCats.filter((entry): entry is { xs: SavedXtreamSource; owner: XtreamDetailOwner; cat: XtreamCatalogue } =>
            entry.cat !== null && entry.owner !== undefined && xtreamDetailOwners.current.get(entry.xs.id) === entry.owner)
          if (valid.length === 0) return
          for (const { xs, owner } of valid) advanceXtreamDetailOwner(xs.id, owner.enabled)
          const loadedIds = new Set(valid.map((v) => v.xs.id))
          setKnownProviderCatalogues((current) => new Set([...current, ...loadedIds]))
          setXtreamCatalogue((current) => ({
            movies: [
              ...current.movies.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => cat.movies.map((item) => ({ ...item, sourceId: xs.id, kind: 'movie' as const }))),
            ],
            series: [
              ...current.series.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => cat.series.map((item) => ({ ...item, sourceId: xs.id, kind: 'series' as const }))),
            ],
            liveStreams: [
              ...current.liveStreams.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => (cat.liveStreams ?? []).map((s) => ({ ...s, sourceId: xs.id }))),
            ],
            liveCategories: [
              ...current.liveCategories.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => (cat.liveCategories ?? []).map((c) => ({ ...c, sourceId: xs.id }))),
            ],
            vodCategories: [
              ...current.vodCategories.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => (cat.vodCategories ?? []).map((c) => ({ ...c, sourceId: xs.id }))),
            ],
            seriesCategories: [
              ...current.seriesCategories.filter((item) => !loadedIds.has(item.sourceId)),
              ...valid.flatMap(({ xs, cat }) => (cat.seriesCategories ?? []).map((c) => ({ ...c, sourceId: xs.id }))),
            ],
          }))
          const metaById = new Map(valid.map(({ xs, cat }) => [xs.id, cat]))
          setXtreamSources((current) => current.map((s) => {
            const cat = metaById.get(s.id)
            if (!cat || (!cat.capabilities && !cat.userInfo && !cat.serverInfo)) return s
            return {
              ...s,
              capabilities: cat.capabilities ?? s.capabilities,
              userInfo: cat.userInfo ?? s.userInfo,
              serverInfo: cat.serverInfo ?? s.serverInfo,
            }
          }))
        })()
        // Refresh URL playlists in bounded parallel (3 at a time) so startup stream resolution is 3x faster.
        const urlSources = loaded.sources.filter((s) => s.origin === 'url' && Boolean(s.url) && s.label !== 'Stalker Portal')
        for (let i = 0; i < urlSources.length; i += 3) {
          if (!live) return
          await Promise.all(
            urlSources.slice(i, i + 3).map((s) =>
              runOwnedPlaylistImport(s.id, (_current,operationId) => operationId?fetchPlaylist(s.url!,operationId):fetchPlaylist(s.url!),undefined,{nativeCancelable:true}),
            ),
          )
        }
        for(const source of loaded.sources.filter(row=>row.label==='Stalker Portal')){
          if(!live)return
          await refreshStalker(source.id)
        }
      }, () => { if (live) setStorageNotice('unreadable') })
      .finally(() => {
        window.clearTimeout(timer)
        if (live) setRestored(true)
      })
    return () => { live = false }
  }, [preserveLegacyConfiguration, runOwnedGuideImport, runOwnedPlaylistImport, advanceXtreamDetailOwner, refreshStalker])

  // Save whenever what is saved changes (status changes alone do not). Never while read-only.
  useEffect(() => {
    if (sourceRestoreGate.current || !restored || !canSave.current) return
    const saved: SavedState = {
      sources: playlists.map(toSaved), guides: guides.map(toSavedGuide), mappings,
      xtreamSources: xtreamSources.map(savedXtreamRow),
    }
    if (setupPlaylistSave) {
      if (setupPlaylistSave.started) return
      setupPlaylistSave.started = true
      const intent = setupPlaylistSave
      const { source, resolve } = intent
      const finish = (result:CheckedSourceAdd) => {
        pendingSetupPlaylistSave.current = null
        setSetupPlaylistSave(null)
        resolve(result)
      }
      // Recheck the current owner immediately before native admission and
      // reject a duplicate ID/name rather than overwriting an existing row.
      const rows=[...saved.sources,...saved.guides,...(saved.xtreamSources??[])]
      const sameFamily=intent.kind==='playlist'?saved.sources:saved.guides
      if(!intent.isCurrent()||rows.some(row=>row.id===source.id||row.name.toLowerCase()===source.name.toLowerCase())||
          (source.url!==null&&sameFamily.some(row=>row.url===source.url))){
        finish({status:'failed'})
        return
      }
      const next: SavedState = intent.kind==='playlist'?{
        ...saved,
        sources: [...saved.sources, toSaved(intent.source)],
        guides: saved.guides.map((guide) => ({ ...guide, playlists: [...new Set([...guide.playlists, source.id])] })),
      }:{
        ...saved,
        guides: [...saved.guides, toSavedGuide({...intent.source,playlists:intent.source.playlists.filter(id=>saved.sources.some(row=>row.id===id))})],
      }
      const publish = () => {
        lastSaved.current = fingerprintJson(JSON.stringify(next))
        if(intent.kind==='playlist'){
          setPlaylists(current=>[...current,intent.source])
          setGuides(current=>includePlaylistsInGuides(current,[source.id]))
        }else{
          guideImportOwners.current.set(source.id, newGuideOwner())
          setGuides(current=>[...current,{...intent.source,playlists:intent.source.playlists.filter(id=>playlistAuthority.current.some(row=>row.id===id))}])
        }
        setStorageNotice(notice=>notice==='save-failed'?null:notice)
        finish({status:'saved',id:source.id})
      }
      const fence=()=>{
        setStorageNotice('save-failed')
        sourceRestoreGate.current=true
        setSourceRestartRequired('The source save could not be verified. Restart Kinora to reload its saved sources before editing.')
        finish({status:'uncertain'})
      }
      void (async()=>{
        // The existing serial writer owns earlier saves; do not capture its
        // acknowledged preimage until they have settled. The Add intent still
        // blocks ordinary write scheduling while this preparation runs.
        await Promise.allSettled([...sourceWrites.current])
        if(!intent.isCurrent()){finish({status:'failed'});return}
        let expected=sourceAddPreimage(saved,acknowledgedSources.current)
        if(!expected){
          // A separate native provider transaction can have changed the
          // last known receipt. Admit a fresh native read only when it is
          // exactly equivalent to the entire current renderer document.
          try{
            const receipt=await loadSources({receiptOnly:true,sourceOperation:true})
            if(receipt&&!receipt.notice)expected=sourceAddPreimage(saved,receipt)
          }catch{/* No verified preimage. */}
        }
        if(!intent.isCurrent()){finish({status:'failed'});return}
        if(!expected){fence();return}
        try{
          if(intent.kind==='guide'){
            const publication=intent.source.summary?.publication
            if(!validXtreamPublication(publication)){finish({status:'failed',reason:'guide-preview-stale'});return}
            await normalSourceSave(next,true,expected,{id:source.id,publication})
          }else await normalSourceSave(next,true,expected)
          // A committed write can outlive its originating profile or setup.
          // Keep the durable result intact and require reconciliation before
          // publishing into a renderer whose owner may have changed.
          if(!intent.ownerCurrent()){fence();return}
          publish()
        }catch(error){
          if(intent.kind==='guide'&&error instanceof IngestError&&error.code==='cancelled'){
            // Native cache-generation refusal happens before source admission.
            finish({status:'failed',reason:'guide-preview-stale'});return
          }
          setStorageNotice('save-failed')
          // A missing new ID is not a rollback receipt: a peer may have
          // changed unrelated configuration. Require the exact full admitted
          // preimage before allowing any retry or guide-cache cleanup.
          try{
            const receipt=await loadSources({receiptOnly:true,sourceOperation:true})
            if(!receipt||receipt.notice||!sameSourceDocument(receipt,expected)||[...receipt.sources,...receipt.guides,...(receipt.xtreamSources??[])].some(row=>row.id===source.id))
              throw new Error('Uncertain source commit.')
            finish({status:'failed'})
          }catch{fence()}
        }
      })()
      return
    }
    if (sourceRemoval) {
      // Keep the shared config intact in memory until the same serial writer
      // that owns ordinary source saves acknowledges this removal.
      if (sourceRemoval.started) return
      sourceRemoval.started = true
      const { id, kind, resolve } = sourceRemoval
      const withoutSource: SavedState = kind === 'playlist' ? {
        ...saved,
        sources: saved.sources.filter((source) => source.id !== id),
        guides: saved.guides.map((guide) => ({ ...guide, playlists: guide.playlists.filter((playlist) => playlist !== id) })),
        mappings: saved.mappings.filter((mapping) => !mapping.channel.startsWith(`${id}~`)),
      } : {
        ...saved,
        guides: saved.guides.filter((guide) => guide.id !== id),
        mappings: saved.mappings.filter((mapping) => mapping.guide !== id),
      }
      const finish = (result: SourceRemovalResult) => {
        pendingSourceRemoval.current = null
        setSourceRemoval(null)
        resolve(result)
      }
      if(sourceRemoval.kind==='guide'){
        const uncertain=()=>{
          setStorageNotice('save-failed')
          sourceRestoreGate.current=true
          setSourceRestartRequired('Guide removal could not be verified. Restart Kinora to reload the exact saved sources before editing.')
          finish('uncertain')
        }
        void (async()=>{
          await Promise.allSettled([...sourceWrites.current])
          let expected=sourceAddPreimage(saved,acknowledgedSources.current)
          if(!expected){
            try{const receipt=await loadSources({receiptOnly:true,sourceOperation:true});if(receipt&&!receipt.notice)expected=sourceAddPreimage(saved,receipt)}catch{/* No verified preimage. */}
          }
          if(!expected){uncertain();return}
          const next:SavedState={...expected,guides:expected.guides.filter(row=>row.id!==id),mappings:expected.mappings.filter(row=>row.guide!==id)}
          const publish=(result:'saved'|'saved-cache-pending')=>{
            acknowledgedSources.current=sourceDocument(next)
            lastSaved.current=fingerprintJson(JSON.stringify(withoutSource))
            guideImportOwners.current.delete(id)
            setGuides(current=>current.filter(guide=>guide.id!==id))
            setMappings(current=>current.filter(mapping=>mapping.guide!==id))
            setStorageNotice(notice=>notice==='save-failed'?null:notice)
            finish(result)
          }
          try{
            const receipt=await removeSavedGuide(next,expected,id)
            publish(receipt==='removed'?'saved':'saved-cache-pending')
          }catch{
            try{
              const receipt=await loadSources({receiptOnly:true,sourceOperation:true})
              if(!receipt||receipt.notice){uncertain();return}
              if(sameSourceDocument(receipt,next)){publish('saved-cache-pending');return}
              if(sameSourceDocument(receipt,expected)){setStorageNotice('save-failed');finish('failed');return}
            }catch{/* No exact durable readback. */}
            uncertain()
          }
        })()
      }else{
        const uncertain=()=>{
          setStorageNotice('save-failed')
          sourceRestoreGate.current=true
          setSourceRestartRequired('Playlist removal could not be verified. Restart Kinora to reload the exact saved sources before editing.')
          finish('uncertain')
        }
        void (async()=>{
          // Use the exact post-write renderer and receipt as a conditional
          // preimage. An unchecked save here could overwrite a peer's newer
          // source document, while a lost reply is not proof of refusal.
          await Promise.allSettled([...sourceWrites.current])
          const view=renderedSourceDocument.current
          let expected=sourceAddPreimage(view,acknowledgedSources.current)
          if(!expected){
            try{
              const receipt=await loadSources({receiptOnly:true,sourceOperation:true})
              if(receipt&&!receipt.notice)expected=sourceAddPreimage(view,receipt)
            }catch{/* No exact durable preimage. */}
          }
          if(!expected){uncertain();return}
          const next:SavedState={
            ...expected,
            sources:expected.sources.filter(source=>source.id!==id),
            guides:expected.guides.map(guide=>({...guide,playlists:guide.playlists.filter(playlist=>playlist!==id)})),
            mappings:expected.mappings.filter(mapping=>!mapping.channel.startsWith(`${id}~`)),
          }
          const publish=()=>{
            acknowledgedSources.current=sourceDocument(next)
            lastSaved.current=fingerprintJson(JSON.stringify(next))
            applyPlaylistRemoval.current(id,sourceRemoval.actorId)
            setStorageNotice(notice=>notice==='save-failed'?null:notice)
            finish('saved')
          }
          try{
            await normalSourceSave(next,true,expected)
            publish()
          }catch{
            try{
              const receipt=await loadSources({receiptOnly:true,sourceOperation:true})
              if(!receipt||receipt.notice){uncertain();return}
              if(sameSourceDocument(receipt,next)){publish();return}
              if(sameSourceDocument(receipt,expected)){
                acknowledgedSources.current=sourceDocument(expected)
                setStorageNotice('save-failed')
                finish('failed')
                return
              }
            }catch{/* No exact durable readback. */}
            uncertain()
          }
        })()
      }
      // Edits made while this save runs stay in live state. Finishing the
      // intent re-runs this effect with them, rather than replaying a stale draft.
      return
    }
    const fingerprint = fingerprintJson(JSON.stringify(saved))
    if (fingerprint === lastSaved.current) return
    lastSaved.current = fingerprint
    normalSourceSave(saved).then(
      () => setStorageNotice((n) => (n === 'save-failed' ? null : n)),
      () => setStorageNotice('save-failed'),
    )
  }, [playlists, guides, mappings, xtreamSources, restored, sourceRemoval, setupPlaylistSave,sourceWriteEpoch])

  const xtreamChannels = useMemo(() => {
    const list: Channel[] = []
    for (const source of xtreamSources) {
      if (source.enabled === false) continue
      const cats = new Map(
        xtreamCatalogue.liveCategories
          .filter((c) => c.sourceId === source.id)
          .map((c) => [c.id, c.name] as const),
      )
      for (const stream of xtreamCatalogue.liveStreams) {
        if (stream.sourceId !== source.id || xtreamBroadcastRole(stream.streamType)!=='channel') continue
        const catName = stream.categoryId ? cats.get(stream.categoryId) : undefined
        list.push(xtreamStreamToChannel(stream, source.id, source.name, catName))
      }
    }
    return list
  }, [xtreamSources, xtreamCatalogue.liveStreams, xtreamCatalogue.liveCategories])

  // Sample content needs an explicit opt-in, and goes away as soon as there is a real source.
  const sampleModeAvailable = playlists.length === 0 && xtreamSources.length === 0 && guides.length === 0
  const demoActive = prefs.demoMode && sampleModeAvailable
  const library = demoActive ? demoLib : realLib
  const libraryAccess = demoActive || realReceipt.status === 'ready' ? 'ready' as const : 'unavailable' as const
  const setLibrary = useCallback((updater: Library | ((prev: Library)=>Library)):boolean => {
    if (!demoActive) return setRealLib(updater)
    if (!canPublishProfileRestore()) return false
    setDemoLib(updater)
    return true
  },[demoActive,setRealLib,setDemoLib,canPublishProfileRestore])
  const canMutateLibrary = () => demoActive ? canPublishProfileRestore() : readCurrentRealLibrary() !== null
  const backupModeRef=useRef({owner:renderedWriteOwner,demoActive,value:demoLib})
  backupModeRef.current={owner:renderedWriteOwner,demoActive,value:demoLib}
  const backupOwnerCurrent=useCallback((lease?:ProfileRestoreLease) =>
    canPublishProfileRestore(lease) && backupModeRef.current.owner===renderedWriteOwner &&
      (lease!==undefined || backupModeRef.current.demoActive===demoActive),
    [canPublishProfileRestore,renderedWriteOwner,demoActive])
  const readRealLibraryForBackup=useCallback((lease?:ProfileRestoreLease):Library|null => {
    const receipt=readCurrentRealLibrary(lease)
    return receipt?.status==='ready' && receipt.raw!==null ? receipt.value : null
  },[readCurrentRealLibrary])
  const readSampleForBackup=useCallback((lease?:ProfileRestoreLease):{raw:string;value:Library}|null => {
    if (!backupOwnerCurrent(lease) || !demoActive) return null
    try {
      const raw=localStorage.getItem('kinora.demoLibrary.v1')
      if (raw===null) return null
      const value=parseProfileLibrary(raw)
      const current=parseProfileLibrary(JSON.stringify(backupModeRef.current.value))
      return value && current && JSON.stringify(value)===JSON.stringify(current) ? {raw,value} : null
    }catch{return null}
  },[backupOwnerCurrent,demoActive])
  const readOwnedLibraryForRestore=useCallback((lease?:ProfileRestoreLease):Library|null =>
    backupOwnerCurrent(lease) ? (demoActive ? readSampleForBackup(lease)?.value??null : readRealLibraryForBackup(lease)) : null,
    [backupOwnerCurrent,demoActive,readSampleForBackup,readRealLibraryForBackup])
  const readOwnedLibraryForBackup=useCallback((lease?:ProfileRestoreLease):Library|null => {
    const local=readOwnedLibraryForRestore(lease)
    if (!local) return null
    if (demoActive) return local
    // The rendered client snapshot can lag the current paired manager. Use
    // the live snapshot for export only; restore never writes its values
    // into the profile's local durable library.
    try {
      const remote=clientSyncManager.getState()
      return mergeRemoteLibraryIntoLocal(local,remote.library,remote.status==='connected')
    } catch {return null}
  },[readOwnedLibraryForRestore,demoActive])
  const recentSearchUndoRef = useRef<object | null>(null)
  // Undo is offered in the global toast layer, but it belongs to this library and profile.
  useLayoutEffect(() => () => { recentSearchUndoRef.current = null }, [renderedWriteOwner, demoActive, libraryAccess])
  const collectionWriteSnapshot = useRef<{ profileId: string; key: string; base: Library; persisted: Library } | null>(null)
  const collectionStorageKey = demoActive ? 'kinora.demoLibrary.v1' : profileId === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileId}`
  const collectionWriteBase = () => {
    if (!demoActive) {
      const current = realLibraryOwner.current.receipt
      return current.status === 'ready' ? current.value : emptyLibrary
    }
    const previous = collectionWriteSnapshot.current
    // A second action may arrive before React commits the first. Only confirmed
    // writes from this render and profile can participate in that next change.
    return previous?.profileId === profileId && previous.key === collectionStorageKey && previous.base === library
      ? previous.persisted : library
  }
  const persistCollectionChange = (base: Library, update: (current: Library) => Library) => {
    if (!demoActive) return setRealLib(update)
    if (!canPublishProfileRestore()) return false
    const next = update(base)
    try {
      localStorage.setItem(collectionStorageKey, JSON.stringify(next))
    } catch {
      return false
    }
    collectionWriteSnapshot.current = { profileId, key: collectionStorageKey, base: library, persisted: next }
    // Replay just this operation over any unrelated Library changes already queued in React.
    setLibrary(update)
    return true
  }
  const libraryWriteOwner = useMemo(() => ({}), [renderedWriteOwner, demoActive, libraryAccess])
  const historyUndos = useRef(new Map<Ref, object>())
  const resumeUndos = useRef(new Map<Ref, object>())
  const resumePaired = !demoActive && ['connecting', 'syncing', 'connected'].includes(clientSync.status)
  const collectionUndos = useRef(new Map<string, object>())
  const membershipUndos = useRef(new Map<string, object>())
  const scopedLibraryWriter = useRef<{
    owner: object
    keepHistory: boolean
    read: () => Library
    write: (base: Library, update: (current: Library) => Library) => boolean
  } | null>(null)
  useLayoutEffect(() => () => {
    historyUndos.current.clear()
    resumeUndos.current.clear()
    collectionUndos.current.clear()
    membershipUndos.current.clear()
    scopedLibraryWriter.current = null
  }, [libraryWriteOwner])
  useLayoutEffect(() => {
    scopedLibraryWriter.current = { owner: libraryWriteOwner, keepHistory: prefs.keepHistory, read: collectionWriteBase, write: persistCollectionChange }
  })
  const resumePairedRef = useRef(resumePaired)
  useLayoutEffect(() => {
    resumePairedRef.current = resumePaired
    if (resumePaired) {
      resumeUndos.current.clear()
      membershipUndos.current.clear()
    }
  }, [resumePaired])
  useLayoutEffect(() => {
    if (demoActive) return
    // Observe the manager synchronously as well as the render so a short
    // connection cycle cannot revive an older local Undo receipt.
    return clientSyncManager.subscribe(() => {
      if (clientSyncManager.getState().status !== 'disconnected') membershipUndos.current.clear()
    })
  }, [demoActive, libraryWriteOwner])
  const removeLocalResumeWithUndo = (ref: Ref):
    { status: 'saved'; undo: () => 'saved' | 'storage' | 'stale' } |
    { status: 'missing' | 'storage' | 'paired' } => {
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary()) return { status: 'storage' }
    if (writer?.owner !== libraryWriteOwner) return { status: 'missing' }
    if (resumePairedRef.current) return { status: 'paired' }
    const base = writer.read()
    const removed = base.progress[ref]
    if (!removed) return { status: 'missing' }
    if (!writer.write(base, (current) => {
      // Never discard a later checkpoint scheduled by advancing playback.
      const latest = current.progress[ref]
      if (!latest || latest.at > removed.at) return current
      const progress = { ...current.progress }
      delete progress[ref]
      return { ...current, progress }
    })) return { status: 'storage' }
    const token = {}
    resumeUndos.current.delete(ref)
    resumeUndos.current.set(ref, token)
    if (resumeUndos.current.size > 20) {
      const oldest = resumeUndos.current.keys().next()
      if (!oldest.done) resumeUndos.current.delete(oldest.value)
    }
    return {
      status: 'saved',
      undo: () => {
        const latest = scopedLibraryWriter.current
        if (latest?.owner !== libraryWriteOwner || resumePairedRef.current || resumeUndos.current.get(ref) !== token) return 'stale'
        resumeUndos.current.delete(ref)
        const current = latest.read()
        if (current.progress[ref]) return 'stale'
        return latest.write(current, (state) => state.progress[ref] ? state
          : { ...state, progress: { ...state.progress, [ref]: removed } }) ? 'saved' : 'storage'
      },
    }
  }
  // A toast can outlive this render and the profile it belonged to. Never
  // replay a removal over older activity or restore through a stale writer.
  const removeHistoryWithUndo = (ref: Ref):
    { status: 'saved'; undo: () => 'saved' | 'storage' | 'stale' } | { status: 'storage' | 'missing' } => {
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary()) return { status: 'storage' }
    if (writer?.owner !== libraryWriteOwner) return { status: 'missing' }
    const base = writer.read()
    const removed = base.history.find((entry) => entry.ref === ref)
    if (!removed) return { status: 'missing' }
    if (!writer.write(base, (current) => ({
      ...current, history: current.history.filter((entry) => entry.ref !== ref || entry.at > removed.at),
    }))) return { status: 'storage' }
    const undoOwner = {}
    historyUndos.current.delete(ref)
    historyUndos.current.set(ref, undoOwner)
    if (historyUndos.current.size > 100) {
      const oldest = historyUndos.current.keys().next()
      if (!oldest.done) historyUndos.current.delete(oldest.value)
    }
    return {
      status: 'saved',
      undo: () => {
        const latest = scopedLibraryWriter.current
        if (latest?.owner !== libraryWriteOwner || historyUndos.current.get(ref) !== undoOwner) return 'stale'
        historyUndos.current.delete(ref)
        const state = latest.read()
        if (state.history.some((entry) => entry.ref === ref && entry.at >= removed.at)) return 'stale'
        return latest.write(state, (current) => {
          if (current.history.some((entry) => entry.ref === ref && entry.at >= removed.at)) return current
          const history = [removed, ...current.history.filter((entry) => entry.ref !== ref)]
          history.sort((left, right) => right.at - left.at)
          return { ...current, history: history.slice(0, 100) }
        }) ? 'saved' : 'storage'
      },
    }
  }
  const clearHistory = () => {
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary() || writer?.owner !== libraryWriteOwner || !writer.write(writer.read(), (current) => ({ ...current, history: [], progress: {} }))) return false
    historyUndos.current.clear()
    resumeUndos.current.clear()
    return true
  }
  // Imported viewing history belongs to the profile that started the sync.
  // Do not acknowledge a batch unless its local watched/progress/history write is durable.
  const importTraktWatchedChecked = (rows: readonly { ref: string; title: string; timestamp: number }[], ownerProfileId: string): boolean => {
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary() || writer?.owner !== libraryWriteOwner || ownerProfileId !== profileId || demoActive || isKidsMode ||
        resumePairedRef.current || clientSyncManager.getState().status !== 'disconnected') return false
    const timestamps = new Map<Ref, number>()
    for (const row of rows) {
      if (!row || typeof row.ref !== 'string' || !/^(movie|episode):.+$/.test(row.ref) ||
          typeof row.title !== 'string' || !Number.isFinite(row.timestamp) || row.timestamp < 0) return false
      timestamps.set(row.ref, Math.max(timestamps.get(row.ref) ?? 0, row.timestamp))
    }
    if (!timestamps.size) return true
    const refs = [...timestamps.keys()]
    const keepImportedHistory = writer.keepHistory
    const apply = (current: Library): Library => {
      const progress = { ...current.progress }
      // Older remote watch events must not erase a newer local resume.
      for (const ref of refs) {
        if (progress[ref] && progress[ref].at <= timestamps.get(ref)!) delete progress[ref]
      }
      const watched = [...refs, ...current.watched.filter(ref => !timestamps.has(ref))]
      let history = current.history
      if (keepImportedHistory) {
        const byRef = new Map<Ref, number>()
        for (const entry of current.history) {
          byRef.set(entry.ref, Math.max(byRef.get(entry.ref) ?? 0, entry.at))
        }
        for (const [ref, at] of timestamps) byRef.set(ref, Math.max(byRef.get(ref) ?? 0, at))
        history = [...byRef].map(([ref, at]) => ({ ref, at }))
          .sort((left, right) => right.at - left.at).slice(0, 100)
      }
      return { ...current, watched, progress, history }
    }
    if (!writer.write(writer.read(), apply)) return false
    for (const ref of refs) {
      historyUndos.current.delete(ref)
      resumeUndos.current.delete(ref)
    }
    return true
  }
  // A receipt-driven editor must not report a successful local write for a server-owned list.
  const hasPairedFavouriteOwner = ['connecting', 'syncing', 'connected'].includes(clientSync.status)
  const favouritesOwner = demoActive ? 'sample' as const : hasPairedFavouriteOwner ? 'server' as const : 'profile' as const
  // An accepted local write and a paired server's HTTP response are different receipts.
  // Scope any undo to this exact library owner and latest change, not the global toast's lifetime.
  const setSavedMembershipChecked = (list: 'watchlist' | 'favourites', ref: Ref, requested: boolean | 'toggle'):
    { status: 'saved'; undo: () => 'saved' | 'storage' | 'stale' } |
    { status: 'unchanged' | 'storage' | 'stale' | 'paired-unavailable' | 'paired-busy' } |
    { status: 'paired-pending'; completion: Promise<'accepted' | 'failed' | 'stale' | 'unchanged' | 'busy'> } => {
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary()) return { status: 'storage' }
    if (writer?.owner !== libraryWriteOwner) return { status: 'stale' }
    const liveClient = clientSyncManager.getState()
    // The render may be older than the manager's live connection transition.
    if (!demoActive && (resumePairedRef.current || liveClient.status !== 'disconnected')) {
      if (liveClient.status !== 'connected' || !liveClient.serverUrl || !liveClient.authToken ||
        !liveClient.library || !Array.isArray(liveClient.library[list]) || !liveClient.library[list].every(item => typeof item === 'string')) return { status: 'paired-unavailable' }
      if (clientSyncManager.isMembershipRequestPending(list, ref)) return { status: 'paired-busy' }
      const include = requested === 'toggle' ? !liveClient.library[list].includes(ref) : requested
      if (liveClient.library[list].includes(ref) === include) return { status: 'unchanged' }
      return {
        status: 'paired-pending',
        completion: clientSyncManager.requestLibraryMembership(list, ref, include).then((result) =>
          scopedLibraryWriter.current?.owner === libraryWriteOwner && canMutateLibrary() ? result : 'stale'),
      }
    }
    const base = writer.read()
    const include = requested === 'toggle' ? !base[list].includes(ref) : requested
    if (base[list].includes(ref) === include) return { status: 'unchanged' }
    const update = (state: Library, desired: boolean): Library => {
      if (state[list].includes(ref) === desired) return state
      return { ...state, [list]: desired ? [ref, ...state[list]] : state[list].filter(item => item !== ref) }
    }
    if (!writer.write(base, (state) => update(state, include))) return { status: 'storage' }
    const key = JSON.stringify([list, ref])
    const receipt = {}
    membershipUndos.current.delete(key)
    membershipUndos.current.set(key, receipt)
    while (membershipUndos.current.size > 100) {
      const oldest = membershipUndos.current.keys().next()
      if (oldest.done) break
      membershipUndos.current.delete(oldest.value)
    }
    return {
      status: 'saved',
      undo: () => {
        const latest = scopedLibraryWriter.current
        if (latest?.owner !== libraryWriteOwner || membershipUndos.current.get(key) !== receipt ||
          (!demoActive && (resumePairedRef.current || clientSyncManager.getState().status !== 'disconnected'))) return 'stale'
        membershipUndos.current.delete(key)
        const current = latest.read()
        if (current[list].includes(ref) !== include) return 'stale'
        return latest.write(current, (state) => include ? update(state, false) :
          { ...state, [list]: restoreMembershipOrder(state[list], base[list], [ref]) }) ? 'saved' : 'storage'
      },
    }
  }
  /** Distinct saved items are one durable local transaction; paired batches are request receipts only. */
  const setSavedMembershipBatchChecked = (list: 'watchlist' | 'favourites', refs: readonly Ref[], include: boolean):
    { status: 'saved'; changed: Ref[]; unchanged: Ref[]; undo: () => { status: 'saved' | 'storage' | 'stale'; restored: number; skipped: number } } |
    { status: 'unchanged'; unchanged: Ref[] } |
    { status: 'storage' | 'stale' | 'paired-unavailable' | 'paired-busy' | 'paired-limit' } |
    { status: 'paired-pending'; completion: Promise<RemoteMembershipBatchOutcome> } => {
    const ids = [...new Set(refs)]
    const writer = scopedLibraryWriter.current
    if (!canMutateLibrary()) return { status: 'storage' }
    if (writer?.owner !== libraryWriteOwner) return { status: 'stale' }
    if (!ids.length) return { status: 'unchanged', unchanged: [] }
    const liveClient = clientSyncManager.getState()
    if (!demoActive && (resumePairedRef.current || liveClient.status !== 'disconnected')) {
      if (liveClient.status !== 'connected' || !liveClient.serverUrl || !liveClient.authToken ||
        !liveClient.library || !Array.isArray(liveClient.library[list]) || !liveClient.library[list].every(item => typeof item === 'string')) return { status: 'paired-unavailable' }
      if (ids.length > 100) return { status: 'paired-limit' }
      if (clientSyncManager.isMembershipBatchPending(list)) return { status: 'paired-busy' }
      return {
        status: 'paired-pending',
        completion: clientSyncManager.requestLibraryMembershipBatch(list, ids, include,
          () => scopedLibraryWriter.current?.owner === libraryWriteOwner && canMutateLibrary()),
      }
    }
    const base = writer.read(), present = new Set(base[list])
    const changed = ids.filter(ref => present.has(ref) !== include)
    const unchanged = ids.filter(ref => present.has(ref) === include)
    if (!changed.length) return { status: 'unchanged', unchanged }
    const apply = (state: Library, targets: Ref[], desired: boolean): Library => {
      const existing = new Set(state[list]), affected = new Set(targets)
      return { ...state, [list]: desired ? [...targets.filter(ref => !existing.has(ref)), ...state[list]]
        : state[list].filter(ref => !affected.has(ref)) }
    }
    if (!writer.write(base, state => apply(state, changed, include))) return { status: 'storage' }
    const token = {}
    const keyFor = (ref: Ref) => JSON.stringify([list, ref])
    for (const ref of changed) membershipUndos.current.delete(keyFor(ref))
    while (membershipUndos.current.size + changed.length > Math.max(100, changed.length)) {
      const oldest = membershipUndos.current.keys().next()
      if (oldest.done) break
      membershipUndos.current.delete(oldest.value)
    }
    for (const ref of changed) membershipUndos.current.set(keyFor(ref), token)
    return {
      status: 'saved', changed, unchanged,
      undo: () => {
        const latest = scopedLibraryWriter.current
        if (latest?.owner !== libraryWriteOwner || (!demoActive &&
          (resumePairedRef.current || clientSyncManager.getState().status !== 'disconnected'))) return { status:'stale', restored:0, skipped:changed.length }
        const current = latest.read(), member = new Set(current[list])
        const eligible = changed.filter(ref => membershipUndos.current.get(keyFor(ref)) === token && member.has(ref) === include)
        if (!eligible.length) return { status:'stale', restored:0, skipped:changed.length }
        if (!latest.write(current, state => include ? apply(state, eligible, false) :
          { ...state, [list]: restoreMembershipOrder(state[list], base[list], eligible) })) return { status:'storage', restored:0, skipped:changed.length }
        for (const ref of eligible) {
          if (membershipUndos.current.get(keyFor(ref)) === token) membershipUndos.current.delete(keyFor(ref))
        }
        return { status:'saved', restored:eligible.length, skipped:changed.length-eligible.length }
      },
    }
  }
  const setLocalBookmarkChecked = (list: 'favourites' | 'watchlist', ref: Ref, include: boolean): 'saved' | 'storage' | 'paired' => {
    // This list editor is intentionally local-only; never dispatch a hidden server mutation.
    if (favouritesOwner === 'server' || (!demoActive && (resumePairedRef.current || clientSyncManager.getState().status !== 'disconnected'))) return 'paired'
    const result = setSavedMembershipChecked(list, ref, include)
    return result.status === 'saved' || result.status === 'unchanged' ? 'saved' : 'storage'
  }
  const setLocalFavouriteChecked = (ref: Ref, include: boolean) =>
    setLocalBookmarkChecked('favourites', ref, include)
  // Refreshing/failed status stays live, without rebuilding the 10k-channel
  // indices and Guide inputs while the immutable source channel arrays are unchanged.
  const [previousPlaylistLineup, setPlaylistLineup] = useState(() => selectPlaylistLineup([], playlists))
  const playlistLineup = selectPlaylistLineup(previousPlaylistLineup, playlists)
  if (playlistLineup !== previousPlaylistLineup) setPlaylistLineup(playlistLineup)
  const playlistChannels = useMemo(() => activeChannels(playlistLineup, demoActive ? demoChannels : []), [playlistLineup, demoActive])
  const allChannels = useMemo(() => [...playlistChannels, ...xtreamChannels], [playlistChannels, xtreamChannels])
  const allChannelsById = useMemo(() => new Map(allChannels.map((c) => [c.id, c])), [allChannels])

  // Guide programmes, fetched from Rust one local day at a time for the matched channels only. Results
  // are keyed by what was asked, so an answer to an older question (before a refresh, a new match or a
  // playlist change) is dropped instead of replacing a newer one.
  const [today, setToday] = useState(() => startOfDay(Date.now()))
  useEffect(() => {
    const timer = window.setTimeout(() => setToday(startOfDay(Date.now())), addDays(today, 1) - Date.now() + 1000)
    return () => window.clearTimeout(timer)
  }, [today])
  const [displayOwners, setDisplayOwners] = useState(() => guideDisplayBindings(guides, mappings, allChannelsById.values()))
  const bindings = useMemo(() => guideDisplayBindings(guides, mappings, allChannelsById.values(), displayOwners),
    [guides, mappings, allChannelsById, displayOwners])
  const committedOwners = useRef(displayOwners)
  const guideAuthorityEpochRef=useRef(0)
  const [guideAuthorityEpoch,setGuideAuthorityEpoch]=useState(0)
  const epgKey = String(guideAuthorityEpoch)
  const [requested] = useState(createGuideRequestTracker)
  const [guideReads] = useState(createGuideReadQueue<NonNullable<Awaited<ReturnType<typeof guideProgrammes>>>>)
  const [storedEpg, setEpg] = useState<Epg>({ matches: new Map(), days: NO_DAYS, failed: NO_FAILURES, observed: NO_GUIDE_OBSERVATIONS, incomplete: NO_FAILURES })
  const transition = useMemo(() => {
    if (displayOwners === bindings) return null
    const changed = changedGuideMembers(displayOwners, bindings)
    const retain = (snapshot: Epg): Epg => ({
      ...retainGuideFallback(snapshot, displayOwners, bindings),
      failed: withoutGuideMembers(snapshot.failed, changed),
      observed: withoutGuideMembers(snapshot.observed, changed),
      incomplete: withoutGuideMembers(snapshot.incomplete, changed),
    })
    return { changed, retain, visible: retain(storedEpg) }
  }, [displayOwners, bindings, storedEpg])
  const epg = transition?.visible ?? storedEpg
  useLayoutEffect(() => {
    if (!transition || committedOwners.current === bindings) return
    committedOwners.current = bindings
    // Stop superseded producers, including A-B-A, while unchanged members keep their day tickets.
    const epoch=++guideAuthorityEpochRef.current
    setGuideAuthorityEpoch(epoch)
    requested.rebind(String(epoch), transition.changed, guideReads.retireOwners)
    guideReads.reconsider()
    setDisplayOwners(bindings)
    setEpg(snapshot => snapshot === storedEpg ? transition.visible : transition.retain(snapshot))
  }, [bindings, requested, guideReads, transition, storedEpg])
  const guideScope = useMemo(() => createGuideScope(guides, mappings), [guides, mappings])
  const guidePublications = useMemo(() => new Map(guides.map(g => [g.id, g.summary?.publication])), [guides])
  const unloadedMatches = useMemo(() => resolveMatches(allChannels, guides, mappings, []), [allChannels, guides, mappings])
  const requestGuideWindow = useCallback((day: number, channelIds?: string[], retry = false) => {
    if (committedOwners.current !== bindings || guideAuthorityEpoch !== guideAuthorityEpochRef.current) return
    let scopedChannels: Channel[]
    if (channelIds) {
      scopedChannels = []
      const seen = new Set<string>()
      for (const id of channelIds) {
        if (seen.has(id)) continue
        seen.add(id)
        const ch = allChannelsById.get(id)
        if (ch) scopedChannels.push(ch)
      }
    } else {
      scopedChannels = allChannels
    }
    // Unbound channels and sources awaiting their first cache load have no
    // readable window yet. Don't let browsing those dates evict answered ones.
    const eligibleChannels = scopedChannels.filter((channel) => guideScope(channel).owners.length > 0)
    if (eligibleChannels.length === 0) return
    const knownDay = requested.hasDay(epgKey, day)
    const requestedIds = requested.forDay(epgKey, day, {
      calendarDays: [today, addDays(today, 1)],
      onEvict: (evicted) => {
        guideReads.reconsider()
        setEpg((e) => {
          const days = withoutGuideDays(e.days, evicted)
          const failed = withoutGuideDays(e.failed, evicted)
          const observed = withoutGuideDays(e.observed, evicted)
          const incomplete = withoutGuideDays(e.incomplete, evicted)
          return days === e.days && failed === e.failed && observed === e.observed && incomplete === e.incomplete
            ? e : { ...e, days, failed, observed, incomplete }
        })
      },
    })
    const ids = eligibleChannels.map((c) => c.id)
    // A bounded producer (including a replacement viewport) must wait for
    // existing owned pending reads instead of treating deduplication as completion.
    const previousReads = guideReads.matchingOwners(requestedIds, ids)
    const join = (own?: Promise<void>) => previousReads.length
      ? Promise.all(own ? [...previousReads, own] : previousReads).then(() => undefined)
      : own
    const failedIds = knownDay ? epg.failed.get(day) : undefined
    const pendingIds = ids.filter((id) => !requestedIds.has(id) && (retry || !failedIds?.has(id)))
    if (pendingIds.length === 0) return join()
    const pending = new Set(pendingIds)
    const channelsToLoad = eligibleChannels.filter((c) => pending.has(c.id))
    const scopedQueries = guideQueries(channelsToLoad, guides, mappings).filter((q) => q.ids.length > 0)
    if (scopedQueries.length === 0) return join()
    const requestedChannelIds = channelsToLoad.map((c) => c.id)
    requestedChannelIds.forEach((id) => requestedIds.add(id))
    const owns = (id: string) => bindings.has(id) && committedOwners.current.get(id) === bindings.get(id)
    const release = () => requestedChannelIds.forEach((id) => { if (owns(id)) requestedIds.delete(id) })
    const valid = () => requested.isCurrent(String(guideAuthorityEpochRef.current), day, requestedIds) && requestedChannelIds.some(owns)
    const completion = guideReads.read(requestedIds, scopedQueries, valid,
      async () => {
        const answer = await guideProgrammes(scopedQueries, day, addDays(day, 1), guidePublications)
        if (answer === null) throw new Error('Guide data is unavailable.')
        return answer
      }, requestedChannelIds).then((answers) => {
      if (!answers || !valid()) {
        release()
        return
      }
      const { checked, incomplete, admitted } = readGuideScopeReceipts(channelsToLoad, guideScope, answers)
      const resolved = resolveMatches(channelsToLoad, guides, mappings, admitted)
      // Publish any safely parsed available listings, but distinguish incomplete coverage from a
      // confirmed empty window. Older complete listings remain visible throughout a failed refresh.
      const dayProgrammes = programmesFor(resolved, admitted)
      incomplete.forEach((id) => { if (owns(id)) requestedIds.delete(id) })
      setEpg((e) => {
        if (!valid()) return e
        const previousMatches = e.matches
        let matches = previousMatches
        for (const id of pendingIds) {
          if (!owns(id)) continue
          const match = resolved.get(id)
          if (!match || sameGuideMatch(previousMatches.get(id), match)) continue
          // New listings for another day do not necessarily change channel identities.
          if (matches === previousMatches) matches = new Map(previousMatches)
          matches.set(id, match)
        }
        const days = new Map(e.days)
        const programmes = new Map(days.get(day))
        // Each owner returns a whole day. A retry can select a different owner,
        // so replace its predecessor's slots. Only a complete reply can clear them.
        const confirmed = checked.filter(owns)
        const missing = incomplete.filter(owns)
        for (const id of confirmed) programmes.set(id, dayProgrammes.get(id) ?? [])
        for (const id of missing) {
          const items = dayProgrammes.get(id)
          if (items && (items.length > 0 || !programmes.has(id))) programmes.set(id, items)
        }
        days.set(day, programmes)
        let failed = e.failed
        const previousFailures = failed.get(day)
        if (confirmed.some((id) => previousFailures?.has(id))) {
          failed = new Map(failed)
          const failedDay = new Set(previousFailures)
          confirmed.forEach((id) => failedDay.delete(id))
          if (failedDay.size) failed.set(day, failedDay)
          else failed.delete(day)
        }
        const observed = new Map(e.observed)
        const ids = new Set(observed.get(day))
        confirmed.forEach((id) => ids.add(id))
        missing.forEach((id) => ids.delete(id))
        observed.set(day, ids)
        const incompleteByDay = new Map(e.incomplete)
        const gaps = new Set(incompleteByDay.get(day))
        confirmed.forEach((id) => gaps.delete(id))
        missing.forEach((id) => gaps.add(id))
        if (gaps.size) incompleteByDay.set(day, gaps)
        else incompleteByDay.delete(day)
        return { matches, days, failed, observed, incomplete: incompleteByDay }
      })
    }, () => {
      const current = valid()
      release()
      if (!current) return
      setEpg((e) => {
        if (!valid()) return e
        const affected = requestedChannelIds.filter(owns)
        const failed = new Map(e.failed)
        const previous = failed.get(day)
        if (affected.every((id) => previous?.has(id))) return e
        const ids = new Set(previous)
        affected.forEach((id) => ids.add(id))
        failed.set(day, ids)
        const observed = new Map(e.observed)
        const before = new Set(observed.get(day))
        affected.forEach((id) => before.delete(id))
        observed.set(day, before)
        return { ...e, failed, observed }
      })
    })
    guideReads.trackOwners(requestedIds, requestedChannelIds, completion)
    return join(completion)
  }, [epgKey, guideAuthorityEpoch, bindings, allChannels, allChannelsById, guides, mappings, guideScope, guidePublications, requested, guideReads, today, epg.failed])
  // Existing callers dispatch and continue; agenda Retry can wait for acknowledgement.
  const requestGuideDay = useCallback((day: number, channelIds?: string[], retry = false) => {
    void requestGuideWindow(day, channelIds, retry)
  }, [requestGuideWindow])
  useEffect(() => {
    const ids = allChannels.slice(0, 100).map((c) => c.id)
    requestGuideDay(today, ids)
    requestGuideDay(addDays(today, 1), ids)
  }, [requestGuideDay, today, allChannels])
  const days = epg.days
  const matches = useMemo(() => {
    if (!epg.matches.size) return unloadedMatches
    const merged = new Map(unloadedMatches)
    for (const [id, m] of epg.matches) merged.set(id, m)
    return merged
  }, [epg.matches, unloadedMatches])
  const effectiveXtreamCatalogue = useMemo<XtreamCatalogueState>(() => {
    if (clientSync.status === 'connected') {
      const movies: XtreamTitle[] = []
      const series: XtreamTitle[] = []
      for (const entry of mapPairedXtreamCatalogue(clientSync.media)) {
        if(entry.kind==='series')series.push(entry)
        else movies.push(entry)
      }
      return {
        ...xtreamCatalogue,
        movies,
        series,
      }
    }
    return xtreamCatalogue
  }, [clientSync.status, clientSync.media, xtreamCatalogue])

  const findXtreamMovie = useCallback(
    (sourceId: string, id: string | number): XtreamTitle | undefined => {
      const movies = sourceId === 'kinora-server' ? effectiveXtreamCatalogue.movies : xtreamCatalogue.movies
      return movies.find((m) => m.sourceId === sourceId && (m.id === id || String(m.id) === String(id)))
    },
    [effectiveXtreamCatalogue.movies, xtreamCatalogue.movies],
  )
  const findXtreamSeries = useCallback(
    (sourceId: string, id: string | number): XtreamTitle | undefined => {
      const series=sourceId==='kinora-server'?effectiveXtreamCatalogue.series:xtreamCatalogue.series
      return series.find((s) => s.sourceId === sourceId && (s.id === id || String(s.id) === String(id)))
    },
    [effectiveXtreamCatalogue.series,xtreamCatalogue.series],
  )
  const findXtreamEpisode = useCallback(
    (sourceId: string, seriesId: string | number, episodeId: string | number): (XtreamEpisode & { seasonNumber: number }) | undefined => {
      const details = xtreamSeriesDetails[`${sourceId}:${seriesId}`]
      if (!details?.seasons) return undefined
      const matches=details.seasons.flatMap(season=>season.episodes.filter(e=>String(e.id)===String(episodeId)).map(ep=>({...ep,seasonNumber:season.number})))
      return matches.length===1?matches[0]:undefined
    },
    [xtreamSeriesDetails],
  )

  const allSources = useMemo(() => [
    ...playlistLineup.map((p) => ({ id: p.id, name: p.name, origin: p.origin })),
    ...xtreamSources.map((x) => ({ id: x.id, name: x.name, origin: 'xtream' })),
  ], [playlistLineup, xtreamSources])

  const clientChannels = useMemo<Channel[]>(() => {
    if (clientSync.status !== 'connected' || clientSync.channels.length === 0) return []
    return clientSync.channels.map((c, idx) => ({
      id: c.id,
      name: c.name,
      number: c.number ?? idx + 1,
      group: c.group ?? 'Server Channels',
      categories: c.group ? [c.group] : ['General'],
      logoUrl: c.logo || null,
      mark: { text: c.name.slice(0, 3).toUpperCase(), tone: 'accent' },
      streamUrl: `client-sync://${c.id}`,
      streamDisplay: 'Kinora Server Stream',
      // Paired channel summaries carry no resolution evidence.
      hd: false,
      sourceId: 'kinora-server',
      tvgId: null,
      isRadio: false,
    }))
  }, [clientSync.status, clientSync.channels])

  const useClientLineup = clientSync.status === 'connected' && clientChannels.length > 0
  const previousProjection = useRef<ReturnType<typeof projectGuideChannels> | undefined>(undefined)
  const guideProjection = useMemo(
    () => useClientLineup || demoActive ? undefined
      : projectGuideChannels(allChannels, allSources, matches, previousProjection.current),
    [useClientLineup, demoActive, allChannels, allSources, matches],
  )
  useLayoutEffect(() => {
    previousProjection.current = guideProjection ? { ...guideProjection, matches } : undefined
  }, [guideProjection, matches])
  const rawChannels = useClientLineup ? clientChannels : guideProjection?.rows ?? playlistChannels
  const channels = useMemo(
    () => isKidsMode ? filterKidSafeChannels(rawChannels, true) : rawChannels,
    [rawChannels, isKidsMode],
  )
  // Home's local membership is a read-only projection, not a replacement for
  // the shared channel catalogue or the existing playback/search index.
  const [committedHomePaired, setCommittedHomePaired] = useState(resumePaired)
  useLayoutEffect(() => { setCommittedHomePaired(resumePaired) }, [resumePaired])
  const liveHomeClient = clientSyncManager.getState()
  const homePairedCurrent = useClientLineup && clientSync.status === 'connected' &&
    liveHomeClient.status === 'connected' && Boolean(liveHomeClient.serverUrl && liveHomeClient.authToken) && liveHomeClient.serverUrl === clientSync.serverUrl &&
    liveHomeClient.authToken === clientSync.authToken && liveHomeClient.channels === clientSync.channels &&
    liveHomeClient.library === clientSync.library
  const homeLocalCurrent = favouritesOwner === 'profile' && !committedHomePaired &&
    !resumePairedRef.current && liveHomeClient.status === 'disconnected'
  const homeProfileCurrent = canPublishProfileRestore() && libraryAccess === 'ready' && userPreferences.readAuthorityReady
  const homeChannelPreferenceProjection = useMemo(() => {
    if (demoActive || homePairedCurrent) return undefined
    if (!homeLocalCurrent || !homeProfileCurrent) return projectChannelPreferences([], [])
    // A merged Kids row may still contain a raw child excluded by the safety
    // policy. Omit that entire ambiguous row rather than exposing its alias.
    return projectChannelPreferences(filterKidSafeChannels(allChannels, isKidsMode), channels)
  }, [demoActive, homePairedCurrent, homeLocalCurrent, homeProfileCurrent, renderedWriteOwner, allChannels, channels, isKidsMode])
  const currentHomeProjection = useRef(homeChannelPreferenceProjection)
  currentHomeProjection.current = homeChannelPreferenceProjection
  const canPresentHomeChannel = (expected: NonNullable<typeof homeChannelPreferenceProjection>): boolean => {
    // The committed preference snapshot is an occurrence receipt: a same-act
    // hide/restore/profile change retires callbacks from the old presentation.
    return currentHomeProjection.current === expected && !resumePairedRef.current &&
      clientSyncManager.getState().status === 'disconnected' && canPublishProfileRestore() &&
      userPreferences.readAuthorityCurrent()
  }
  const canChangeHomeChannelFavourite = (primaryId: string, expectedPresent: boolean): boolean => {
    const projection = homeChannelPreferenceProjection
    if (!projection || currentHomeProjection.current !== projection || resumePairedRef.current ||
        clientSyncManager.getState().status !== 'disconnected' || !canPublishProfileRestore() ||
        !userPreferences.readAuthorityCurrent()) return false
    const receipt = readCurrentRealLibrary()
    if (!receipt || receipt.status !== 'ready' || currentHomeProjection.current !== projection ||
        resumePairedRef.current || clientSyncManager.getState().status !== 'disconnected' ||
        !canPublishProfileRestore() || !userPreferences.readAuthorityCurrent()) return false
    const current = projection.favouriteState(primaryId, receipt.value.favourites)
    return current.writable && current.present === expectedPresent
  }
  const channelIndex = useMemo(() => createChannelTuningIndex(channels), [channels])
  const pairingRevision = useClientLineup ? clientSyncManager.getCastPairingRevision() : null
  const tuningOwner = useRef<{ index: typeof channelIndex; playlists: typeof playlists; profile: typeof renderedWriteOwner } | null>(null)
  useLayoutEffect(() => {
    const owner = { index: channelIndex, playlists, profile: renderedWriteOwner }
    tuningOwner.current = owner
    return () => { if (tuningOwner.current === owner) tuningOwner.current = null }
  }, [channelIndex, playlists, renderedWriteOwner])
  // A delayed input must still belong to the same committed catalogue occurrence.
  const captureChannelTune = useCallback((target: { id: string; sourceId: string | null } | { number: string }) => {
    const owner = tuningOwner.current
    // Restore can start and finish between two React commits. All three
    // routes to a retained decoder belong to the same restore generation.
    const generation = getProfileRestoreGeneration()
    const currentGeneration = () => generation === getProfileRestoreGeneration()
    const capturedPairingRevision = clientSyncManager.getCastPairingRevision()
    const pairingAuthorityCurrent = () => {
      const current = clientSyncManager.getState()
      const currentRevision = clientSyncManager.getCastPairingRevision()
      return pairingRevision !== null
        ? current.status === 'connected' && currentRevision === pairingRevision &&
          current.channels === clientSync.channels && current.serverUrl === clientSync.serverUrl &&
          current.authToken === clientSync.authToken && current.tlsFingerprint === clientSync.tlsFingerprint
        : current.status === 'disconnected' && currentRevision === capturedPairingRevision
    }
    const resolve = () => {
      if (!currentGeneration()) return undefined
      if (pairingRevision !== null) {
        const paired = clientSyncManager.getState()
        if (paired.status !== 'connected' || clientSyncManager.getCastPairingRevision() !== pairingRevision ||
            paired.channels !== clientSync.channels || paired.serverUrl !== clientSync.serverUrl ||
            paired.authToken !== clientSync.authToken || paired.tlsFingerprint !== clientSync.tlsFingerprint) return undefined
      }
      if (!owner || owner.index !== channelIndex || owner.playlists !== playlists || owner.profile !== renderedWriteOwner ||
          tuningOwner.current !== owner || playlistAuthority.current !== owner.playlists ||
          !canPublishProfileRestore()) return undefined
      const result = 'id' in target ? owner.index.resolveId(target.id) : owner.index.resolveNumber(target.number)
      if ('id' in target && (result.status !== 'matched' || result.channel.id !== target.id ||
          result.channel.sourceId !== target.sourceId)) return undefined
      return result.status === 'matched' ? result.channel : undefined
    }
    // A Guide match can rebuild the projected index without changing a
    // single local playlist channel. Retain an already admitted stream only
    // for the exact same unambiguous row. Delayed input still uses resolve().
    const original = owner && 'id' in target ? owner.index.get(target.id) : undefined
    const admittedPlaylistRows = original?.sourceId
      ? owner?.playlists.filter(row => row.id === original.sourceId) ?? [] : []
    const admittedPlaylistRow = admittedPlaylistRows.length === 1 ? admittedPlaylistRows[0] : undefined
    const sameCapturedPlaylistLineage = admittedPlaylistRow
      ? capturePlaylistPlaybackLineage(admittedPlaylistRow) : undefined
    const admittedPlaylistChannel = admittedPlaylistRow?.channels.filter(row => row === original).length === 1
      ? original : undefined
    const admittedSourceSnapshot = admittedPlaylistRow && original ? {
      id: admittedPlaylistRow.id,
      name: admittedPlaylistRow.name,
      origin: admittedPlaylistRow.origin,
      url: admittedPlaylistRow.url,
      label: admittedPlaylistRow.label,
      addedAt: admittedPlaylistRow.addedAt,
      status: admittedPlaylistRow.status,
      op: admittedPlaylistRow.op,
      lastSuccess: admittedPlaylistRow.lastSuccess,
      stalkerPublication: admittedPlaylistRow.stalkerPublication,
      channels: admittedPlaylistRow.channels,
      entries: admittedPlaylistRow.entries,
      skipped: admittedPlaylistRow.skipped,
      duplicates: admittedPlaylistRow.duplicates,
      warnings: admittedPlaylistRow.warnings,
      channelId: original.id,
      channelSourceId: original.sourceId,
      channelStreamUrl: original.streamUrl,
      channelBroadcastRole: original.broadcastRole,
      channelIsDivider: original.isDivider,
      channelXtreamPlaybackPublication: original.xtreamPlaybackPublication,
    } : undefined
    const admittedSourceSnapshotCurrent = (row: PlaylistSource) => !!admittedSourceSnapshot &&
      row.id === admittedSourceSnapshot.id && row.origin === admittedSourceSnapshot.origin &&
      row.url === admittedSourceSnapshot.url && row.addedAt === admittedSourceSnapshot.addedAt &&
      row.status === admittedSourceSnapshot.status && row.op === admittedSourceSnapshot.op &&
      row.lastSuccess === admittedSourceSnapshot.lastSuccess &&
      row.stalkerPublication === admittedSourceSnapshot.stalkerPublication
    const admittedSourceAuthorityFieldsCurrent = (row: PlaylistSource) => !!admittedSourceSnapshot &&
      row.id === admittedSourceSnapshot.id && row.name === admittedSourceSnapshot.name &&
      row.origin === admittedSourceSnapshot.origin && row.url === admittedSourceSnapshot.url &&
      row.label === admittedSourceSnapshot.label && row.addedAt === admittedSourceSnapshot.addedAt &&
      row.lastSuccess === admittedSourceSnapshot.lastSuccess &&
      row.stalkerPublication === admittedSourceSnapshot.stalkerPublication &&
      row.channels === admittedSourceSnapshot.channels && row.entries === admittedSourceSnapshot.entries &&
      row.skipped === admittedSourceSnapshot.skipped && row.duplicates === admittedSourceSnapshot.duplicates &&
      row.warnings === admittedSourceSnapshot.warnings
    const admittedChannelSnapshotCurrent = (channel: Channel) => !!admittedSourceSnapshot &&
      channel.id === admittedSourceSnapshot.channelId &&
      channel.sourceId === admittedSourceSnapshot.channelSourceId &&
      channel.streamUrl === admittedSourceSnapshot.channelStreamUrl &&
      channel.broadcastRole === admittedSourceSnapshot.channelBroadcastRole &&
      channel.isDivider === admittedSourceSnapshot.channelIsDivider &&
      channel.xtreamPlaybackPublication === admittedSourceSnapshot.channelXtreamPlaybackPublication
    const retainsExactPlaylistOccurrence = (channel: Channel, live: typeof tuningOwner.current) => {
      if (!owner || !live || !admittedPlaylistRow || admittedPlaylistChannel !== channel ||
          !channel.sourceId || owner.profile !== live.profile || pairingRevision !== null ||
          !pairingAuthorityCurrent() || !canPublishProfileRestore() || live.index.get(channel.id) !== channel ||
          !admittedChannelSnapshotCurrent(channel)) return false
      const liveRows = live.playlists.filter(row => row.id === channel.sourceId)
      const currentRows = playlistAuthority.current.filter(row => row.id === channel.sourceId)
      if (liveRows.length !== 1 || currentRows.length !== 1) return false
      const liveRow = liveRows[0]
      const currentRow = currentRows[0]
      if (!liveRow || !currentRow || !sameCapturedPlaylistLineage?.(liveRow) ||
          !sameCapturedPlaylistLineage?.(currentRow) || !admittedSourceAuthorityFieldsCurrent(liveRow) ||
          !admittedSourceAuthorityFieldsCurrent(currentRow) || !['parsed', 'importing', 'failed'].includes(liveRow.status) ||
          !['parsed', 'importing', 'failed'].includes(currentRow.status) ||
          admittedPlaylistRow.channels.filter(row => row === channel).length !== 1 ||
          liveRow.channels !== admittedPlaylistRow.channels || currentRow.channels !== admittedPlaylistRow.channels ||
          liveRow.channels.filter(row => row === channel).length !== 1 ||
          currentRow.channels.filter(row => row === channel).length !== 1) return false
      return true
    }
    const retainsStream = (channel: Channel) => {
      if (!currentGeneration() || !pairingAuthorityCurrent()) return false
      if (resolve() === channel) {
        // A strict current owner/index resolution is sufficient. Some playlist
        // projections (for example merged Guide members) use a derived channel
        // object that is not the raw row occurrence, so the lineage fallback
        // below applies only when the strict owner has changed.
        return true
      }
      const live = tuningOwner.current
      if (!('id' in target) || target.id !== channel.id || target.sourceId !== channel.sourceId) return false
      return retainsExactPlaylistOccurrence(channel, live)
    }
    // Opt-in native smoke receipt. Keep it to booleans and a fixed transition
    // enum: never expose source URLs, labels, profile identifiers, tokens or catalogue content.
    const diagnoseStreamRetention = (channel: Channel) => {
      const live = tuningOwner.current
      const generationCurrent = currentGeneration()
      const ownerPresent = !!owner
      const capturedOwnerCurrent = !!owner && live === owner
      const channelIndexCurrent = !!owner && owner.index === channelIndex
      const playlistSnapshotCurrent = !!owner && owner.playlists === playlists
      const profileSnapshotCurrent = !!owner && owner.profile === renderedWriteOwner
      const playlistAuthorityCurrent = !!owner && playlistAuthority.current === owner.playlists
      const profileWriteAllowed = canPublishProfileRestore()
      const targetMatchesChannel = 'id' in target && target.id === channel.id && target.sourceId === channel.sourceId
      const resolvedChannelMatches = resolve() === channel
      const admittedPlaylistOccurrenceMatches = admittedPlaylistChannel === channel
      const liveIndexOccurrenceMatches = !!live && live.index.get(channel.id) === channel
      // Distinguish a changed array containing the same selected occurrence
      // from removal/replacement. These reads run only through the opt-in
      // retirement observer and expose no source or channel values.
      const capturedRows = owner && channel.sourceId
        ? owner.playlists.filter(row => row.id === channel.sourceId) : []
      const currentRows = channel.sourceId
        ? playlistAuthority.current.filter(row => row.id === channel.sourceId) : []
      const capturedRow = capturedRows.length === 1 ? capturedRows[0] : undefined
      const currentRow = currentRows.length === 1 ? currentRows[0] : undefined
      const capturedOccurrenceCount = capturedRow?.channels.filter(row => row === channel).length ?? 0
      const currentOccurrenceCount = currentRow?.channels.filter(row => row === channel).length ?? 0
      const sourceRowSnapshotUnique = capturedRows.length === 1
      const currentSourceRowUnique = currentRows.length === 1
      const sourceRowSameIdentity = !!capturedRow && currentRow === capturedRow
      const channelCollectionSameIdentity = !!capturedRow && !!currentRow && currentRow.channels === capturedRow.channels
      const capturedChannelOccurrenceUnique = capturedOccurrenceCount === 1
      const currentChannelOccurrenceUnique = currentOccurrenceCount === 1
      const sourceSnapshotCurrent = !!currentRow && admittedSourceSnapshotCurrent(currentRow)
      const channelSnapshotCurrent = admittedChannelSnapshotCurrent(channel)
      const currentPairingAuthority = pairingAuthorityCurrent()
      const sourceRowStateOnlyShape = !!capturedRow && !!currentRow && !!admittedSourceSnapshot &&
        currentRow !== capturedRow && currentRow.id === admittedSourceSnapshot.id && currentRow.name === admittedSourceSnapshot.name &&
        currentRow.origin === admittedSourceSnapshot.origin && currentRow.url === admittedSourceSnapshot.url &&
        currentRow.label === admittedSourceSnapshot.label && currentRow.addedAt === admittedSourceSnapshot.addedAt &&
        currentRow.lastSuccess === admittedSourceSnapshot.lastSuccess &&
        currentRow.stalkerPublication === admittedSourceSnapshot.stalkerPublication &&
        currentRow.channels === admittedSourceSnapshot.channels && currentRow.entries === admittedSourceSnapshot.entries &&
        currentRow.skipped === admittedSourceSnapshot.skipped && currentRow.duplicates === admittedSourceSnapshot.duplicates &&
        currentRow.warnings === admittedSourceSnapshot.warnings && channelSnapshotCurrent &&
        capturedChannelOccurrenceUnique && currentChannelOccurrenceUnique
      const liveSourceRows = live && channel.sourceId
        ? live.playlists.filter(row => row.id === channel.sourceId) : []
      const liveSourceRow = liveSourceRows.length === 1 ? liveSourceRows[0] : undefined
      const sourceRowLineageCurrent = !!sameCapturedPlaylistLineage && !!currentRow &&
        sameCapturedPlaylistLineage(currentRow) && !!liveSourceRow && sameCapturedPlaylistLineage(liveSourceRow)
      const authorityArraySame = !!owner && playlistAuthority.current === owner.playlists
      const sourceMutationKind = !owner || !channel.sourceId || !sourceRowSnapshotUnique || currentRows.length > 1
        ? 'unknown'
        : currentRows.length === 0
          ? 'selected-row-removed'
          : sourceRowStateOnlyShape ? 'selected-row-state-only'
          : !currentSourceRowUnique || !sourceRowSameIdentity || !channelCollectionSameIdentity ||
            !capturedChannelOccurrenceUnique || !currentChannelOccurrenceUnique || !sourceSnapshotCurrent || !channelSnapshotCurrent
            ? 'selected-row-replaced'
            : authorityArraySame ? 'same-array' : 'unrelated-row-change'
      return {
        generationCurrent,
        ownerPresent,
        capturedOwnerCurrent,
        channelIndexCurrent,
        playlistSnapshotCurrent,
        profileSnapshotCurrent,
        playlistAuthorityCurrent,
        profileWriteAllowed,
        targetMatchesChannel,
        resolvedChannelMatches,
        admittedPlaylistOccurrenceMatches,
        liveIndexOccurrenceMatches,
        sourceRowSnapshotUnique,
        currentSourceRowUnique,
        sourceRowSameIdentity,
        channelCollectionSameIdentity,
        capturedChannelOccurrenceUnique,
        currentChannelOccurrenceUnique,
        sourceSnapshotCurrent,
        channelSnapshotCurrent,
        sourceRowStateOnlyShape,
        sourceRowLineageCurrent,
        pairingAuthorityCurrent: currentPairingAuthority,
        sourceMutationKind,
        pairingRevisionAbsent: pairingRevision === null,
        retained: targetMatchesChannel && retainsStream(channel),
      }
    }
    // Sequential cold restore publishes other portals while an already admitted
    // Stalker stream opens. Keep only the very same source row and channel.
    const retainsStalker = (channel: Channel, sourceId: string, publication: number) => {
      if (!currentGeneration()) return false
      const live = tuningOwner.current
      if (!owner || !live || owner.profile !== live.profile || !canPublishProfileRestore() ||
          live.index.get(channel.id) !== channel || currentOwnedStalkerPublication(sourceId) !== publication) return false
      const source = owner.playlists.find(row => row.id === sourceId)
      return source?.label === 'Stalker Portal' && source.stalkerPublication === publication &&
        playlistAuthority.current.find(row => row.id === sourceId) === source
    }
    return Object.assign(resolve, { owner, retainsStream, retainsStalker, diagnoseStreamRetention })
  }, [channelIndex, playlists, renderedWriteOwner, canPublishProfileRestore, pairingRevision, clientSync.channels,
    clientSync.serverUrl, clientSync.authToken, clientSync.tlsFingerprint])
  const findChannel = useCallback((id: string): Channel | undefined => channelIndex.get(id), [channelIndex])

  const orderGuideChannelsBySource = useCallback((candidates: Channel[]): Channel[] => {
    if (candidates.length < 2 || demoActive || useClientLineup) return candidates
    const remaining = new Map<string, Channel>()
    for (const channel of candidates) remaining.set(channel.id, channel)
    const ordered: Channel[] = []
    // Use the first raw member's slot even if guide matching changes the canonical channel.
    // Project the existing filtered objects; do not repeat channel deduplication or clone rows.
    for (const rawChannel of allChannels) {
      const canonicalId = channelIndex.get(rawChannel.id)?.id
      if (canonicalId === undefined) continue
      const candidate = remaining.get(canonicalId)
      if (!candidate) continue
      ordered.push(candidate)
      remaining.delete(canonicalId)
      if (remaining.size === 0) break
    }
    // Keep unrecognised entries in the order provided instead of dropping them.
    for (const candidate of remaining.values()) ordered.push(candidate)
    return ordered
  }, [allChannels, channelIndex, demoActive, useClientLineup])

  // The native remote cache uses replacement semantics. A verified empty
  // lineup is a real publication (e.g. final TV becomes radio); unreadable
  // startup or an unconfirmed provider catalogue is not. Serialize native
  // writes so a slow prior response cannot restore a retired snapshot.
  const remoteBroadcastPublication = useRef(Promise.resolve())
  const remoteStalkerUnsupported=playlists.some(source=>source.label==='Stalker Portal')
  const [remoteBroadcastSync,setRemoteBroadcastSync]=useState<'idle'|'pending'|'ready'|'limited'|'failed'>('idle')
  const [remoteBroadcastRetryEpoch,setRemoteBroadcastRetryEpoch]=useState(0)
  const canPublishRemoteBroadcast=()=>inNativeShell()&&restored&&providerConfigKnown&&!sourceRestoreGate.current&&!sourceRestartRequired&&
    clientSync.status!=='connected'&&storageNotice!=='unreadable'&&storageNotice!=='newer-version'&&canWriteProfileOwner()
  const remoteBroadcastGateReady=canPublishRemoteBroadcast()
  const latestRemoteBroadcastGate=useRef(canPublishRemoteBroadcast)
  latestRemoteBroadcastGate.current=canPublishRemoteBroadcast
  const retryRemoteBroadcast=useCallback(()=>{
    if(latestRemoteBroadcastGate.current()&&remoteBroadcastSync==='failed')setRemoteBroadcastRetryEpoch(value=>value+1)
  },[remoteBroadcastSync])
  useEffect(() => {
    if (!canPublishRemoteBroadcast()){setRemoteBroadcastSync('idle');return}
    setRemoteBroadcastSync('pending')
    const owners = [
      ...playlists.filter(source=>source.label!=='Stalker Portal').map(source=>({id:source.id,kind:'playlist' as const,pending:false})),
      ...xtreamSources.filter(source=>source.enabled!==false).map(source=>({
        id:source.id,kind:'xtream' as const,pending:Boolean(source.connectionUnknown||!knownProviderCatalogues.has(source.id)),
      })),
    ]
    const ownerById=new Map(owners.map(owner=>[owner.id,owner]))
    const playlistMembers=new Map(playlists.flatMap(source=>source.channels
      .filter(channel=>channel.broadcastRole===undefined||channel.broadcastRole==='channel')
      .map(channel=>[channel.id,source.id] as const)))
    const xtreamMembers=new Map(xtreamCatalogue.liveStreams.filter(stream=>xtreamBroadcastRole(stream.streamType)==='channel').map(stream=>[`${stream.sourceId}~${stream.id}`,stream.sourceId]))
    // A combined TV row owns its exact primary member. Other combined
    // variants are not independent remote snapshots and are never fabricated
    // when their source is unresolved.
    const rows = (demoActive ? [] : channels).flatMap(c=>{
      const owner=c.sourceId?ownerById.get(c.sourceId):undefined
      if(!owner||owner.pending)return []
      const members=owner.kind==='playlist'?playlistMembers:xtreamMembers
      if(members.get(c.id)!==owner.id)return []
      return [{ownerId:owner.id,memberId:c.id,role:'channel' as const,channel:{
        id:c.id,name:c.name,number:c.number,group:c.group,logo:c.logoUrl,streamUrl:c.streamUrl??undefined,
      }}]
    })
    const readyRows=rows.slice(0,300)
    const srcSummaries = playlists.filter(source=>source.label!=='Stalker Portal').map((p) => ({
      id: p.id,
      label: p.label,
      origin: p.origin === 'url' ? 'url' as const : 'file' as const,
      channelCount: p.channels.filter(c => c.broadcastRole !== 'radio' && c.broadcastRole !== 'unknown').length,
      kind: 'playlist',
    }))
    let current = true
    const owns = () => current && latestRemoteBroadcastGate.current()&&canWriteProfileOwner()&&
      playlistAuthority.current === playlists
    remoteBroadcastPublication.current = remoteBroadcastPublication.current.catch(() => {}).then(async () => {
      if (!owns()) return
      const receipt=await updateRemoteOwnedChannels(owners,readyRows,srcSummaries)
      if(owns())setRemoteBroadcastSync(receipt?(receipt.omittedReady||rows.length>readyRows.length?'limited':'ready'):'failed')
    })
    return () => { current = false }
  }, [channels, playlists, xtreamSources, xtreamCatalogue.liveStreams, knownProviderCatalogues, restored, providerConfigKnown, sourceRestartRequired,
    clientSync.status, storageNotice, canWriteProfileOwner, renderedWriteOwner, demoActive, radioGrantEpoch,remoteBroadcastRetryEpoch,remoteBroadcastGateReady])

  useEffect(() => {
    if (demoActive || clientSync.status === 'connected' || libraryAccess !== 'ready') return
    const receipt = readCurrentRealLibrary()
    if (receipt?.status !== 'ready' || receipt.raw === null) return
    const watchProgress = Object.entries(receipt.value.progress).map(([ref, p]) => ({
      itemRef: ref,
      title: ref,
      position: p.pos,
      duration: p.dur,
      updatedAt: p.at,
    }))
    void updateRemoteLibrary({
      favourites: receipt.value.favourites,
      watchlist: receipt.value.watchlist,
      watchProgress,
    })
  }, [demoActive, library, clientSync.status, libraryAccess, readCurrentRealLibrary])

  useEffect(() => {
    if (typeof window === 'undefined' || clientSync.status === 'connected') return
    const onRemoteProgress = (e: Event) => {
      const detail = (e as CustomEvent<{ itemRef?: string; position?: number; duration?: number; updatedAt?: number; remove?: boolean }>).detail
      if (!detail?.itemRef || !canMutateLibrary()) return
      const ref = detail.itemRef as Ref
      setLibrary((l) => {
        const progress = { ...l.progress }
        if (detail.remove) {
          delete progress[ref]
        } else {
          const rawAt = Number(detail.updatedAt) || 0
          const atMs = rawAt >= 1e9 && rawAt < 1e12 ? rawAt * 1000 : (rawAt || Date.now())
          const existing = progress[ref]
          if (!existing || atMs >= existing.at) {
            progress[ref] = {
              pos: Math.max(0, Number(detail.position) || 0),
              dur: Math.max(0, Number(detail.duration) || 0),
              at: atMs,
            }
          }
        }
        return { ...l, progress }
      })
    }
    const onRemoteLibrary = (e: Event) => {
      const detail = (e as CustomEvent<{ action?: string; id?: string; favourites?: string[]; watchlist?: string[] }>).detail
      if (!detail || !canMutateLibrary()) return
      if (Array.isArray(detail.favourites) || Array.isArray(detail.watchlist)) {
        membershipUndos.current.clear()
        collectionWriteSnapshot.current = null
      }
      setLibrary((l) => {
        const nextProgress = { ...l.progress }
        const nextWatched = [...l.watched]
        if (detail.action === 'mark_watched' && detail.id) {
          const ref = detail.id as Ref
          delete nextProgress[ref]
          if (!nextWatched.includes(ref)) nextWatched.unshift(ref)
        }
        return {
          ...l,
          favourites: Array.isArray(detail.favourites) ? (detail.favourites as Ref[]) : l.favourites,
          watchlist: Array.isArray(detail.watchlist) ? (detail.watchlist as Ref[]) : l.watchlist,
          watched: nextWatched,
          progress: nextProgress,
        }
      })
    }
    window.addEventListener('kinora:remote_sync_progress', onRemoteProgress)
    window.addEventListener('kinora:remote_sync_library', onRemoteLibrary)
    return () => {
      window.removeEventListener('kinora:remote_sync_progress', onRemoteProgress)
      window.removeEventListener('kinora:remote_sync_library', onRemoteLibrary)
    }
  }, [clientSync.status, setLibrary, libraryAccess])

  useEffect(() => {
    if (clientSync.status === 'connected') return
    const todayMap = days.get(today)
    if (!todayMap || todayMap.size === 0) return
    const epgList: {
      channelId: string
      title: string
      subtitle?: string | null
      description?: string | null
      start: number
      stop: number
      category?: string | null
      episode?: string | null
    }[] = []
    for (const [channelId, progs] of todayMap.entries()) {
      for (const p of progs) {
        epgList.push({
          channelId,
          title: p.title,
          subtitle: p.subtitle ?? null,
          description: p.desc || null,
          start: p.start,
          stop: p.stop,
          category: p.category || null,
          episode: p.episode ?? null,
        })
        if (epgList.length >= 5000) break
      }
      if (epgList.length >= 5000) break
    }
    if (epgList.length > 0) {
      void updateRemoteEpg(epgList)
    }
  }, [days, today, clientSync.status])

  useEffect(() => {
    if (remoteProjection?.suspended || clientSync.status === 'connected' || !providerConfigKnown || storageNotice === 'unreadable' || storageNotice === 'newer-version') return
    // This IPC replaces the whole server media list. A missing catalogue is
    // not a verified empty one; retain the last good snapshot until reads
    // succeed or the user explicitly disables/removes the uncertain source.
    if (xtreamSources.some((source) => source.enabled !== false && (source.connectionUnknown || !knownProviderCatalogues.has(source.id)))) return
    const browsable = browsableXtreamCatalogue(xtreamCatalogue, xtreamSources)
    // The remote server exposes this projection to paired agents. A shared
    // provider catalogue must not bypass the active profile's Kids policy.
    const catalogue = isKidsMode ? {
      ...browsable,
      movies: filterKidSafeXtreamTitles(browsable.movies, true),
      series: filterKidSafeXtreamTitles(browsable.series, true),
    } : browsable
    const items = [
      ...catalogue.movies.slice(0,1500).map(projectPairedXtreamMedia),
      ...catalogue.series.slice(0,1500).map(projectPairedXtreamMedia),
    ]
    let current = true
    const binding = remoteMediaBinding.current
    remoteMediaPublication.current = remoteMediaPublication.current.catch(() => {}).then(async () => {
      const generation = await binding
      if (current && binding === remoteMediaBinding.current && canWriteProfileOwner()) {
        await updateRemoteMedia(items, generation)
      }
    })
    return () => { current = false }
  }, [xtreamCatalogue, xtreamSources, clientSync.status, providerConfigKnown, storageNotice, knownProviderCatalogues, isKidsMode, renderedWriteOwner, mediaOwnerKey, remoteProjection])

  const clientEpgByChannel = useMemo(() => {
    const map = new Map<string, Programme[]>()
    if (clientSync.status !== 'connected' || clientSync.epg.length === 0) return map
    for (const p of clientSync.epg) {
      const list = map.get(p.channelId) ?? []
      list.push({
        id: `${p.channelId}@${p.start}`,
        channelId: p.channelId,
        start: p.start,
        stop: p.stop,
        title: p.title,
        subtitle: p.subtitle ?? null,
        desc: p.description ?? '',
        category: p.category ?? 'General',
        episode: p.episode ?? null,
      })
      map.set(p.channelId, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start - b.start)
    }
    return map
  }, [clientSync.status, clientSync.epg])



  const getPreferredServer = useCallback(
    (channel: Channel): StreamVariant | undefined => {
      const options = channel.streamOptions ?? []
      if (options.length === 0) return undefined
      const savedId = userPreferences.preferences.preferredServers?.[channel.id]
      if (savedId) {
        const matches=options.filter(opt=>opt.id===savedId)
        if(matches.length===1)return matches[0]
      }
      return options[0]
    },
    [userPreferences.preferences.preferredServers],
  )
  const setPreferredServerChecked=useCallback((channelId:string,variantId:string):boolean=>{
    if(!canPublishProfileRestore())return false
    const channel=channels.find(c=>c.id===channelId)
    if(channel?.streamOptions?.filter(v=>v.id===variantId).length!==1)return false
    return userPreferences.setPreferredServer(channelId,variantId,canPublishProfileRestore)
  },[channels,userPreferences.setPreferredServer,canPublishProfileRestore])
  const resetPreferredServerChecked=useCallback((channelId:string):boolean=>{
    if(!canPublishProfileRestore()||!channels.some(c=>c.id===channelId))return false
    return userPreferences.resetPreferredServer(channelId,canPublishProfileRestore)
  },[channels,userPreferences.resetPreferredServer,canPublishProfileRestore])
  const guide = useMemo(() => {
    const sourceListings = (c: Channel, day: number): Programme[] => {
      if (c.sourceId === 'kinora-server') {
        const synced = clientEpgByChannel.get(c.id)
        if (!synced?.length) return []
        const nextDay = addDays(day, 1)
        return synced.filter((p) => p.stop > day && p.start < nextDay)
      }
      const programmes = days.get(day)
      if (!programmes) return []
      for (const id of c.memberIds ?? [c.id]) {
        const found = programmes.get(id)
        if (found?.length) return found
      }
      return []
    }
    // Full schedules are still copied for callers. Point lookups locate the source
    // entry first so thousands of cards/search rows do not clone whole days.
    const projectListing = (c: Channel, p: Programme) =>
      c.sourceId === 'kinora-server' ? p : { ...p, channelId: c.id, id: `${c.id}@${p.start}` }
    const listed = (c: Channel, day: number) => {
      const rows = sourceListings(c, day)
      return c.sourceId === 'kinora-server' ? rows : rows.map((p) => projectListing(c, p))
    }
    const channelMatch = (c: Channel) => (c.memberIds ?? [c.id]).map((id) => matches.get(id)).find((m) => m?.state === 'matched') ?? matches.get(c.id)
    return {
      /** Programmes overlapping the local day starting at `day`: generated for demo channels, from guides otherwise. */
      schedule: (c: Channel, day: number, include?: (programme: Programme) => boolean): Programme[] => {
        if (include) {
          const rows = c.sourceId === null ? demoSchedule(c, day) : sourceListings(c, day)
          const matching: Programme[] = []
          for (const row of rows) {
            if ((!isKidsMode || isProgrammeKidSafe(row)) && include(row)) {
              matching.push(c.sourceId === null ? row : projectListing(c, row))
            }
          }
          return matching
        }
        const progs = c.sourceId === null ? demoSchedule(c, day) : listed(c, day)
        return isKidsMode ? filterKidSafeProgrammes(progs, true) : progs
      },
      programmeAt: (c: Channel, t: number): Programme | undefined => {
        const prog = c.sourceId === null ? demoAt(c, t) : sourceListings(c, startOfDay(t)).find((p) => p.start <= t && t < p.stop)
        if (!prog) return undefined
        if (isKidsMode && !isProgrammeKidSafe(prog)) return undefined
        return c.sourceId === null ? prog : projectListing(c, prog)
      },
      nextProgramme: (c: Channel, t: number): Programme | undefined => {
        if (c.sourceId === null) {
          const next = demoNext(c, t)
          return isKidsMode && next && !isProgrammeKidSafe(next) ? undefined : next
        }
        const day = startOfDay(t)
        const startsLater = (p: Programme) => p.start > t
        const found = sourceListings(c, day).find(startsLater) ?? sourceListings(c, addDays(day, 1)).find(startsLater)
        if (!found) return undefined
        if (isKidsMode && !isProgrammeKidSafe(found)) return undefined
        return projectListing(c, found)
      },
      /** Why a playlist channel has guide data or not; `undefined` for demo channels. */
      guideMatch: (c: Channel): GuideMatch | undefined => channelMatch(c),
      /** False while a day's programmes are still being fetched. */
      guideDayLoaded: (day: number) => !guides.some(g => g.summary) || days.has(day) || clientSync.status === 'connected',
      guideDayFailed: (day: number, c: Channel) => {
        const failed = epg.failed.get(day)
        return !!failed && (c.memberIds ?? [c.id]).some((id) => failed.has(id) && ['matched', 'no-data'].includes(matches.get(id)?.state ?? ''))
      },
      guideWindowReadiness: (day: number, c: Channel): GuideWindowReadiness => {
        if (c.sourceId === null) return 'ready'
        if (c.sourceId === 'kinora-server') return listed(c, day).length > 0 ? 'ready' : 'unavailable'
        if (!inNativeShell()) return 'unavailable'
        const members = c.memberIds ?? [c.id]
        const checked = epg.observed.get(day)
        const failed = epg.failed.get(day)
        const incomplete = epg.incomplete.get(day)
        if (members.some((id) => failed?.has(id) || incomplete?.has(id))) return 'failed'
        let covered = false
        for (const id of members) {
          const member = allChannelsById.get(id)
          if (!member) continue
          // A checked member already has the exact current day receipt;
          // scope is needed only for an unchecked member's loading label.
          // Avoid rebuilding guide candidate arrays for every ready card on
          // both current/next lookups during unrelated batch publications.
          if (checked?.has(id)) {
            if (days.get(day)?.has(id)) covered = true
            continue
          }
          const scope = guideScope(member)
          if (scope.importing || scope.pendingCacheIds.some((guide) => restoringGuideIds.has(guide)) || scope.owners.length > 0) return 'loading'
        }
        return covered ? 'ready' : 'unavailable'
      },
      requestGuideDay,
      requestGuideWindow,
      guideAuthorityEpoch,
      isRestoringGuide: (guide: GuideSource) => guide.status === 'saved' && !guide.summary && restoringGuideIds.has(guide.id),
      guideMemberOwner: (id: string): object | undefined => bindings.get(id),
      retainGuideDays: requested.retainDays,
    }
  }, [allChannelsById, bindings, clientEpgByChannel, clientSync.status, days, epg.failed, epg.incomplete, epg.observed, guideScope, isKidsMode, matches, guides, requestGuideDay, requestGuideWindow, guideAuthorityEpoch, requested, restoringGuideIds])
  const playlistActions = useMemo(() => {
    return {
      addPlaylist: (input: { name: string; origin: PlaylistSource['origin']; url: string | null; label: string }, report: PlaylistReport) => {
        forbidStaleSourceEdit()
        const id = `pl-${Date.now().toString(36)}-${(++lastOp.current).toString(36)}`
        setPlaylists((l) => [...l, createSource(id, input, report, Date.now())])
        setGuides((l) => includePlaylistsInGuides(l, [id]))
        return id
      },
      refreshPlaylist: (source: PlaylistSource, observe?: PlaylistImportObserver, callerCurrent:()=>boolean=()=>true): Promise<PlaylistImportOutcome> => {
        if (!source.url) return Promise.resolve({ ok: false, error: 'This playlist has no address to refresh.' })
        const sourceCurrent=()=>playlistAuthority.current.some(row=>row.id===source.id&&row.addedAt===source.addedAt&&row.url===source.url&&row.label===source.label)
        const current=()=>callerCurrent()&&canWriteProfileOwner()&&sourceCurrent()&&callerCurrent()&&canWriteProfileOwner()&&sourceCurrent()&&callerCurrent()
        if(!current())return Promise.resolve(playlistImportIgnored)
        if (source.label === 'Stalker Portal') return refreshStalker(source.id,observe,current)
        return runOwnedPlaylistImport(source.id, (_current,operationId) => operationId?fetchPlaylist(source.url??'',operationId):fetchPlaylist(source.url??''), observe,{current,nativeCancelable:true})
      },
      cancelRefreshPlaylist: async (id: string, op: number, callerCurrent:()=>boolean=()=>true):Promise<'requested'|'retired'|'unavailable'> => {
        if(!callerCurrent()||!canWriteProfileOwner()||!callerCurrent()||!playlistAuthority.current.some(row=>row.id===id&&row.op===op&&row.status==='importing'))return 'unavailable'
        const request=playlistRefreshOps.current.get(id)
        if(request?.op===op){
          if(request.requested)return 'requested'
          request.requested=true
          const accepted=await cancelSetupFetch(request.operationId)
          if(!accepted&&playlistRefreshOps.current.get(id)===request)request.requested=false
          // Acknowledging this intent is not the original IPC's Cancelled
          // receipt. Keep its owner active and await the typed terminal.
          return accepted?'requested':'unavailable'
        }
        const retiredOp = playlistImportOwners.current.cancel(id, op)
        if (retiredOp === null) return 'unavailable'
        const nextOp = ++lastOp.current
        setPlaylists((l) => cancelImport(l, id, retiredOp, 'Refresh update stopped', nextOp))
        return 'retired'
      },
      reimportPlaylist: (id: string, file: File) => runOwnedPlaylistImport(id, () => {
        setPlaylists((l) => l.map((s) => (s.id === id ? { ...s, label: fileLabel(file.name) } : s)))
        return readPlaylistFile(file)
      }),
      removePlaylist: (id: string): Promise<SourceRemovalResult> => {
        if(sourceRestoreGate.current)return Promise.resolve('failed')
        if (!playlists.some((source) => source.id === id) || pendingSourceRemoval.current) return Promise.resolve('failed')
        if (!inNativeShell()) {
          applyPlaylistRemoval.current(id, null)
          return Promise.resolve('session')
        }
        return queueSourceRemoval({ kind: 'playlist', id, actorId: profileId })
      },
    }
  }, [playlists, profileId, queueSourceRemoval, runOwnedPlaylistImport,refreshStalker,canWriteProfileOwner])

  // The acknowledgement (or explicitly session-only browser removal) applies
  // to the latest live lists, including unrelated edits made during the save.
  applyPlaylistRemoval.current = (id, actorId) => {
    playlistImportOwners.current.cancel(id)
    if (actorId) {
      // A confirmed source removal supersedes all outstanding saved-list receipts
      // of its current real-library owner, even if the old membership was absent.
      if (actorId === profileId && !demoActive) {
        membershipUndos.current.clear()
        collectionWriteSnapshot.current = null
      }
      const target = playlists.find((source) => source.id === id)
      if (target?.label === 'Stalker Portal') retireOwnedStalkerVod(target.id)
      const remaining = playlists.filter((source) => source.id !== id)
      const remainingRaw = activeChannels(remaining, demoActive ? demoChannels : [])
      const remainingSources = [
        ...remaining.map((source) => ({ id: source.id, name: source.name, origin: source.origin })),
        ...xtreamSources.map((source) => ({ id: source.id, name: source.name, origin: 'xtream' })),
      ]
      const remainingCombined = combineChannels(remainingRaw, remainingSources, matches)
      const remap = new Map<string, string>()
      for (const channel of rawChannels) {
        const members = channel.memberIds ?? [channel.id]
        const survivor = remainingCombined.find((candidate) => (candidate.memberIds ?? [candidate.id]).some((member) => members.includes(member)))
        if (!survivor) continue
        for (const member of members) if (member.startsWith(`${id}~`)) remap.set(member, survivor.id)
        if (channel.id.startsWith(`${id}~`)) remap.set(channel.id, survivor.id)
      }
      if (liveProfileIds.current.has(actorId)) {
        const before = loadProfileLibrary(actorId)
        const activeActor = realLibraryOwner.current.owner.profileId === actorId
        const held = realLibraryOwner.current.receipt
        // Inactive actor cleanup has its own fresh exact receipt; active
        // owner must also still match the state we have published.
        if (before.status === 'ready' && (!activeActor || sameProfileLibraryReceipt(held,before))) {
          const result = writeProfileLibrary(localStorage,before,dropSourceRefs(before.value,id,remap))
          if (activeActor) {
            realLibraryOwner.current.receipt = result.receipt
            setRealLibState(result.receipt)
          }
        } else if (activeActor) {
          const unavailable:ProfileLibraryRead = {status:'unavailable',profileId:actorId}
          realLibraryOwner.current.receipt = unavailable
          setRealLibState(unavailable)
        }
      }
    }
    setPlaylists((current) => removeSource(current, id))
    setGuides((current) => current.map((guide) => guide.playlists.includes(id) ? { ...guide, playlists: guide.playlists.filter((playlist) => playlist !== id) } : guide))
    setMappings((current) => current.filter((mapping) => !mapping.channel.startsWith(`${id}~`)))
  }
  const xtreamActions = useMemo(() => {
    const replaceCatalogue = (sourceId: string, catalogue: XtreamCatalogue, enabled?: boolean, updateMetadata=true) => {
      advanceXtreamDetailOwner(sourceId, enabled ?? xtreamDetailOwners.current.get(sourceId)?.enabled ?? true, enabled !== undefined)
      setKnownProviderCatalogues((current) => current.has(sourceId) ? current : new Set([...current, sourceId]))
      const withSource = (items: XtreamEntry[], kind: XtreamTitle['kind']): XtreamTitle[] => {
        const seen = new Set<string | number>()
        const list: XtreamTitle[] = []
        for (const item of items) {
          if (!seen.has(item.id)) {
            seen.add(item.id)
            list.push({ ...item, sourceId, kind })
          }
        }
        return list
      }
      const liveWithSource = (catalogue.liveStreams ?? []).map((s) => ({ ...s, sourceId }))
      const liveCatsWithSource = (catalogue.liveCategories ?? []).map((c) => ({ ...c, sourceId }))
      const vodCatsWithSource = (catalogue.vodCategories ?? []).map((c) => ({ ...c, sourceId }))
      const seriesCatsWithSource = (catalogue.seriesCategories ?? []).map((c) => ({ ...c, sourceId }))

      setXtreamCatalogue((current) => ({
        movies: [...current.movies.filter((item) => item.sourceId !== sourceId), ...withSource(catalogue.movies, 'movie')],
        series: [...current.series.filter((item) => item.sourceId !== sourceId), ...withSource(catalogue.series, 'series')],
        liveStreams: [...current.liveStreams.filter((item) => item.sourceId !== sourceId), ...liveWithSource],
        liveCategories: [...current.liveCategories.filter((item) => item.sourceId !== sourceId), ...liveCatsWithSource],
        vodCategories: [...current.vodCategories.filter((item) => item.sourceId !== sourceId), ...vodCatsWithSource],
        seriesCategories: [...current.seriesCategories.filter((item) => item.sourceId !== sourceId), ...seriesCatsWithSource],
      }))

      if(updateMetadata)setXtreamSources((current) => current.map((source) => source.id === sourceId
        ? {
            ...source,
            connected: true,
            connectionUnknown: false,
            lastSuccess: Date.now(),
            movies: catalogue.movies.length,
            series: catalogue.series.length,
            liveChannels: catalogue.liveStreams?.length ?? 0,
            hasLive: Boolean(catalogue.capabilities?.hasLive ?? (catalogue.liveStreams?.length ?? 0) > 0),
            hasVod: Boolean(catalogue.capabilities?.hasVod ?? catalogue.movies.length > 0),
            hasSeries: Boolean(catalogue.capabilities?.hasSeries ?? catalogue.series.length > 0),
            hasEpg: Boolean(catalogue.capabilities?.hasEpg),
            hasCatchup: Boolean(catalogue.capabilities?.hasCatchup),
            status: catalogue.userInfo?.status ?? source.status,
            expDate: catalogue.userInfo?.expDate ?? source.expDate,
            capabilities: catalogue.capabilities ?? source.capabilities,
            userInfo: catalogue.userInfo ?? source.userInfo,
            serverInfo: catalogue.serverInfo ?? source.serverInfo,
          }
        : source))
    }
    return {
      addXtreamSource: (source: XtreamSource, catalogue: XtreamCatalogue) => {
        forbidStaleSourceEdit()
        setXtreamSources((current) => [...current.filter((saved) => saved.id !== source.id), source])
        replaceCatalogue(source.id, catalogue, source.enabled !== false)
      },
      commitXtreamSource: async (sourceId:string,token:string,name:string,isCurrent:(phase:'admit'|'feedback')=>boolean)=>{
        if(!inNativeShell()||isKidsMode||!canSave.current||
            sourceRestoreGate.current||pendingSourceRemoval.current||pendingSetupPlaylistSave.current||
            xtreamMutationPending.current.has(sourceId)||!canWriteProfileOwner()||!isCurrent('admit')||
            sourceRestoreGate.current||pendingSourceRemoval.current||pendingSetupPlaylistSave.current||xtreamMutationPending.current.has(sourceId))throw new Error('Saved sources are busy or unavailable. Review the provider again.')
        const lease=acquireSavedSourceWriteLease()
        if(!lease)throw new Error('The saved-source writer is busy. Review the provider again.')
        if(!beginXtreamMutation(sourceId)){lease.release();throw new Error('The provider changed before it could be saved.')}
        sourceRestoreGate.current=true
        let invoked=false,retainGate=false
        try{
          await Promise.all([lease.ready,...sourceWrites.current])
          if(!canWriteProfileOwner()||!isCurrent('admit')||!canWriteProfileOwner()||!isCurrent('admit'))throw new Error('The active profile or setup changed. Review the provider again.')
          invoked=true
          const receipt=await commitPreparedXtreamSource(sourceId,token,name,lease)
          const {source,catalogue}=receipt
          const row:XtreamSource={...source,connected:true,connectionUnknown:false,server:null,
            capabilities:catalogue.capabilities??null,userInfo:catalogue.userInfo??null,serverInfo:catalogue.serverInfo??null}
          // Publish the exact durable native row and its matching catalogue
          // as one React commit before releasing the ordinary source writer.
          flushSync(()=>{
            setXtreamSources(current=>current.some(saved=>saved.id===sourceId)?
              current.map(saved=>saved.id===sourceId?row:saved):[...current,row])
            replaceCatalogue(sourceId,catalogue,source.enabled!==false,false)
          })
          return {...receipt,ownerCurrent:canWriteProfileOwner()&&isCurrent('feedback')}
        }catch(error){
          const safelyRefused=Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='cancelled')
          if(invoked&&!safelyRefused){
            // A lost IPC receipt or native recovery journal can follow a real
            // commit. Reconcile only after restart; never replay a stale UI
            // snapshot over a possibly changed provider credential vault.
            retainGate=true
            sourceRestoreNativeLease.current=lease
            setSourceRestartRequired('The provider save could not be verified. Restart Kinora to recover the exact saved provider before editing.')
          }
          throw error
        }finally{
          endXtreamMutation(sourceId)
          if(!retainGate){
            lease.release()
            sourceRestoreGate.current=false
            setSourceWriteEpoch(epoch=>epoch+1)
          }
        }
      },
      refreshXtreamSource: async (sourceId: string, onAdmitted?: () => void, callerCurrent:()=>boolean=()=>true): Promise<XtreamRefreshReceipt> => {
        if (sourceRestoreGate.current || !callerCurrent() || !canWriteProfileOwner()) throw new IngestError('busy', 'Saved sources are busy or unavailable.')
        const owner = xtreamDetailOwners.current.get(sourceId)
        if (!owner) throw new IngestError('blocked', 'That provider is no longer available.')
        if (!beginXtreamMutation(sourceId)) throw new IngestError('busy', 'That provider is already being updated.')
        try {
          // A receipt is created only after the shared per-source writer has
          // admitted this operation. A second window/view cannot join it.
          onAdmitted?.()
          // The receipt observer and live registry reads can synchronously
          // retire the initiating profile or source. The shared writer is
          // not authority for a new IPC after that retirement.
          const exactOwner=()=>!sourceRestoreGate.current&&xtreamDetailOwners.current.get(sourceId)===owner&&canWriteProfileOwner()
          if (!callerCurrent() || !exactOwner() || !callerCurrent() || !exactOwner() || !callerCurrent()) {
            throw new IngestError('busy', 'Provider refresh was not submitted because its originating owner changed.')
          }
          const catalogue = await refreshXtream(sourceId)
          if (xtreamDetailOwners.current.get(sourceId) !== owner) throw new IngestError('internal', 'The provider changed before its refresh completed.')
          if (!catalogue || !validXtreamPublication(catalogue.playbackPublication)) throw new IngestError('internal', 'Current provider publication unavailable.')
          const publication = catalogue.playbackPublication
          const entries = [...catalogue.movies, ...catalogue.series, ...(catalogue.liveStreams ?? [])]
          if (entries.some(item => item.playbackPublication !== publication)) throw new IngestError('internal', 'Current provider publication unavailable.')
          // Publish the exact current provider revision and catalogue together
          // before any initiating task is allowed to report completion.
          flushSync(() => replaceCatalogue(sourceId, catalogue))
          const current = xtreamDetailOwners.current.get(sourceId)
          const rendered = renderedXtream.current
          const row = rendered.sources.find(source => source.id === sourceId)
          const ids = (items: { id: string }[]) => [...new Set(items.map(item => item.id))]
          const sameEntries = (actual: { sourceId: string; id: string; playbackPublication?: string }[], expected: { id: string }[], deduplicate = true) => {
            const own = actual.filter(item => item.sourceId === sourceId)
            return own.every(item => item.playbackPublication === publication) && JSON.stringify(own.map(item => item.id)) === JSON.stringify(deduplicate ? ids(expected) : expected.map(item => item.id))
          }
          if (!current || current.lineage !== owner.lineage || rendered.revisions[sourceId] !== current.revision || !row ||
              row.movies !== catalogue.movies.length || row.series !== catalogue.series.length || row.liveChannels !== (catalogue.liveStreams?.length ?? 0) ||
              !sameEntries(rendered.catalogue.movies, catalogue.movies) || !sameEntries(rendered.catalogue.series, catalogue.series) ||
              !sameEntries(rendered.catalogue.liveStreams, catalogue.liveStreams ?? [], false))
            throw new IngestError('internal', 'The refreshed provider publication could not be confirmed.')
          return { sourceId, publication, revision: current.revision }
        } finally { endXtreamMutation(sourceId) }
      },
      toggleXtreamSource: (sourceId: string, enabled?: boolean) => {
        forbidStaleSourceEdit()
        const owner = xtreamDetailOwners.current.get(sourceId)
        if (!owner) return
        const next = enabled ?? !owner.enabled
        if (next !== owner.enabled) advanceXtreamDetailOwner(sourceId, next)
        setXtreamSources((current) => current.map((s) => s.id === sourceId ? { ...s, enabled: next } : s))
      },
      loadXtreamSeries: async (sourceId: string, seriesId: string) => {
        const key = `${sourceId}:${seriesId}`
        // Keep the paired-server flow separate from local provider ownership.
        if (sourceId === 'kinora-server') {
          throw new Error('Series episode details are not available from the paired server catalogue.')
        }
        const owner = xtreamDetailOwners.current.get(sourceId)
        if (!owner?.enabled) throw new Error('This provider is disabled or no longer available.')
        const existing = xtreamDetailReads.current.get(key)
        if (existing?.owner === owner) {
          const details = await existing.promise
          if (xtreamDetailOwners.current.get(sourceId) !== owner) throw new Error('The provider changed before its episodes were loaded.')
          return details
        }
        const promise = (async () => {
          const details = await loadXtreamSeries(sourceId, seriesId)
          if (xtreamDetailOwners.current.get(sourceId) !== owner) throw new Error('The provider changed before its episodes were loaded.')
          if (!details) throw new Error('Connect to this provider in the Kinora desktop app to load episodes.')
          // The state updater may run after another source lifecycle operation.
          setXtreamSeriesDetails(current => xtreamDetailOwners.current.get(sourceId) === owner
            ? { ...current, [key]: details } : current)
          return details
        })()
        const receipt = { owner, promise }
        xtreamDetailReads.current.set(key, receipt)
        try {
          const details = await promise
          if (xtreamDetailOwners.current.get(sourceId) !== owner) throw new Error('The provider changed before its episodes were loaded.')
          return details
        } finally {
          if (xtreamDetailReads.current.get(key) === receipt) xtreamDetailReads.current.delete(key)
        }
      },
      loadXtreamVodDetails: async (sourceId: string, vodId: string) => {
        return loadXtreamVodDetails(sourceId, vodId)
      },
      loadXtreamEpg: async (sourceId: string, streamId: string) => {
        return loadXtreamEpg(sourceId, streamId)
      },
      // The confirmation dialog owns the exact current provider incarnation,
      // not a reusable ID or a row looked up again when Remove is clicked.
      captureXtreamRemovalOwner: (sourceId:string):(()=>boolean)|null=>{
        const owner=xtreamDetailOwners.current.get(sourceId)
        const selected=renderedXtream.current.sources.find(row=>row.id===sourceId)
        if(!owner||!selected||isKidsMode||!canWriteProfileOwner()||sourceRestoreGate.current||xtreamMutationPending.current.has(sourceId))return null
        const expected=savedXtreamRow(selected)
        return ()=>{
          const current=renderedXtream.current.sources.find(row=>row.id===sourceId)
          return Boolean(current&&canWriteProfileOwner()&&xtreamDetailOwners.current.get(sourceId)===owner&&
            sameSavedXtreamRow(expected,savedXtreamRow(current)))
        }
      },
      removeXtreamSource: async (sourceId: string, callerCurrent:()=>boolean=()=>true): Promise<XtreamRemovalResult> => {
        const owner = xtreamDetailOwners.current.get(sourceId)
        const current=()=>callerCurrent()&&canWriteProfileOwner()&&callerCurrent()&&xtreamDetailOwners.current.get(sourceId)===owner
        const selected=renderedXtream.current.sources.find(row=>row.id===sourceId)
        if(!owner||!selected||isKidsMode||!current()||sourceRestoreGate.current||xtreamMutationPending.current.has(sourceId))return 'failed'
        const publish=()=>{
          advanceXtreamDetailOwner(sourceId,null)
          setXtreamSources(rows=>rows.filter(row=>row.id!==sourceId))
          setXtreamCatalogue(rows=>({
            movies:rows.movies.filter(row=>row.sourceId!==sourceId),
            series:rows.series.filter(row=>row.sourceId!==sourceId),
            liveStreams:rows.liveStreams.filter(row=>row.sourceId!==sourceId),
            liveCategories:rows.liveCategories.filter(row=>row.sourceId!==sourceId),
            vodCategories:rows.vodCategories.filter(row=>row.sourceId!==sourceId),
            seriesCategories:rows.seriesCategories.filter(row=>row.sourceId!==sourceId),
          }))
        }
        // Browser previews own no native provider configuration or vault.
        // Hiding this session's fixture is not a durable removal.
        if(!inNativeShell()){publish();return 'session-only'}
        if(!canSave.current||pendingSourceRemoval.current||pendingSetupPlaylistSave.current||
          playlistImportOwners.current.isBusy()||[...guideImportOwners.current.values()].some(row=>row.running)||
          xtreamMutationPending.current.size||isRefreshingRef.current)return 'failed'
        const lease=acquireSavedSourceWriteLease()
        if(!lease)return 'failed'
        if(!beginXtreamMutation(sourceId)){lease.release();return 'failed'}
        sourceRestoreGate.current=true
        let retainGate=false, invoked=false
        const uncertain=(cleanupPending=false):XtreamRemovalResult=>{
          retainGate=true
          sourceRestoreNativeLease.current=lease
          setStorageNotice('save-failed')
          setSourceRestartRequired(cleanupPending
            ?'Provider removal was saved, but cached file cleanup remains pending. Restore storage access and restart Kinora to retry cleanup.'
            :'Provider removal could not be verified. Restart Kinora to recover the saved provider and credentials before editing.')
          return cleanupPending?'cleanup-pending':'uncertain'
        }
        try{
          await lease.ready
          await Promise.allSettled([...sourceWrites.current])
          if(!current())return 'failed'
          const view=renderedSourceDocument.current
          const observed=await loadSources({receiptOnly:true,sourceOperation:true})
          const expected=observed&&!observed.notice?sourceAddPreimage(view,observed):null
          const row=expected?.xtreamSources?.find(item=>item.id===sourceId)
          if(!current()||!expected||!row||!sameSourceDocument(view,renderedSourceDocument.current))return 'failed'
          if(!sameSavedXtreamRow(row,savedXtreamRow(selected)))return 'failed'
          const next:SavedState={...expected,xtreamSources:expected.xtreamSources!.filter(item=>item.id!==sourceId)}
          if(!current())return 'failed'
          invoked=true
          let receipt: Awaited<ReturnType<typeof disconnectXtream>>
          try{
            receipt=await disconnectXtream(sourceId,row,lease)
          }catch(error){
            if(error instanceof IngestError&&error.code==='cancelled'){
              const before=await loadSources({receiptOnly:true,sourceOperation:true})
              if(before&&!before.notice&&sameSourceDocument(before,expected))return 'failed'
            }
            return uncertain()
          }
          // Native has verified both ordered row removal and exact encrypted
          // vault receipt before reporting pending cleanup. A durable journal
          // now owns recovery and refuses ordinary source read/write access.
          // Do not retry the deletion, replay state, or claim cleanup success.
          if(receipt.sourceId!==sourceId)return uncertain()
          if(receipt.cacheCleanupPending)return uncertain(true)
          const readback=await loadSources({receiptOnly:true,sourceOperation:true})
          if(!readback||readback.notice||!sameSourceDocument(readback,next)||
            xtreamDetailOwners.current.get(sourceId)!==owner||!sameSourceDocument(view,renderedSourceDocument.current))return uncertain()
          acknowledgedSources.current=sourceDocument(next)
          const rendererNext={...view,xtreamSources:view.xtreamSources!.filter(item=>item.id!==sourceId)}
          lastSaved.current=fingerprintJson(JSON.stringify(rendererNext))
          // The confirmed device configuration is shared. Publish even if
          // the initiating profile retired; only its UI acknowledgement is suppressed.
          flushSync(publish)
          setStorageNotice(notice=>notice==='save-failed'?null:notice)
          return 'saved'
        }catch{
          return invoked?uncertain():'failed'
        }finally{
          endXtreamMutation(sourceId)
          if(!retainGate){
            lease.release()
            sourceRestoreGate.current=false
            setSourceWriteEpoch(epoch=>epoch+1)
          }
        }
      },
    }
  }, [advanceXtreamDetailOwner,isKidsMode,canWriteProfileOwner,beginXtreamMutation,endXtreamMutation])

  const guideActions = useMemo(() => {
    return {
      // New guides are admitted only through the checked Add Source receipt.
      /** Ignored while the guide is already updating, so refreshes never pile up. */
      refreshGuide: (g: GuideSource, onAdmitted?:()=>void, callerCurrent:()=>boolean=()=>true): Promise<GuideImportOutcome> => {
        const owner=guides.find(row=>row.id===g.id&&row.addedAt===g.addedAt&&row.origin===g.origin&&row.url===g.url)
        const current=()=>callerCurrent()&&canWriteProfileOwner()&&callerCurrent()&&canWriteProfileOwner()&&callerCurrent()
        const url=owner?.url
        return !url||!current() ? Promise.resolve({kind:'ignored'}) : runOwnedGuideImport(g.id, () => fetchGuide(g.id,url,undefined,g.addedAt),false,undefined,{current,onAdmitted:()=>onAdmitted?.()})
      },
      reimportGuide: (id: string, file: File, onAdmitted?:()=>void, callerCurrent:()=>boolean=()=>true) => {
        const owner=guides.find(guide=>guide.id===id&&guide.origin==='file')
        const current=()=>callerCurrent()&&canWriteProfileOwner()&&callerCurrent()&&canWriteProfileOwner()&&callerCurrent()
        return owner&&current() ? runOwnedGuideImport(id, admitted=>readGuideFile(id,file,owner.addedAt,admitted),false,fileLabel(file.name),{current,onAdmitted:()=>onAdmitted?.(),priorStatus:owner.status}) : Promise.resolve({kind:'ignored'} as GuideImportOutcome)
      },
      removeGuide: (id: string): Promise<SourceRemovalResult> => {
        if(sourceRestoreGate.current)return Promise.resolve('failed')
        if (!guides.some((guide) => guide.id === id) || pendingSourceRemoval.current) return Promise.resolve('failed')
        if (!inNativeShell()) {
          guideImportOwners.current.delete(id)
          setGuides((current) => current.filter((guide) => guide.id !== id))
          setMappings((current) => current.filter((mapping) => mapping.guide !== id))
          return Promise.resolve('session')
        }
        return queueSourceRemoval({ kind: 'guide', id })
      },
      setGuidePlaylists: (id: string, playlists: string[]) => { forbidStaleSourceEdit(); setGuides((l) => l.map((g) => (g.id === id ? { ...g, playlists } : g))) },
      setMapping: (channel: string, guide: string, xmltvId: string) => {
        forbidStaleSourceEdit()
        const target = findChannel(channel)
        const members = target?.memberIds ?? [channel]
        setMappings((l) => [
          ...l.filter((m) => !members.includes(m.channel)),
          ...members.map((member) => ({ channel: member, guide, xmltvId })),
        ])
      },
      clearMapping: (channel: string) => {
        forbidStaleSourceEdit()
        const target = findChannel(channel)
        const members = target?.memberIds ?? [channel]
        setMappings((l) => l.filter((m) => !members.includes(m.channel)))
      },
    }
  }, [findChannel, guides, queueSourceRemoval, runOwnedGuideImport,canWriteProfileOwner])

  // The same eligibility owns both the bulk operation and its visible status. File
  // imports, sample data and disabled/unconnected providers are not refreshed here.
  const bulkRefreshSources = useMemo(() => ({
    playlists: playlists.filter((p) => p.origin === 'url' && Boolean(p.url)),
    guides: guides.filter((g) => g.origin === 'url' && Boolean(g.url)),
    providers: xtreamSources.filter((x) => x.enabled !== false && x.connected),
  }), [playlists, guides, xtreamSources])
  const bulkRefreshEligibleCount = bulkRefreshSources.playlists.length + bulkRefreshSources.guides.length + bulkRefreshSources.providers.length

  // Scheduled source & guide refresh with backoff (Finding 18).
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem('kinora.refresh.last_at.v1')
      const time = Number(saved)
      return Number.isFinite(time) && time > 0 ? time : null
    } catch {
      return null
    }
  })
  const [nextRefreshScheduledAt, setNextRefreshScheduledAt] = useState<number | null>(null)
  const [isRefreshingAll, setIsRefreshingAll] = useState(false)
  const [backoffAttempt, setBackoffAttempt] = useState(0)
  const [refreshScheduleRevision, setRefreshScheduleRevision] = useState(0)
  const refreshTimerRef = useRef<number>(0)
  const isRefreshingRef = useRef(false)
  const refreshGeneration = useRef(0)

  const cancelRefreshAll = useCallback(() => {
    if (refreshTimerRef.current) {
      window.clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = 0
    }
    refreshGeneration.current++
    // Stop the batch from admitting further requests. Its already admitted
    // request (and unrelated independent source operations) may still finish;
    // this is not a native cancellation or permission to erase their results.
    setIsRefreshingAll(false)
    isRefreshingRef.current = false
    setRefreshScheduleRevision((revision) => revision + 1)
  }, [])

  const refreshAllSources = useCallback(async () => {
    if (sourceRestoreGate.current || isRefreshingRef.current) {
      // A scheduled callback can arrive while restore or another refresh owns
      // the slot. Re-arm from the current clock instead of leaving a spent
      // deadline on screen and silently losing automatic refresh.
      setRefreshScheduleRevision((revision) => revision + 1)
      return
    }
    if (bulkRefreshEligibleCount === 0) return
    isRefreshingRef.current = true
    const generation = ++refreshGeneration.current
    const isCurrent = () => refreshGeneration.current === generation
    setIsRefreshingAll(true)

    let anyErrors = false
    let anyAttempt = false
    try {
      for (const p of bulkRefreshSources.playlists) {
        if (!isCurrent()) break
        try {
          const result = await playlistActions.refreshPlaylist(p)
          if (result.ok || (!result.superseded&&!result.ignored)) {
            anyAttempt = true
            if (!result.ok) anyErrors = true
          }
        } catch {
          anyAttempt = true
          anyErrors = true
        }
      }

      for (const g of bulkRefreshSources.guides) {
        if (!isCurrent()) break
        try {
          const result = await guideActions.refreshGuide(g)
          if (result.kind === 'applied' || result.kind === 'failed') anyAttempt = true
          if (result.kind === 'failed') anyErrors = true
        } catch {
          anyAttempt = true
          anyErrors = true
        }
      }

      for (const x of bulkRefreshSources.providers) {
        if (!isCurrent()) break
        anyAttempt = true
        try {
          await xtreamActions.refreshXtreamSource(x.id)
        } catch {
          anyErrors = true
        }
      }

      if (isCurrent() && anyAttempt) {
        const now = Date.now()
        setLastRefreshedAt(now)
        try {
          localStorage.setItem('kinora.refresh.last_at.v1', String(now))
        } catch {}

        if (anyErrors) {
          setBackoffAttempt((prev) => prev + 1)
        } else {
          setBackoffAttempt(0)
        }
      } else if (isCurrent() && prefs.refreshSchedule !== 'manual') {
        // Every candidate was already owned elsewhere. Retry on backoff without
        // creating a synthetic last-attempt time or leaving a spent timer on screen.
        setBackoffAttempt((prev) => prev + 1)
      }
    } finally {
      if (isCurrent()) {
        isRefreshingRef.current = false
        setIsRefreshingAll(false)
      }
    }
  }, [bulkRefreshSources, bulkRefreshEligibleCount, playlistActions, guideActions, xtreamActions, prefs.refreshSchedule])

  useEffect(() => {
    if (refreshTimerRef.current) {
      window.clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = 0
    }

    const intervalMs = SCHEDULE_MS[prefs.refreshSchedule]
    if (intervalMs === null || bulkRefreshEligibleCount === 0) {
      setNextRefreshScheduledAt(null)
      return
    }

    const now = Date.now()
    let delayMs: number

    if (backoffAttempt > 0) {
      delayMs = Math.min(3600 * 1000, 5 * 60 * 1000 * Math.pow(2, backoffAttempt - 1))
    } else {
      const targetTime = (lastRefreshedAt ?? 0) + intervalMs
      delayMs = Math.max(5000, targetTime - now)
    }

    setNextRefreshScheduledAt(now + delayMs)

    refreshTimerRef.current = window.setTimeout(() => {
      void refreshAllSources()
    }, delayMs)

    return () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current)
        refreshTimerRef.current = 0
      }
    }
  }, [prefs.refreshSchedule, lastRefreshedAt, backoffAttempt, bulkRefreshEligibleCount, refreshAllSources, refreshScheduleRevision])

  const keepHistory = prefs.keepHistory
  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs((p) => ({ ...p, [key]: value })), [setPrefs])

  const setViewMode = useCallback((mode?: Prefs['viewMode']) => setPrefs((current) => prefsForViewMode(current, mode)), [setPrefs])

  const persistCheckedProfilePrefs = useCallback((value: Prefs | ((previous: Prefs) => Prefs), lease?: ProfileRestoreLease) =>
    writeCheckedProfilePrefs(value, lease) === 'saved', [writeCheckedProfilePrefs])

  // Sample actions are synchronous local edits. Publish only after verifying
  // the exact write, without overwriting a newer snapshot from another view.
  const saveSamples = useCallback((sources: Source[]) => {
    if (!demoActive || !canPublishProfileRestore() || src.raw === undefined) return false
    try {
      if (localStorage.getItem(sampleSourcesKey) !== src.raw) return false
      const raw = JSON.stringify({ sources })
      localStorage.setItem(sampleSourcesKey, raw)
      if (localStorage.getItem(sampleSourcesKey) !== raw || !canPublishProfileRestore()) return false
      setSrc({ raw, sources })
      return true
    } catch { return false }
  }, [demoActive, canPublishProfileRestore, src.raw])

  const actions = useMemo(() => ({
    toggleFavourite: (ref: Ref, action: 'add' | 'remove' | 'toggle' = 'toggle') =>
      setSavedMembershipChecked('favourites', ref, action === 'toggle' ? 'toggle' : action === 'add'),
    toggleWatchlist: (ref: Ref, action: 'add' | 'remove' | 'toggle' = 'toggle') =>
      setSavedMembershipChecked('watchlist', ref, action === 'toggle' ? 'toggle' : action === 'add'),
    setWatched: (refs: Ref[], watched: boolean) => {
      const saved = setLibrary((l) => {
        const rest = l.watched.filter((r) => !refs.includes(r))
        const progress = { ...l.progress }
        if (watched) for (const r of refs) delete progress[r]
        return { ...l, watched: watched ? [...refs, ...rest] : rest, progress }
      })
      if (!saved) return false
      if (watched && !demoActive && clientSync.status === 'connected') {
        for (const r of refs) {
          void clientSync.toggleLibraryItem('mark_watched', String(r))
        }
      }
      return true
    },
    migrateCurrentCatchup: (previous:string,receipt:CatchupOwnerReceipt):'unchanged'|'migrated'|'collision'|'refused'|'storage' => {
      // Only the active real profile's checked writer may migrate. Paired
      // synchronization has no atomic key-rename protocol: leave those rows intact.
      if(demoActive||clientSync.status==='connected'||!canMutateLibrary())return 'storage'
      let status:'unchanged'|'migrated'|'collision'|'refused'='refused'
      const saved=setLibrary(current=>{
        const migrated=migrateCurrentCatchupIdentity(current,previous,receipt)
        status=migrated.status
        return migrated.value
      })
      return saved?status:'storage'
    },
    setProgress: (ref: Ref, pos: number, dur: number) => {
      if (!setLibrary((l) => ({ ...l, progress: { ...l.progress, [ref]: { pos, dur, at: Date.now() } } }))) return false
      resumeUndos.current.delete(ref)
      if (!demoActive && clientSync.status === 'connected') {
        void clientSync.syncWatchProgress(String(ref), String(ref), pos, dur)
      }
      return true
    },
    removeProgress: (ref: Ref) => {
      const saved = setLibrary((l) => {
        const progress = { ...l.progress }
        delete progress[ref]
        return { ...l, progress }
      })
      if (!saved) return false
      if (!demoActive && clientSync.status === 'connected') {
        void clientSync.removeWatchProgress(String(ref))
      }
      return true
    },
    restoreProgress: (ref: Ref, p: Progress) =>
      setLibrary((l) => ({ ...l, progress: { ...l.progress, [ref]: p } })),
    recordView: (ref: Ref) => {
      if (!keepHistory) return false
      return setLibrary((l) => (l.history[0]?.ref === ref ? l : { ...l, history: [{ ref, at: Date.now() }, ...l.history.filter((h) => h.ref !== ref)].slice(0, 100) }))
    },
    removeHistory: (ref: Ref) => setLibrary((l) => ({ ...l, history: l.history.filter((h) => h.ref !== ref) })),
    restoreHistoryItem: (ref: Ref, at = Date.now()) =>
      setLibrary((l) => {
        if (l.history.some((entry) => entry.ref === ref && entry.at >= at)) return l
        const history = [{ ref, at }, ...l.history.filter((entry) => entry.ref !== ref)]
        history.sort((left, right) => right.at - left.at)
        return { ...l, history: history.slice(0, 100) }
      }),
    createCollection: (name: string, items: Ref[] = [], description = ''): { ok: true; id: string } | { ok: false; reason: 'duplicate' | 'storage' } => {
      if (!canMutateLibrary()) return {ok:false,reason:'storage'}
      const base = collectionWriteBase()
      if (base.collections.some((existing) => existing.name.toLowerCase() === name.toLowerCase())) {
        return { ok: false, reason: 'duplicate' }
      }
      const id = `c-${crypto.randomUUID()}`
      const collection = { id, name, description, items, createdAt: Date.now() }
      if (!persistCollectionChange(base, (current) => ({ ...current, collections: [...current.collections, collection] }))) {
        return { ok: false, reason: 'storage' }
      }
      return { ok: true, id }
    },
    renameCollection: (id: string, name: string, description?: string):
      { ok: true } | { ok: false; reason: 'missing' | 'duplicate' | 'storage' } => {
      if (!canMutateLibrary()) return {ok:false,reason:'storage'}
      const base = collectionWriteBase()
      if (!base.collections.some((existing) => existing.id === id)) return { ok: false, reason: 'missing' }
      if (base.collections.some((existing) => existing.id !== id && existing.name.toLowerCase() === name.toLowerCase())) {
        return { ok: false, reason: 'duplicate' }
      }
      if (!persistCollectionChange(base, (current) => ({
        ...current,
        collections: current.collections.map((collection) => collection.id === id
          ? { ...collection, name, ...(description !== undefined ? { description } : {}) }
          : collection),
      }))) return { ok: false, reason: 'storage' }
      return { ok: true }
    },
    deleteCollection: (id: string): { ok: true } | { ok: false; reason: 'missing' | 'storage' } => {
      if (!canMutateLibrary()) return {ok:false,reason:'storage'}
      const base = collectionWriteBase()
      if (!base.collections.some((collection) => collection.id === id)) return { ok: false, reason: 'missing' }
      if (!persistCollectionChange(base, (current) => ({
        ...current, collections: current.collections.filter((collection) => collection.id !== id),
      }))) return { ok: false, reason: 'storage' }
      return { ok: true }
    },
    setCollectionMembership: (id: string, createdAt: number, ref: Ref, included: boolean): 'saved' | 'unchanged' | 'missing' | 'storage' => {
      const writer = scopedLibraryWriter.current
      if (!canMutateLibrary()) return 'storage'
      if (writer?.owner !== libraryWriteOwner) return 'missing'
      const base = writer.read()
      const owns = (entry: Library['collections'][number]) => entry.id === id && entry.createdAt === createdAt
      const collection = base.collections.find(owns)
      if (!collection) return 'missing'
      if (collection.items.includes(ref) === included) return 'unchanged'
      const update = (state: Library): Library => ({
        ...state, collections: state.collections.map((entry) => {
          if (!owns(entry) || entry.items.includes(ref) === included) return entry
          return { ...entry, items: included ? [...entry.items, ref] : entry.items.filter(item => item !== ref) }
        }),
      })
      if (!writer.write(base, update)) return 'storage'
      // Only a committed membership change supersedes an earlier Undo.
      collectionUndos.current.delete(JSON.stringify([id, ref]))
      return 'saved'
    },
    removeCollectionItem: (id: string, ref: Ref):
      { status: 'saved'; undo: () => 'saved' | 'storage' | 'stale' } | { status: 'missing' | 'storage' } => {
      const writer = scopedLibraryWriter.current
      if (!canMutateLibrary()) return { status: 'storage' }
    if (writer?.owner !== libraryWriteOwner) return { status: 'missing' }
      const base = writer.read()
      const original = base.collections.find((entry) => entry.id === id)
      const index = original?.items.indexOf(ref) ?? -1
      if (!original || index < 0) return { status: 'missing' }
      const previous = original.items[index - 1]
      const following = original.items[index + 1]
      const edit = (state: Library, update: (items: Ref[]) => Ref[]): Library => ({
        ...state, collections: state.collections.map((entry) =>
          entry.id === id && entry.createdAt === original.createdAt
            ? { ...entry, items: update(entry.items) } : entry),
      })
      if (!writer.write(base, (state) => edit(state, (items) => items.filter((item) => item !== ref)))) return { status: 'storage' }
      const key = JSON.stringify([id, ref])
      const receipt = {}
      collectionUndos.current.delete(key)
      collectionUndos.current.set(key, receipt)
      if (collectionUndos.current.size > 100) {
        const oldest = collectionUndos.current.keys().next()
        if (!oldest.done) collectionUndos.current.delete(oldest.value)
      }
      return {
        status: 'saved',
        undo: () => {
          const latest = scopedLibraryWriter.current
          if (latest?.owner !== libraryWriteOwner || collectionUndos.current.get(key) !== receipt) return 'stale'
          const current = latest.read()
          const collection = current.collections.find((entry) => entry.id === id && entry.createdAt === original.createdAt)
          if (!collection || collection.items.includes(ref)) {
            collectionUndos.current.delete(key)
            return 'stale'
          }
          if (!latest.write(current, (state) => edit(state, (items) => {
            if (items.includes(ref)) return items
            const before = following === undefined ? -1 : items.indexOf(following)
            const after = previous === undefined ? -1 : items.indexOf(previous)
            const at = before >= 0 ? before : after >= 0 ? after + 1 : Math.min(index, items.length)
            return [...items.slice(0, at), ref, ...items.slice(at)]
          }))) return 'storage'
          collectionUndos.current.delete(key)
          return 'saved'
        },
      }
    },
    moveCollectionItem: (id: string, from: Ref, to: Ref): 'saved' | 'missing' | 'storage' => {
      if (!canMutateLibrary()) return 'storage'
      const base = collectionWriteBase()
      const collection = base.collections.find((entry) => entry.id === id)
      if (from === to || !collection?.items.includes(from) || !collection.items.includes(to)) return 'missing'
      const reorder = (current: Library): Library => {
        const owner = current.collections.find((entry) => entry.id === id)
        if (!owner) return current
        const items = [...owner.items]
        const fromIndex = items.indexOf(from)
        const toIndex = items.indexOf(to)
        if (fromIndex < 0 || toIndex < 0) return current
        // The two visible cards trade slots. Retain any unavailable titles
        // between them and every other item in the latest saved collection.
        items[fromIndex] = to
        items[toIndex] = from
        return { ...current, collections: current.collections.map((entry) => entry === owner ? { ...owner, items } : entry) }
      }
      return persistCollectionChange(base, reorder) ? 'saved' : 'storage'
    },
    toggleReminder: (programmeId: string) => setLibrary((l) => ({ ...l, reminders: toggleIn(l.reminders, programmeId) })),
    addRecentSearch: (q: string) =>
      setLibrary((l) => ({ ...l, recentSearches: [q, ...l.recentSearches.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 8) })),
    removeRecentSearch: (q: string) => setLibrary((l) => ({ ...l, recentSearches: l.recentSearches.filter((s) => s !== q) })),
    clearRecentSearches: () => {
      if (!canMutateLibrary() || library.recentSearches.length === 0) return null
      const previous = [...library.recentSearches]
      const operation = {}
      recentSearchUndoRef.current = operation
      if (!setLibrary((current) => ({ ...current, recentSearches: [] }))) {recentSearchUndoRef.current=null;return null}

      return () => {
        if (recentSearchUndoRef.current !== operation) return false
        recentSearchUndoRef.current = null
        return setLibrary((current) => {
          if (current.recentSearches.length === 0) return { ...current, recentSearches: previous }
          const newerSearches = new Set(current.recentSearches.map((search) => search.toLowerCase()))
          return {
            ...current,
            recentSearches: [
              ...current.recentSearches,
              ...previous.filter((search) => !newerSearches.has(search.toLowerCase())),
            ].slice(0, 8),
          }
        })
      }
    },
    beginBackupSourceRestore: async (lease:ProfileRestoreLease)=>{
      if(!canPublishProfileRestore(lease)||sourceRestoreGate.current||!restored||!canSave.current||
        pendingSetupPlaylistSave.current||pendingSourceRemoval.current||playlistImportOwners.current.isBusy()||
        [...guideImportOwners.current.values()].some(owner=>owner.running)||xtreamMutationPending.current.size||isRefreshingRef.current)
        return false
      sourceRestoreGate.current=true
      // Entering restoration permanently retires old in-memory station grants,
      // even if the restore later aborts and the same source array survives.
      retireRadioGrants()
      const nativeLease=acquireSavedSourceWriteLease()
      if(!nativeLease){sourceRestoreGate.current=false;return false}
      sourceRestoreNativeLease.current=nativeLease
      try{
        await Promise.all([nativeLease.ready,...sourceWrites.current])
        if(!canPublishProfileRestore(lease))throw Error('Source restoration owner changed.')
        return true
      }catch{
        nativeLease.release();sourceRestoreNativeLease.current=null;sourceRestoreGate.current=false
        return false
      }
    },
    saveBackupSources: async(saved:SavedState,lease:ProfileRestoreLease)=>{
      const nativeLease=sourceRestoreNativeLease.current
      if(!canPublishProfileRestore(lease)||!sourceRestoreGate.current||!nativeLease)throw Error('Source restoration owner changed.')
      await saveSources(saved,nativeLease)
    },
    finishBackupSourceRestore:(attempted:boolean,status:string)=>{
      sourceRestoreNativeLease.current?.release()
      sourceRestoreNativeLease.current=null
      if(attempted){
        // Never let this generation publish pre-restore arrays over the disk.
        canSave.current=false
        setSourceRestartRequired(status)
      }else sourceRestoreGate.current=false
    },
    readBackupPrefsReceipt:(lease:ProfileRestoreLease)=>{
      if(!canPublishProfileRestore(lease))throw Error('Restore preferences owner changed.')
      return localStorage.getItem(profileId==='default'?'kinora.prefs.v2':`kinora.prefs.v2.${profileId}`)
    },
    readBackupLibraryReceipt:(lease?:ProfileRestoreLease)=>{
      if(!backupOwnerCurrent(lease))throw Error('Restore library owner changed.')
      const raw=demoActive ? readSampleForBackup(lease)?.raw : (() => {
        const receipt=readCurrentRealLibrary(lease)
        return receipt?.status==='ready' ? receipt.raw : null
      })()
      if(typeof raw!=='string')throw Error('Restore library unavailable.')
      return raw
    },
    restoreBackupLibraryReceipt:(previousRaw:unknown,expectedWrittenRaw:unknown,lease?:ProfileRestoreLease)=>{
      if(!backupOwnerCurrent(lease))return false
      const restored=restoreLibraryRawReceipt(localStorage,collectionStorageKey,previousRaw,expectedWrittenRaw)
      if(!restored){
        if(!demoActive)publishRealReceipt({status:'unavailable',profileId})
        return false
      }
      if(demoActive){
        sampleExactReceipt.current=restored
        backupModeRef.current.value=restored
        setDemoLib(restored)
      }else{
        const confirmed=loadProfileLibrary(profileId)
        if(confirmed.status!=='ready'||confirmed.raw!==previousRaw){
          publishRealReceipt({status:'unavailable',profileId})
          return false
        }
        publishRealReceipt(confirmed)
      }
      membershipUndos.current.clear()
      collectionWriteSnapshot.current=null
      return true
    },
    importLibrary: (lib: Library,lease?:ProfileRestoreLease) => {
      if(!backupOwnerCurrent(lease))return false
      if (!demoActive) { if (!readRealLibraryForBackup(lease) || !setRealLib(lib,lease,true)) return false }
      else {
        const before=readSampleForBackup(lease)
        if(!before)return false
        try{
          const raw=JSON.stringify(lib)
          const value=parseProfileLibrary(raw)
          if(!value||localStorage.getItem(collectionStorageKey)!==before.raw)return false
          localStorage.setItem(collectionStorageKey,raw)
          if(localStorage.getItem(collectionStorageKey)!==raw)return false
          sampleExactReceipt.current=value
          backupModeRef.current.value=value
          setDemoLib(value)
        }catch{return false}
      }
      membershipUndos.current.clear()
      collectionWriteSnapshot.current = null
      return true
    },
    importPrefs: (p: Partial<Prefs>,lease?:ProfileRestoreLease) => persistCheckedProfilePrefs(previous => ({ ...previous, ...p }),lease),
    resetProfilePrefs: () => writeCheckedProfilePrefs(defaultPrefs),
    enableSampleModeChecked: () => sampleModeAvailable && persistCheckedProfilePrefs(previous => ({ ...previous, demoMode: true })),
    importPortableSettings: (sections: { prefs?: Partial<Prefs>; library?: Library; userPreferences?: object; streamOffsets?: unknown; subtitleAppearance?: unknown }) => {
      const preferenceWriteLease=sections.userPreferences?reserveProfilePreferenceMutation():null
      if(sections.userPreferences&&!preferenceWriteLease)return 'rolled-back' as const
      try {
      if(!backupOwnerCurrent() || (sections.library && !readOwnedLibraryForRestore()))return 'rolled-back' as const
      try { if (sections.library && !parseProfileLibrary(JSON.stringify(sections.library))) return 'rolled-back' as const }
      catch { return 'rolled-back' as const }
      const nextPrefs = sections.prefs ? sanitizePrefs({ ...prefs, ...sections.prefs }) : undefined
      const writes: [string, unknown][] = []
      const expected = new Map<string,string|null>()
      if (nextPrefs) writes.push([profileId === 'default' ? 'kinora.prefs.v2' : `kinora.prefs.v2.${profileId}`, nextPrefs])
      if (sections.library) writes.push([demoActive ? 'kinora.demoLibrary.v1' : profileId === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileId}`, sections.library])
      const preparedUserPreferences=sections.userPreferences&&preferenceWriteLease
        ? userPreferences.preparePreferenceRestore(sections.userPreferences,preferenceWriteLease) : null
      if (sections.userPreferences) {
        if(!preparedUserPreferences)return 'rolled-back' as const
        const key=`kinora.userPreferences.v1.${profileId}`
        expected.set(key,preparedUserPreferences.prior.canonicalRaw)
        writes.push([key, preparedUserPreferences.value])
      }
      let calibrationIncluded = false
      if (sections.streamOffsets !== undefined) {
        // An empty older archive section was historically a no-op. No other
        // legacy or malformed value can establish exact source ownership.
        const legacyEmpty = sections.streamOffsets !== null && typeof sections.streamOffsets === 'object' &&
          !Array.isArray(sections.streamOffsets) && Object.keys(sections.streamOffsets).length === 0
        const calibration = parseCalibrationDocument(sections.streamOffsets)
        if (!calibration && !legacyEmpty) return 'rolled-back' as const
        if (calibration) {
          const baseline = readCalibration(localStorage, profileId)
          if (!baseline) return 'rolled-back' as const
          const key = calibrationStorageKey(profileId)
          expected.set(key,baseline.raw)
          writes.push([key, calibration])
          calibrationIncluded = true
        }
      }
      let subtitleIncluded = false
      if (sections.subtitleAppearance !== undefined) {
        const document = parseSubtitleAppearanceDocument(sections.subtitleAppearance)
        const baseline = readSubtitleAppearance(localStorage,profileId)
        if (!document || baseline.status !== 'ready') return 'rolled-back' as const
        const key = subtitleAppearanceKey(profileId)
        expected.set(key,baseline.raw)
        writes.push([key,document])
        subtitleIncluded = true
      }
      if (!writes.length || !backupOwnerCurrent()) return 'rolled-back' as const
      const result = writePortableBackupSections(localStorage, writes, {expected, ownerCurrent:()=>backupOwnerCurrent()&&(!preferenceWriteLease||preferenceWriteLease.isHeld())})
      if (result !== 'saved') {
        if(result==='rollback-incomplete'&&sections.userPreferences&&preferenceWriteLease)userPreferences.markPreferenceRestoreUnconfirmed(preferenceWriteLease)
        if (sections.library && !demoActive) readCurrentRealLibrary()
        return result
      }

      if (!backupOwnerCurrent()) return 'rollback-incomplete' as const
      const checkedLibrary = sections.library&&!demoActive?loadProfileLibrary(profileId):null
      if(checkedLibrary&&(checkedLibrary.status!=='ready'||checkedLibrary.raw!==JSON.stringify(sections.library))){
        publishRealReceipt({status:'unavailable',profileId})
        if(sections.userPreferences&&preferenceWriteLease)userPreferences.markPreferenceRestoreUnconfirmed(preferenceWriteLease)
        return 'rollback-incomplete' as const
      }
      if (sections.userPreferences && (!preparedUserPreferences || !userPreferences.confirmExternallyAppliedPreparedPreferenceRestore(preparedUserPreferences))) return 'rollback-incomplete' as const
      // Don't publish unrelated sections until every selected section has an exact receipt.
      if (nextPrefs) setPrefsState({ profileId, value: nextPrefs })
      if (sections.library) {
        membershipUndos.current.clear()
        collectionWriteSnapshot.current = null
        if (demoActive) {
          sampleExactReceipt.current=sections.library
          backupModeRef.current.value=sections.library
          setDemoLib(sections.library)
        } else {
          if(!checkedLibrary||checkedLibrary.status!=='ready')return 'rollback-incomplete' as const
          publishRealReceipt(checkedLibrary)
        }
      }
      if (calibrationIncluded) notifyCalibrationRestored(profileId)
      if (subtitleIncluded) window.dispatchEvent(new CustomEvent(subtitleAppearanceStorageEvent,{detail:{profileId}}))
      return result
      } finally { preferenceWriteLease?.release() }
    },
    /** Empties the library in use; in sample mode, puts the sample activity back instead when asked. */
    resetLibrary: (to: 'empty' | 'demo') => {
      if (!setLibrary(to === 'empty' ? emptyLibrary : demoLibrary(Date.now()))) return false
      membershipUndos.current.clear()
      collectionWriteSnapshot.current = null
      return true
    },
    resetPrefs: () => setPrefs(defaultPrefs),
    addSource: (s: Source) => !src.sources.some(row => row.id === s.id) && saveSamples([...src.sources, s]),
    removeSource: (id: string) => src.sources.filter(row => row.id === id).length === 1 &&
      saveSamples(src.sources.filter(row => row.id !== id)),
    resetSampleSource: (id: string) => {
      const sample = demoSources(Date.now()).find(row => row.id === id)
      if (!sample || src.sources.filter(row => row.id === id).length !== 1) return false
      return saveSamples(src.sources.map(row => row.id === id ? sample : row))
    },
    resetSources: () => saveSamples(demoSources(Date.now())),
  }), [demoActive, sampleModeAvailable, profileId, prefs, setLibrary, setPrefs, src, saveSamples, keepHistory, persistCheckedProfilePrefs,writeCheckedProfilePrefs,canPublishProfileRestore,collectionStorageKey,restored,libraryAccess,libraryWriteOwner,library,clientSync.status,readCurrentRealLibrary,publishRealReceipt,setRealLib,backupOwnerCurrent,readSampleForBackup,readRealLibraryForBackup,readOwnedLibraryForRestore])

  // DVR State & Actions
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [seriesRules, setSeriesRules] = useState<SeriesRule[]>([])
  const [dvrConfig, setDvrConfig] = useState<DvrConfig | null>(null)
  const [dvrStorageInfo, setDvrStorageInfo] = useState<StorageInfo | null>(null)
  const [dvrAvailability, setDvrAvailability] = useState<'checking' | 'available' | 'unavailable'>('checking')

  useEffect(() => {
    registerRecordingLookup((id) => recordings.find((r) => r.id === id))
  }, [recordings])

  useEffect(() => {
    registerResourceLookup((id) => {
      const clean = id.replace(/^res:/, '')
      return mediaLibrary.allResources.find((r) => r.id === clean || r.id === id)
    })
  }, [mediaLibrary.allResources])

  const dvrReadSequence = useRef(0)
  const refreshDvrState = useCallback(async () => {
    const sequence = ++dvrReadSequence.current
    setDvrAvailability('checking')
    try {
      const [recs, rules, cfg, storage] = await Promise.all([
        dvrGetRecordings(),
        dvrGetRules(),
        dvrGetConfig(),
        // A disk-telemetry failure is not a failed recording or rule read.
        dvrGetStorageInfo().catch(() => null),
      ])
      if (sequence !== dvrReadSequence.current) return
      setRecordings(recs)
      setSeriesRules(rules)
      setDvrConfig(cfg)
      setDvrStorageInfo(storage)
      setDvrAvailability('available')
      return recs
    } catch {
      if (sequence === dvrReadSequence.current) setDvrAvailability('unavailable')
    }
  }, [])

  useEffect(() => {
    void refreshDvrState()
  }, [refreshDvrState])

  useEffect(() => {
    const bindings = scheduledSourceBindings(recordings, allChannelsById)
    void dvrBindScheduledSources(bindings).catch(() => {})
  }, [recordings, allChannelsById])

  const seriesRuleIdentity = useMemo(() => JSON.stringify([renderedWriteOwner, today, seriesRules.filter(r => r.isActive)]),
    [renderedWriteOwner, today, seriesRules])
  const [seriesContinuation, setSeriesContinuation] = useState(0)
  const [seriesEvaluationNotice, setSeriesEvaluationNotice] = useState<{ rejected: number; retrying: boolean } | null>(null)
  const seriesEvaluation = useRef<{
    key: string; queue: SeriesWorkQueue<Programme>; rejected: Set<string>; busy: boolean;
    wake?: ReturnType<typeof setTimeout>
  }>({ key: '', queue: new SeriesWorkQueue(), rejected: new Set(), busy: false })
  useEffect(() => {
    if (seriesEvaluation.current.key !== seriesRuleIdentity) {
      if (seriesEvaluation.current.wake) clearTimeout(seriesEvaluation.current.wake)
      seriesEvaluation.current = { key: seriesRuleIdentity, queue: new SeriesWorkQueue(), rejected: new Set(), busy: false }
      setSeriesEvaluationNotice(null)
    }
    if (dvrAvailability !== 'available' || !seriesRules.length || !channels.length ||
        sourceRestoreGate.current || !canPublishProfileRestore()) return
    const now = Date.now()
    if (startOfDay(now) !== today) return
    const owner = seriesEvaluation.current
    if (owner.busy) return
    if (owner.wake) { clearTimeout(owner.wake); owner.wake = undefined }
    const collect = (seen: WeakSet<Programme>, include?: (row: Programme) => boolean) =>
      seriesGuideCandidates(channels, seriesRules, guide, days, [today, addDays(today, 1)], now, seen, include)
    let work = collect(owner.queue.seen)
    if (!work.candidates.length) {
      work = collect(new WeakSet(), row => owner.queue.isDue(row, now))
      if (!work.candidates.length && owner.queue.discardAbsentDue(now) && !owner.queue.hasPending) {
        setSeriesEvaluationNotice(owner.rejected.size ? { rejected: owner.rejected.size, retrying: false } : null)
      }
    }
    const retentionOnly = !work.candidates.length && owner.queue.retentionDue(now)
    if (!work.candidates.length && !retentionOnly) {
      const due = owner.queue.nextWake()
      if (due !== null) owner.wake = setTimeout(() => {
        owner.wake = undefined
        if (seriesEvaluation.current === owner) setSeriesContinuation(n => n + 1)
      }, Math.max(1, due - now))
      return
    }
    const { candidates, claimed } = work
    const current = () => seriesEvaluation.current === owner && canPublishProfileRestore()
    owner.busy = true
    void runOwnedSeriesEvaluation(candidates, current, {
      begin: beginSeriesEvaluation, evaluate: dvrEvaluateSeriesRules, retire: retireSeriesEvaluation,
    }).then(receipt => {
      if (!current()) return
      owner.queue.accept(claimed, new Set(receipt.retryable), receipt.retentionPending, Date.now())
      const rejected = new Set(receipt.rejected.map(row => row.index))
      const retryable = new Set(receipt.retryable)
      claimed.forEach((row, index) => {
        if (rejected.has(index)) owner.rejected.add(row.id)
        else if (!retryable.has(index)) owner.rejected.delete(row.id)
      })
      // Retention can remove recordings even when no programmes were submitted.
      if (receipt.recordings.length || receipt.retentionChanged || retentionOnly || receipt.retentionPending) void refreshDvrState()
      setSeriesEvaluationNotice(owner.rejected.size || owner.queue.hasPending
        ? { rejected: owner.rejected.size, retrying: owner.queue.hasPending } : null)
    }).catch(() => {
      if (!current()) return
      owner.queue.fail(claimed, Date.now())
      setSeriesEvaluationNotice({ rejected: owner.rejected.size, retrying: true })
    }).finally(() => {
      owner.busy = false
      if (current()) setSeriesContinuation(n => n + 1)
    })
  }, [seriesContinuation, seriesRuleIdentity, seriesRules, channels, today, guide, days, refreshDvrState, dvrAvailability, canPublishProfileRestore])
  useEffect(() => () => {
    if (seriesEvaluation.current.wake) clearTimeout(seriesEvaluation.current.wake)
  }, [])

  // This shared renderer-level review fence survives route and profile switches.
  // A separate explicit read may retire it, never an automatic retry/mutation.
  const captureReview = useRef(new Map<string, { expected: Recording; action: RecordingCaptureAction }>())
  const [recordingCaptureReviewIds, setRecordingCaptureReviewIds] = useState<ReadonlySet<string>>(new Set())
  const publishCaptureReview = useCallback(() => setRecordingCaptureReviewIds(new Set(captureReview.current.keys())), [])
  const activeScheduleChanges = useRef(new Set<string>())
  const [recordingScheduleChangeIds, setRecordingScheduleChangeIds] = useState<ReadonlySet<string>>(() => new Set())
  const withRecordingScheduleChange = useCallback(async <T,>(recordingId: string, mutate: () => Promise<T>): Promise<T> => {
    const active = activeScheduleChanges.current
    if (active.has(recordingId)) throw new Error('A change to this recording is already pending.')
    active.add(recordingId)
    setRecordingScheduleChangeIds(new Set(active))
    try {
      return await mutate()
    } finally {
      active.delete(recordingId)
      setRecordingScheduleChangeIds(new Set(active))
    }
  }, [])

  const dvrActions = useMemo(() => ({
    refreshDvrState,
    startRecording: async (
      channelId: string,
      channelName: string,
      title: string,
      opts?: { channelLogo?: string | null; programmeId?: string | null; description?: string | null; durationSecs?: number; streamUrl?: string | null },
    ) => {
      const ch = findChannel(channelId)
      const streamUrl = opts?.streamUrl ?? ch?.streamUrl ?? null
      if (!canPublishProfileRestore()) throw new Error('Recording request owner is no longer current.')
      if (recordings.some(row => row.channelId === channelId && recordingFinishPending(row)) || [...captureReview.current.values()].some(entry => entry.expected.channelId === channelId)) throw new Error('Check the previous recording state before starting another capture on this channel.')
      const rec = await dvrStartRecording(channelId, channelName, title, { ...opts, streamUrl })
      await refreshDvrState()
      return rec
    },
    // The Recordings action has an exact preflight row and one checked
    // post-mutation readback; the IPC receipt alone is not current state.
    changeRecordingCapture: (expected: Recording, action: RecordingCaptureAction) => withRecordingScheduleChange(expected.id, async () => {
      if (!canPublishProfileRestore()) throw new Error('Recording request owner is no longer current.')
      if (captureReview.current.has(expected.id)) throw new Error('Check the current recording state before retrying.')
      const before = await refreshDvrState()
      const current = before && recordingOwners(before).get(expected.id)
      if (!captureActionEligible(expected, current, action)) throw new Error('Recording owner or state changed; refresh before retrying.')
      // A batched A-B-A switch while preflight was held must not dispatch.
      if (!canPublishProfileRestore()) throw new Error('Recording request owner is no longer current.')
      captureReview.current.set(expected.id, { expected, action })
      publishCaptureReview()
      const acknowledged = await (action === 'stop' ? dvrStopRecording(recordingStopOwner(expected)) : dvrCancelRecording(recordingCancelOwner(expected)))
      const readback = await refreshDvrState()
      const receipt = { acknowledged, readback }
      if (recordingCaptureFeedback(expected, action, receipt).status !== 'unconfirmed') {
        captureReview.current.delete(expected.id)
        publishCaptureReview()
      }
      return receipt
    }),
    reviewRecordingCapture: (expected: Recording, action: RecordingCaptureAction) => withRecordingScheduleChange(expected.id, async () => {
      if (!canWriteProfileOwner()) throw new Error('Recording review owner is no longer current.')
      const reserved = captureReview.current.get(expected.id)
      const target = reserved ?? { expected, action }
      const rows = await refreshDvrState()
      if (!canWriteProfileOwner()) throw new Error('Recording review owner is no longer current.')
      const result = recheckRecordingCapture(target.expected, target.action, rows)
      // A verified terminal or absent original can retire the local replay
      // fence without ever certifying the earlier request as successful.
      if (result.resolved) {
        captureReview.current.delete(expected.id)
        publishCaptureReview()
      }
      return result
    }),
    scheduleRecording: async (
      channelId: string,
      channelName: string,
      title: string,
      startTime: number,
      endTime: number,
      opts?: { channelLogo?: string | null; programmeId?: string | null; description?: string | null; paddingStart?: number; paddingEnd?: number; seriesRuleId?: string | null; streamUrl?: string | null },
    ) => {
      const ch = findChannel(channelId)
      const streamUrl = opts?.streamUrl ?? ch?.streamUrl ?? null
      if (!canPublishProfileRestore()) throw new Error('Recording request owner is no longer current.')
      if (recordings.some(row => row.channelId === channelId && recordingFinishPending(row)) || [...captureReview.current.values()].some(entry => entry.expected.channelId === channelId)) throw new Error('Check the previous recording state before scheduling another capture on this channel.')
      const rec = await dvrScheduleRecording(channelId, channelName, title, startTime, endTime, { ...opts, streamUrl })
      await refreshDvrState()
      return rec
    },
    deleteRecording: (recordingId: string, deleteFiles = true) => withRecordingScheduleChange(recordingId, async () => {
      if (captureReview.current.has(recordingId) || recordings.some(row => row.id === recordingId && recordingFinishPending(row))) throw new Error('Check the current recording state before deleting.')
      await dvrDeleteRecording(recordingId, deleteFiles)
      return refreshDvrState()
    }),
    protectRecording: (recordingId: string, isProtected: boolean) => withRecordingScheduleChange(recordingId, async () => {
      if (captureReview.current.has(recordingId) || recordings.some(row => row.id === recordingId && recordingFinishPending(row))) throw new Error('Check the current recording state before changing protection.')
      const before = recordingOwners(recordings).get(recordingId)
      if ((inNativeShell() && dvrAvailability !== 'available') || !before || !canProtectRecording(before)) {
        throw new Error('Recording protection owner is not currently confirmed.')
      }
      let acknowledged: Recording
      try {
        acknowledged = await dvrProtectRecording(recordingId, isProtected)
      } catch {
        // A lost reply may follow a committed change. Refresh without
        // claiming the requested write succeeded.
        await refreshDvrState()
        return null
      }
      const readback = await refreshDvrState()
      // An acknowledged write is not a confirmed current state if readback
      // failed, was superseded, or identified a different owner/value.
      return confirmedRecordingProtection(before, acknowledged, readback, isProtected)
    }),
    saveSeriesRule: async (rule: SeriesRule) => {
      const saved = await dvrSaveRule(rule)
      await refreshDvrState()
      return saved
    },
    deleteSeriesRule: async (ruleId: string) => {
      await dvrDeleteRule(ruleId)
      await refreshDvrState()
    },
    updateDvrConfig: async (config: DvrConfig) => {
      const updated = await dvrSaveConfig(config)
      await refreshDvrState()
      return updated
    },
    getRecordingForProgramme: (programme: Programme, channelId: string | undefined) => {
      if (!channelId) return undefined
      const startSecs = Math.floor(programme.start / 1000)
      let exact: Recording | undefined
      let legacy: Recording | null | undefined
      for (const r of recordings) {
        if (r.channelId !== channelId || (!recordingFinishPending(r) && (r.status === 'cancelled' || r.status === 'failed'))) continue
        if (r.programmeId) {
          if (r.programmeId !== programme.id) continue
          if (exact) return null
          exact = r
        } else if (r.startTime === startSecs && r.title === programme.title) {
          legacy = legacy === undefined ? r : null
        }
      }
      return exact ?? legacy
    },
  }), [refreshDvrState, recordings, dvrAvailability, clientSync, findChannel, withRecordingScheduleChange, canWriteProfileOwner, canPublishProfileRestore, publishCaptureReview])

  const effectiveLibrary = useMemo(
    () =>
      libraryAccess === 'unavailable' ? emptyLibrary : mergeRemoteLibraryIntoLocal(
        library,
        clientSync.library,
        !demoActive && clientSync.status === 'connected'
      ),
    [demoActive, library, clientSync.library, clientSync.status, libraryAccess]
  )

  return {
    library: effectiveLibrary, libraryAccess, realLibraryAccess:realReceipt.status, retryLibraryAccess, readOwnedLibraryForBackup, readRealLibraryForBackup, readOwnedLibraryForRestore, prefs, setPref, setViewMode, sources: demoActive ? src.sources : [], ...actions,
    preferenceWriteIssue: preferenceIssue?.owner === renderedWriteOwner ? preferenceIssue.id : null,
    claimPreferenceWriteIssue,
    canWritePlayerCalibration: canPublishProfileRestore,
    // A restart-required state must render immediately, independent of memoized mutation actions.
    sourceRestartRequired,
    favouritesOwner, setLocalFavouriteChecked, setLocalBookmarkChecked, setSavedMembershipChecked, setSavedMembershipBatchChecked, removeHistoryWithUndo, clearHistory, removeLocalResumeWithUndo, importTraktWatchedChecked,
    hasLocalResumePoints: (visible: (ref: string) => boolean) => Object.keys(library.progress).some(visible),
    setupDone: !shouldOfferOnboarding(setup) || (setup.status === 'recovery_required' && continuedRecoveryProfile === profileId),
    setupStep: setup.step,
    setupStatus: setup.status,
    setupRecoveryIssue: setup.recoveryIssue,
    setupPersistence: setup.persistence,
    setupDraft,
    updateSetupDraft,
    clearSetupDraft,
    setupInterruptedOperations,
    beginSetupOperation: (id: string) => {
      if (!liveProfileIds.current.has(profileId) || !/^(playlist|index|guide)-[a-z0-9-]{1,64}$/.test(id)) return false
      const group = id.slice(0, id.indexOf('-'))
      const current = setupRecordsRef.current.get(profileId) ?? setup
      const pendingOperations = [...current.pendingOperations.filter((item) => !item.startsWith(`${group}-`)), id]
      const saved = updateSetup({ pendingOperations })
      if (saved) {
        activeSetupOperations.current.add(id)
        setupOperationProfiles.current.set(id, profileId)
      }
      return saved
    },
    finishSetupOperation: (id: string) => {
      if (setupOperationProfiles.current.get(id) !== profileId || !activeSetupOperations.current.has(id)) return false
      try {
        if (!liveProfileIds.current.has(profileId)) return false
        if (canWriteProfileOwner()) {
          const current = setupRecordsRef.current.get(profileId) ?? setup
          return updateSetup({ pendingOperations: current.pendingOperations.filter((item) => item !== id) })
        }
        // A known operation may retire only its own pending ID for a still
        // admitted inactive profile. Never use its stale screen snapshot to
        // advance Setup or publish into the newly active profile's state.
        const mayRetire = () => {
          if (!writeOwnerMounted.current || !isProfileOwnershipCurrent() ||
            !isProfileStoreMutationAllowed() || !liveProfileIds.current.has(profileId) ||
            setupOperationProfiles.current.get(id) !== profileId || !activeSetupOperations.current.has(id)) return false
          const registry = readStoredProfileRegistry(localStorage)
          // Same-turn profile removal may precede the Store's next render.
          return registry.status === 'ready' && registry.profiles.some(profile => profile.id === profileId)
        }
        if (!mayRetire() || typeof localStorage === 'undefined') return false
        const key = onboardingStorageKey(profileId)
        const raw = localStorage.getItem(key)
        if (raw === null) return mayRetire() && localStorage.getItem(key) === null
        // Parse this exact receipt without invoking automatic onboarding
        // initialization or migration if the live key disappears.
        const current = loadOnboardingRecord({
          getItem: name => name === key ? raw : null,
          setItem: () => { throw new Error('Inactive receipt is read-only') },
        }, profileId)
        if (current.status === 'recovery_required' || current.persistence !== 'durable') return false
        const stored = JSON.parse(raw) as Record<string, unknown>
        // Never normalize a malformed supplied field as part of retirement.
        const decoded = current as unknown as Record<string, unknown>
        if (Object.keys(stored).some(field => Object.hasOwn(decoded, field) &&
          JSON.stringify(stored[field]) !== JSON.stringify(decoded[field]))) return false
        const pending = stored.pendingOperations ?? []
        if (!Array.isArray(pending) || pending.length !== current.pendingOperations.length ||
          !pending.every((entry, index) => entry === current.pendingOperations[index])) return false
        if (!mayRetire() || localStorage.getItem(key) !== raw) return false
        if (!current.pendingOperations.includes(id)) return true
        // Preserve every other raw field, including a newer step/operation.
        const nextRaw = JSON.stringify({ ...stored, pendingOperations: current.pendingOperations.filter(item => item !== id), updatedAt: Date.now() })
        localStorage.setItem(key, nextRaw)
        if (!mayRetire() || localStorage.getItem(key) !== nextRaw) return false
        setupRecordsRef.current.set(profileId, loadOnboardingRecord({
          getItem: name => name === key ? nextRaw : null,
          setItem: () => { throw new Error('Inactive receipt is read-only') },
        }, profileId))
        return true
      } catch { return false }
      finally {
        // A refused cleanup remains interrupted on disk, not active in RAM.
        activeSetupOperations.current.delete(id)
        setupOperationProfiles.current.delete(id)
      }
    },
    setupPath: setup.path,
    setupInterests: setup.interests,
    setupCompletedSteps: setup.completedSteps,
    setupUnresolvedRequirements: setup.unresolvedRequirements,
    saveSetupStep: (step: string, outcome?: { completed?: string; deferred?: string }) => updateSetup({
      status: 'in_progress',
      step,
      // The checkpoint can change without resolving any previous setup choice.
      ...(outcome?.completed ? {
        completedSteps: [...new Set([...setup.completedSteps, outcome.completed])],
        unresolvedRequirements: setup.unresolvedRequirements.filter((id) => id !== outcome.completed),
      } : {}),
      ...(outcome?.deferred ? {
        completedSteps: setup.completedSteps.filter((id) => id !== outcome.deferred),
        unresolvedRequirements: [...new Set([...setup.unresolvedRequirements, outcome.deferred])],
      } : {}),
    }),
    addCheckedPlaylist,addCheckedGuide,
    addStalkerSource,reconnectStalkerSource,cancelStalkerRefresh,
    beginSetup: (path: Exclude<OnboardingPath, null>, step: string) => updateSetup({ path, status: 'in_progress', step }),
    setSetupPath: (path: OnboardingPath) => updateSetup({ path, status: 'in_progress' }),
    setSetupInterests: (interests: OnboardingInterest[]) => updateSetup({ interests: [...new Set(interests)], status: 'in_progress' }),
    toggleSetupInterest: (interest: OnboardingInterest) => updateSetup({ interests: setup.interests.includes(interest) ? setup.interests.filter((item) => item !== interest) : [...setup.interests, interest] }),
    finishSetup: () => {
      const saved = updateSetup({ status: 'completed' })
      if (saved) clearSetupDraft()
      return saved
    },
    deferSetup: () => {
      const saved = updateSetup({ status: 'deferred' })
      if (saved) clearSetupDraft()
      return saved
    },
    pauseSetup: () => updateSetup({ status: 'paused' }),
    resumeSetup: () => updateSetup({ status: 'in_progress' }),
    cancelSetup: () => {
      const saved = updateSetup({ status: 'cancelled' })
      if (saved) clearSetupDraft()
      return saved
    },
    restartSetup: resetSetup,
    retrySetupPersistence,
    continueSetupRecovery: () => { if (canWriteProfileOwner() && setup.status === 'recovery_required') setContinuedRecoveryProfile(profileId) },
    resetSetup,
    playlists, importedRadioEntries, playPlaylistRadio, playXtreamRadio, remoteBroadcastSync,remoteStalkerUnsupported,retryRemoteBroadcast, ...playlistActions, restored, storageNotice, guideCleanupPending, guides, mappings, ...guideActions, ...guide,
    activeProfile,
    sourceEditOwner:renderedWriteOwner,
    canWriteSourceOwner:canWriteProfileOwner,
    isKidsMode,
    xtreamSources,
    xtreamCatalogue: isKidsMode
      ? {
          ...effectiveXtreamCatalogue,
          movies: filterKidSafeXtreamTitles(effectiveXtreamCatalogue.movies, true),
          series: filterKidSafeXtreamTitles(effectiveXtreamCatalogue.series, true),
        }
      : effectiveXtreamCatalogue,
    xtreamSeriesDetails, xtreamSourceRevisions, xtreamPendingIds, ...xtreamActions,
    recordings,
    seriesRules,
    dvrConfig,
    dvrAvailability,
    seriesEvaluationNotice,
    dvrStorageInfo,
    recordingScheduleChangeIds,
    recordingCaptureReviewIds,
    ...dvrActions,
    /** The channel catalogue every screen shows: playlist channels, synced server channels, the sample set, or nothing. */
    channels,
    homeChannelPreferenceProjection,
    canPresentHomeChannel,
    canChangeHomeChannelFavourite,
    /** Local imported M3U entries, including explicit radio and unclassified rows. */
    totalPlaylistEntries: playlists.reduce((total, source) => total + source.channels.length, 0),
    totalPlaylistTvEntries: playlists.length > 0 ? playlistChannels.length : 0,
    totalRawTvEntries: useClientLineup ? clientChannels.length : (playlists.length > 0 ? playlistChannels.length : 0) + xtreamChannels.length,
    findChannel,
    channelTuning: channelIndex,
    captureChannelTune,
    orderGuideChannelsBySource,
    getPreferredServer,
    setPreferredServer: setPreferredServerChecked,
    resetPreferredServer: resetPreferredServerChecked,
    autoFallbackEnabled: userPreferences.preferences.autoFallbackEnabled ?? true,
    setAutoFallbackEnabled: userPreferences.setAutoFallbackEnabled,
    findXtreamMovie,
    findXtreamSeries,
    findXtreamEpisode,
    channelMode: (playlists.length > 0 || xtreamChannels.length > 0 || (clientSync.status === 'connected' && clientChannels.length > 0)) ? 'playlists' as const : demoActive ? 'demo' as const : 'none' as const,
    /** The fictional films and series exist only in sample mode. */
    demoTitles: demoActive, sampleModeAvailable,
    mediaLibrary,
    userPreferences,
    streamFailures,
    recordStreamFailure,
    clearStreamFailure,
    getStreamFailure,
    lastRefreshedAt,
    bulkRefreshEligibleCount,
    nextRefreshScheduledAt,
    isRefreshingAll,
    refreshAllSources,
    cancelRefreshAll,
  }
}

type Store = ReturnType<typeof useStoreValue>
export const StoreContext = createContext<Store | null>(null)

/** The `initial…` props seed imported playlists, guides, matches and sample mode for tests; the app always starts with none. */
export function StoreProvider({
  children,
  initialPlaylists = [],
  initialGuides = [],
  initialMappings = [],
  initialDemo = false,
  initialXtreamSources = [],
  initialXtreamCatalogue = { movies: [], series: [] },
  initialStreamFailures,
}: {
  children: ReactNode
  initialPlaylists?: PlaylistSource[]
  initialGuides?: GuideSource[]
  initialMappings?: Mapping[]
  initialDemo?: boolean
  initialXtreamSources?: XtreamSource[]
  initialXtreamCatalogue?: Partial<XtreamCatalogueState>
  initialStreamFailures?: Map<string, StreamFailure> | Record<string, StreamFailure>
}) {
  const store = useStoreValue(initialPlaylists, initialGuides, initialMappings, initialDemo, initialXtreamSources, initialXtreamCatalogue, initialStreamFailures)
  const restartRequested = useRef(false)
  const [restartPending, setRestartPending] = useState(false)
  const [restartError, setRestartError] = useState<string | null>(null)
  const restartForSourceRecovery = async () => {
    if (restartRequested.current) return
    if (!inNativeShell()) {
      setRestartError('Close and reopen Kinora manually before editing saved sources.')
      return
    }
    restartRequested.current = true
    setRestartPending(true)
    setRestartError(null)
    try {
      await restartApp()
      // Keep both the renderer and native write fences intact until the
      // process exits. Only a new native application startup reconciles journals.
    } catch {
      restartRequested.current = false
      setRestartPending(false)
      setRestartError('Kinora could not restart automatically. Close and reopen it manually before editing saved sources.')
    }
  }
  useEffect(() => {
    ;(window as unknown as { __kinora_store?: Store }).__kinora_store = store
    return () => {
      delete (window as unknown as { __kinora_store?: Store }).__kinora_store
    }
  }, [store])
  // Wait for the saved sources (a local file) so an empty Home never flashes before real channels.
  return (
    <StoreContext.Provider value={store}>
      {store.sourceRestartRequired ? <div className="kinora-startup source-recovery-startup" role="status"><KPlayMark size={64}/><strong>Restart Kinora</strong><span>{store.sourceRestartRequired}</span>{restartError && <span role="alert">{restartError}</span>}<button type="button" className="btn btn-primary" disabled={restartPending} onClick={()=>void restartForSourceRecovery()}>{restartPending ? 'Restarting…' : 'Restart Kinora'}</button></div> : store.restored ? <PlaybackProvider>{children}</PlaybackProvider> : <div className="kinora-startup" role="status"><KPlayMark size={64} /><strong>KINORA</strong><span>Restoring your library and sources</span></div>}
    </StoreContext.Provider>
  )
}

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('useStore must be used inside <StoreProvider>')
  return s
}

/** Fraction watched for a ref, or null if never started. */
export function progressOf(library: Library, ref: Ref): number | null {
  const p = library.progress[ref]
  return p && p.dur > 0 ? Math.min(1, p.pos / p.dur) : null
}
