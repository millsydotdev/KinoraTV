import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isPreferenceRecord, transactUserPreferences, type PreferenceRecord } from './userPreferenceTransaction'
import { useProfilePreferenceAuthority, withProfilePreferenceMutation, ownsProfilePreferenceMutation, retryProfilePreferenceAuthority } from './profilePreferenceAuthority'
import type { ReservedPreferenceMutationLease } from './preferenceWriteAuthority'
import {
  findContentWidgetPlacement, HOME_CONTINUATION_WIDGET, HOME_EPG_WIDGET,
  isHomeHubScheduleSize, type HomeHubScheduleSize,
  normalizeHomeHubActivityVisibility, type HomeHubActivityPart, type HomeHubActivityVisibility,
} from '../lib/contentWidgetRegistry'

// 'love' is a retained legacy backup value; new UI emits 'strong-like'.
export type RatingValue = 'like' | 'dislike' | 'strong-like' | 'love' | 1 | 2 | 3 | 4 | 5

export type DislikeReason =
  | 'not-my-type'
  | 'already-watched'
  | 'poor-quality'
  | 'not-interested-in-genre'
  | 'dont-recommend-similar'
  | 'other'

export interface DislikeFeedback {
  reason: DislikeReason
  timestamp: number
}

export interface HomeSectionSetting {
  id: string
  title: string
  visible: boolean
  order: number
  /** Independent visibility of the optional Live & Library schedule. */
  sideHubVisible?: boolean
  sideHubSize?: HomeHubScheduleSize
}

export interface UserPreferencesData {
  version: 1
  ratings: Record<string, RatingValue>
  dislikeFeedback: Record<string, DislikeFeedback>
  hiddenItems: string[]
  homeSectionsConfig: HomeSectionSetting[]
  /** Independent optional status summaries in Live & Library, never Home rails. */
  homeHubActivityVisibility?: HomeHubActivityVisibility
  /** A checked profile edit supersedes the old separate Home-only key. */
  homeSectionsCommitted?: true
  cardDensity: 'compact' | 'comfortable' | 'spacious'
  channelSortOrder: 'number' | 'name' | 'epg'
  lastActiveScreen: string
  preferredServers?: Record<string, string>
  autoFallbackEnabled?: boolean
  liveTvGroupingMode?: 'canonical' | 'provider'
  viewMode?: 'desktop' | 'tv'
}

const STORAGE_KEY = 'kinora.userPreferences.v1'

export const DEFAULT_HOME_SECTIONS: HomeSectionSetting[] = [
  { id: HOME_CONTINUATION_WIDGET.id, title: HOME_CONTINUATION_WIDGET.pickerTitle, visible: true, order: 1 },
  { id: HOME_EPG_WIDGET.id, title: HOME_EPG_WIDGET.pickerTitle, visible: true, order: 2 },
  { id: 'trending-popular', title: 'Movies', visible: true, order: 3 },
  { id: 'series-rail', title: 'Series & TV Shows', visible: true, order: 4 },
  { id: 'explore-genres', title: 'Explore Genres', visible: true, order: 5 },
  { id: 'recommended-for-you', title: 'Recommended for You', visible: true, order: 6 },
  { id: 'because-you-watched', title: 'Because You Watched', visible: true, order: 7 },
  { id: 'cultural-vault', title: 'Archive Sources', visible: true, order: 8 },
  { id: 'radio-audio', title: 'Live Radio & Spoken Audio', visible: true, order: 9 },
  { id: 'favourites-rail', title: 'Your Favourites', visible: true, order: 10 },
  { id: 'recently-added', title: 'Recently Added', visible: true, order: 11 },
]

export function normalizeHomeSections(value: unknown): HomeSectionSetting[] | undefined {
  if (!Array.isArray(value)) return undefined
  const known = new Set(DEFAULT_HOME_SECTIONS.map(({ id }) => id))
  const seen = new Set<string>()
  const valid: HomeSectionSetting[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue
    const { id, title, visible, order, sideHubVisible, sideHubSize } = raw as Partial<HomeSectionSetting>
    if (typeof id !== 'string' || !known.has(id) || seen.has(id) ||
        typeof title !== 'string' || !title.trim() || typeof visible !== 'boolean' ||
        typeof order !== 'number' || !Number.isFinite(order)) continue
    seen.add(id)
    valid.push({
      id, title, visible, order,
      ...(id === HOME_EPG_WIDGET.id && typeof sideHubVisible === 'boolean' ? { sideHubVisible } : {}),
      ...(id === HOME_EPG_WIDGET.id && isHomeHubScheduleSize(sideHubSize) ? { sideHubSize } : {}),
    })
  }
  return valid.length ? valid : undefined
}

export function homeHubScheduleVisible(config: readonly HomeSectionSetting[]): boolean {
  return config.find(section => section.id === HOME_EPG_WIDGET.id)?.sideHubVisible ?? true
}

export function homeHubScheduleSize(config: readonly HomeSectionSetting[]): HomeHubScheduleSize {
  const size = config.find(section => section.id === HOME_EPG_WIDGET.id)?.sideHubSize
  return isHomeHubScheduleSize(size) ? size : 'standard'
}

function nextHomeSectionOrder(config: readonly HomeSectionSetting[]) {
  return config.reduce((last, section) => Math.max(last, section.order), 0) + 1
}

export function withHomeWidgetVisibility(config: HomeSectionSetting[], id: string, visible: boolean): HomeSectionSetting[] {
  const placement = findContentWidgetPlacement(id, 'home')
  if (!placement) return config
  const entry = config.find(section => section.id === id)
  if (Boolean(entry?.visible) === visible) return config
  return entry
    ? config.map(section => section.id === id ? { ...section, visible } : section)
    : [...config, { id, title: placement.pickerTitle, order: nextHomeSectionOrder(config), visible }]
}

function updateHomeHubSchedule(config: HomeSectionSetting[], patch: Pick<HomeSectionSetting, 'sideHubVisible' | 'sideHubSize'>): HomeSectionSetting[] {
  if (config.some(section => section.id === HOME_EPG_WIDGET.id)) {
    return config.map(section => section.id === HOME_EPG_WIDGET.id ? { ...section, ...patch } : section)
  }
  // A legacy partial layout did not mount the missing main rail. Editing
  // the side panel must not introduce it or fill other missing rows.
  return [...config, {
    id: HOME_EPG_WIDGET.id, title: HOME_EPG_WIDGET.pickerTitle, visible: false,
    order: nextHomeSectionOrder(config), ...patch,
  }]
}

export function withHomeHubScheduleVisibility(config: HomeSectionSetting[], visible: boolean): HomeSectionSetting[] {
  return homeHubScheduleVisible(config) === visible ? config : updateHomeHubSchedule(config, { sideHubVisible: visible })
}

export function withHomeHubScheduleSize(config: HomeSectionSetting[], size: unknown): HomeSectionSetting[] {
  if (!isHomeHubScheduleSize(size) || homeHubScheduleSize(config) === size) return config
  return updateHomeHubSchedule(config, { sideHubSize: size })
}

export const initialUserPreferences: UserPreferencesData = {
  version: 1,
  ratings: {},
  dislikeFeedback: {},
  hiddenItems: [],
  homeSectionsConfig: DEFAULT_HOME_SECTIONS,
  cardDensity: 'comfortable',
  channelSortOrder: 'epg',
  lastActiveScreen: '/',
  preferredServers: {},
  autoFallbackEnabled: true,
  liveTvGroupingMode: 'provider',
}

function safeMap(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => key.length > 0 && !['__proto__', 'constructor', 'prototype'].includes(key))
}
const safeRef = (ref: unknown): ref is string => typeof ref === 'string' && ref.length > 0 &&
  !['__proto__', 'constructor', 'prototype'].includes(ref)
const validRating = (value: unknown): value is RatingValue =>
  ['like', 'dislike', 'strong-like', 'love', 1, 2, 3, 4, 5].includes(value as RatingValue)
const dislikeReasons: readonly DislikeReason[] = [
  'not-my-type', 'already-watched', 'poor-quality', 'dont-recommend-similar', 'other',
]
const validReason = (value: unknown): value is DislikeReason => dislikeReasons.includes(value as DislikeReason)
const validFeedback = (value: unknown): value is DislikeFeedback => {
  if (!safeMap(value)) return false
  return validReason(value.reason) && typeof value.timestamp === 'number' && Number.isFinite(value.timestamp)
}
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(safeRef)

/** For a write, refuse invalid known fields instead of writing a sanitized
 * replacement over a corrupt record. Unknown top-level fields are retained. */
function validCanonical(record: PreferenceRecord): boolean {
  const optional = (name: string, test: (value: unknown) => boolean) =>
    !Object.hasOwn(record, name) || record[name] === undefined || test(record[name])
  return optional('ratings', value => safeMap(value) && Object.values(value).every(validRating)) &&
    optional('dislikeFeedback', value => safeMap(value) && Object.values(value).every(validFeedback)) &&
    optional('hiddenItems', stringArray) &&
    optional('homeSectionsConfig', value => {
      const normalized = normalizeHomeSections(value)
      return Array.isArray(value) && !!normalized && value.length === normalized.length &&
        value.every((row, index) => Object.entries(row as Record<string, unknown>).every(([name, field]) =>
          Object.hasOwn(normalized[index]!, name) && (normalized[index] as unknown as Record<string, unknown>)[name] === field))
    }) &&
    optional('homeSectionsCommitted', value => typeof value === 'boolean') &&
    optional('homeHubActivityVisibility', value => safeMap(value) &&
      Object.entries(value).every(([name, item]) => ['playback', 'tasks'].includes(name) && typeof item === 'boolean')) &&
    optional('cardDensity', value => typeof value === 'string' && ['compact', 'comfortable', 'spacious'].includes(value)) &&
    optional('channelSortOrder', value => typeof value === 'string' && ['number', 'name', 'epg'].includes(value)) &&
    optional('lastActiveScreen', value => typeof value === 'string') &&
    optional('preferredServers', value => safeMap(value) && Object.values(value).every(safeRef)) &&
    optional('autoFallbackEnabled', value => typeof value === 'boolean') &&
    optional('liveTvGroupingMode', value => value === 'canonical' || value === 'provider') &&
    optional('viewMode', value => value === 'desktop' || value === 'tv')
}

function legacyLayout(raw: string | null): HomeSectionSetting[] | undefined {
  try { return raw === null ? undefined : normalizeHomeSections(JSON.parse(raw)) }
  catch { return undefined }
}

/** The same projection is used after initial load, canonical mutation and
 * backup refresh. Reading never migrates, normalizes or writes raw storage. */
function preferenceModel(record: PreferenceRecord, legacyRaw: string | null): UserPreferencesData {
  const ratings = Object.fromEntries(safeMap(record.ratings) ?
    Object.entries(record.ratings).filter((pair): pair is [string, RatingValue] => validRating(pair[1])) : [])
  const dislikeFeedback = Object.fromEntries(safeMap(record.dislikeFeedback) ?
    Object.entries(record.dislikeFeedback).filter((pair): pair is [string, DislikeFeedback] =>
      ratings[pair[0]] === 'dislike' && validFeedback(pair[1])) : [])
  const homeSectionsConfig = (record.homeSectionsCommitted === true ? undefined : legacyLayout(legacyRaw)) ??
    normalizeHomeSections(record.homeSectionsConfig) ?? DEFAULT_HOME_SECTIONS
  return {
    version: 1, ratings, dislikeFeedback,
    hiddenItems: Array.isArray(record.hiddenItems) ? record.hiddenItems.filter(safeRef) : [],
    homeSectionsConfig,
    ...(record.homeSectionsCommitted === true && { homeSectionsCommitted: true as const }),
    ...(record.homeHubActivityVisibility !== undefined && {
      homeHubActivityVisibility: normalizeHomeHubActivityVisibility(record.homeHubActivityVisibility),
    }),
    cardDensity: record.cardDensity === 'compact' || record.cardDensity === 'spacious' ? record.cardDensity : 'comfortable',
    channelSortOrder: record.channelSortOrder === 'number' || record.channelSortOrder === 'name' ? record.channelSortOrder : 'epg',
    lastActiveScreen: typeof record.lastActiveScreen === 'string' ? record.lastActiveScreen : '/',
    preferredServers: Object.fromEntries(safeMap(record.preferredServers) ?
      Object.entries(record.preferredServers).filter((pair): pair is [string, string] => safeRef(pair[1])) : []),
    autoFallbackEnabled: typeof record.autoFallbackEnabled === 'boolean' ? record.autoFallbackEnabled : true,
    liveTvGroupingMode: record.liveTvGroupingMode === 'canonical' ? 'canonical' : 'provider',
    ...(record.viewMode === 'desktop' || record.viewMode === 'tv' ? { viewMode: record.viewMode } : {}),
  }
}
const canonicalKey = (profileId: string) => STORAGE_KEY + '.' + profileId
const legacyKey = (profileId: string) => 'kinora.home_sections.v1.' + profileId
type Inputs = { canonicalRaw: string | null; aliasRaw: string | null; legacyRaw: string | null; record: PreferenceRecord }
function readInputs(profileId: string, knownPresent: boolean, observed?: (raw: string | null) => void): Inputs {
  const canonicalRaw = localStorage.getItem(canonicalKey(profileId))
  observed?.(canonicalRaw)
  if (knownPresent && canonicalRaw === null) throw new Error('Canonical preference record disappeared')
  const aliasRaw = canonicalRaw === null && profileId === 'default' ? localStorage.getItem(STORAGE_KEY) : null
  const legacyRaw = localStorage.getItem(legacyKey(profileId))
  const raw = canonicalRaw ?? aliasRaw
  const parsed: unknown = raw === null ? { version: 1 } : JSON.parse(raw)
  if (!isPreferenceRecord(parsed)) throw new Error('Invalid preference record')
  return { canonicalRaw, aliasRaw, legacyRaw, record: parsed }
}
function inputsStillCurrent(profileId: string, inputs: Inputs): boolean {
  return localStorage.getItem(canonicalKey(profileId)) === inputs.canonicalRaw &&
    (inputs.canonicalRaw !== null || profileId !== 'default' || localStorage.getItem(STORAGE_KEY) === inputs.aliasRaw) &&
    localStorage.getItem(legacyKey(profileId)) === inputs.legacyRaw
}

export function loadUserPreferences(profileId = 'default'): UserPreferencesData {
  try {
    const inputs = readInputs(profileId, false)
    if (inputsStillCurrent(profileId, inputs)) return preferenceModel(inputs.record, inputs.legacyRaw)
  } catch { /* Unreadable storage is not permission to overwrite. */ }
  return initialUserPreferences
}

type OwnerSnapshot = {
  owner: object; profileId: string; canonicalRaw: string | null; aliasRaw: string | null;
  model: UserPreferencesData; readonly blocked: boolean
}
function readOwner(profileId: string, owner: object, knownPresent: boolean): OwnerSnapshot {
  let observedRaw: string | null = null
  try {
    const inputs = readInputs(profileId, knownPresent, raw => { observedRaw = raw })
    if (!inputsStillCurrent(profileId, inputs)) throw new Error('Preference record changed during read')
    return { owner, profileId, canonicalRaw: inputs.canonicalRaw, aliasRaw: inputs.aliasRaw,
      model: preferenceModel(inputs.record, inputs.legacyRaw), blocked: !validCanonical(inputs.record) }
  } catch {
    return { owner, profileId, canonicalRaw: observedRaw, aliasRaw: null, model: initialUserPreferences, blocked: true }
  }
}

export function useUserPreferencesStore(profileId: string, admitLiveOwner: () => boolean, ownerGeneration: object) {
  const writerStatus = useProfilePreferenceAuthority()
  const ownerToken = useMemo(() => ({}), [profileId, ownerGeneration])
  const knownProfiles = useRef(new Set<string>())
  const [snapshot, setSnapshot] = useState(() => readOwner(profileId, ownerToken, false))
  const current = useRef(snapshot)
  // Ref belongs to this committed provider lifecycle, not just profile ID.
  const activeOwner = useRef<object | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'unconfirmed'>('idle')
  const savedTimer = useRef<number | undefined>(undefined)
  const cancelSavedTimer = useCallback(() => {
    window.clearTimeout(savedTimer.current)
    savedTimer.current = undefined
  }, [])
  const publishSaved = useCallback(() => {
    cancelSavedTimer()
    setSaveState('saved')
    savedTimer.current = window.setTimeout(() => setSaveState('idle'), 1500)
  }, [cancelSavedTimer])
  const ownerCurrent = useCallback(() => {
    if (activeOwner.current !== ownerToken || current.current.owner !== ownerToken || current.current.profileId !== profileId) return false
    // The live registry epoch can change synchronously before React commits a new owner.
    try { return admitLiveOwner() } catch { return false }
  }, [ownerToken, profileId, admitLiveOwner])

  useLayoutEffect(() => {
    cancelSavedTimer()
    const known = knownProfiles.current.has(profileId) || (current.current.profileId === profileId && current.current.canonicalRaw !== null)
    if (known) knownProfiles.current.add(profileId)
    const fresh = readOwner(profileId, ownerToken, known)
    activeOwner.current = ownerToken
    if (fresh.canonicalRaw !== null) knownProfiles.current.add(profileId)
    current.current = fresh
    setSnapshot(fresh)
    setSaveState(fresh.blocked ? 'unconfirmed' : 'idle')
    return () => {
      if (activeOwner.current === ownerToken) activeOwner.current = null
      cancelSavedTimer()
    }
  }, [ownerToken, profileId, cancelSavedTimer])

  const fence = useCallback(() => {
    if (!ownerCurrent()) return
    cancelSavedTimer()
    const blocked = { ...current.current, blocked: true }
    current.current = blocked
    setSnapshot(blocked)
    setSaveState('unconfirmed')
  }, [ownerCurrent, cancelSavedTimer])
  const reject = useCallback((): false => {
    if (ownerCurrent() && !current.current.blocked) {
      cancelSavedTimer()
      setSaveState('error')
    }
    return false
  }, [ownerCurrent, cancelSavedTimer])

  type Change = (canonical: PreferenceRecord, effective: UserPreferencesData, prior: string | null) => PreferenceRecord
  const commit = useCallback((change: Change, authorize: () => boolean = () => true, lease?: ReservedPreferenceMutationLease, publish = true): boolean => withProfilePreferenceMutation(activeLease => {
    const admitted = () => {
      try { return ownsProfilePreferenceMutation(activeLease) && ownerCurrent() && !current.current.blocked && authorize() }
      catch { return false }
    }
    if (!admitted()) return false
    cancelSavedTimer()
    const key = canonicalKey(profileId)
    let inputs: Inputs
    try {
      inputs = readInputs(profileId, knownProfiles.current.has(profileId), raw => { if (raw !== null) knownProfiles.current.add(profileId) })
      if (inputs.canonicalRaw !== null) knownProfiles.current.add(profileId)
      if (!validCanonical(inputs.record)) return reject()
    } catch {
      // A previously observed record disappeared, or its authority cannot
      // currently be read. Never recreate it from a stale model or alias.
      fence()
      return false
    }
    const sideCurrent = () => localStorage.getItem(legacyKey(profileId)) === inputs.legacyRaw &&
      (inputs.canonicalRaw !== null || profileId !== 'default' || localStorage.getItem(STORAGE_KEY) === inputs.aliasRaw)
    const result = transactUserPreferences(localStorage, key, {
      fallback: inputs.record, knownPresent: knownProfiles.current.has(profileId), admitted, sideCurrent,
      validate: validCanonical,
      update: (canonical, prior) => {
        // If the initial source was an alias/new record, a later change to
        // the canonical source is refused rather than silently migrating.
        if ((inputs.canonicalRaw === null) !== (prior === null)) throw new Error('Preference source changed')
        return change(canonical, preferenceModel(canonical, inputs.legacyRaw), prior)
      },
    })
    if (result.status === 'unconfirmed') { fence(); return false }
    if (result.status === 'refused') return reject()
    if (!admitted()) return false
    knownProfiles.current.add(profileId)
    const model = preferenceModel(result.record, inputs.legacyRaw)
    const confirmed = { owner: ownerToken, profileId, canonicalRaw: result.serialized, aliasRaw: null, model, blocked: false }
    current.current = confirmed
    if (publish) { setSnapshot(confirmed); publishSaved() }
    // Canonical key is the only write authority here. The old global alias
    // remains a read-only migration input, never a second unverified write.
    return true
  }, false, lease), [ownerToken, profileId, ownerCurrent, fence, reject, cancelSavedTimer, publishSaved])

  const refreshRestoredPreferences = useCallback((lease?: ReservedPreferenceMutationLease): boolean => withProfilePreferenceMutation(activeLease => {
    if (!ownerCurrent() || current.current.blocked) return false
    try {
      const inputs = readInputs(profileId, knownProfiles.current.has(profileId), raw => { if (raw !== null) knownProfiles.current.add(profileId) })
      if (inputs.canonicalRaw === null || !validCanonical(inputs.record) || !inputsStillCurrent(profileId, inputs) || !ownerCurrent() || !ownsProfilePreferenceMutation(activeLease)) {
        fence()
        return false
      }
      knownProfiles.current.add(profileId)
      const confirmed = { owner: ownerToken, profileId, canonicalRaw: inputs.canonicalRaw, aliasRaw: null,
        model: preferenceModel(inputs.record, inputs.legacyRaw), blocked: false }
      current.current = confirmed
      setSnapshot(confirmed)
      publishSaved()
      return true
    } catch { fence(); return false }
  }, false, lease), [ownerToken, profileId, ownerCurrent, fence, publishSaved])

  const restorePreferences = useCallback((value: unknown, lease?: ReservedPreferenceMutationLease): boolean => {
    if (!isPreferenceRecord(value) || !validCanonical(value)) return reject()
    const prior = current.current
    return commit((_canonical, _effective, raw) => {
      // Explicit section replacement requires the exact previously observed
      // record, unlike a named field delta. Do not overwrite a newer owner value.
      if (raw !== prior.canonicalRaw) throw new Error('Preferences changed before restore')
      if (raw === null && profileId === 'default' && localStorage.getItem(STORAGE_KEY) !== prior.aliasRaw) {
        throw new Error('Legacy preferences changed before restore')
      }
      return value
    }, () => true, lease)
  }, [commit, profileId, reject])

  const preparedRestores = useRef(new WeakSet<object>())
  const attemptedRestores = useRef(new WeakSet<object>())
  const preparePreferenceRestore = useCallback((value: unknown, lease: ReservedPreferenceMutationLease) => {
    if (!ownerCurrent() || current.current.blocked || !ownsProfilePreferenceMutation(lease) || !isPreferenceRecord(value) || !validCanonical(value)) return null
    try {
      const inputs = readInputs(profileId, knownProfiles.current.has(profileId))
      if (!validCanonical(inputs.record) || !inputsStillCurrent(profileId, inputs) || inputs.canonicalRaw !== current.current.canonicalRaw) return null
      const receipt = { owner: ownerToken, lease, prior: inputs, attemptedRaw: JSON.stringify(value), value }
      preparedRestores.current.add(receipt)
      return receipt
    } catch { return null }
  }, [ownerCurrent, ownerToken, profileId])
  type PreparedRestore = NonNullable<ReturnType<typeof preparePreferenceRestore>>
  const applyPreparedPreferenceRestore = useCallback((receipt: PreparedRestore): boolean => {
    if (!preparedRestores.current.has(receipt) || attemptedRestores.current.has(receipt) || receipt.owner !== ownerToken || !ownsProfilePreferenceMutation(receipt.lease) || !ownerCurrent()) return false
    return commit((_canonical, _effective, raw) => {
      if (raw !== receipt.prior.canonicalRaw || !inputsStillCurrent(profileId, receipt.prior) || JSON.stringify(receipt.value) !== receipt.attemptedRaw) throw Error('Preference restore owner changed')
      attemptedRestores.current.add(receipt)
      return receipt.value
    }, () => true, receipt.lease, false)
  }, [ownerCurrent, ownerToken, profileId, commit])
  const verifyPreparedPreferenceRestore = useCallback((receipt: PreparedRestore): boolean => {
    if (!preparedRestores.current.has(receipt) || !attemptedRestores.current.has(receipt) || receipt.owner !== ownerToken || !ownsProfilePreferenceMutation(receipt.lease) || !ownerCurrent()) return false
    try {
      const key = canonicalKey(profileId)
      return localStorage.getItem(key) === receipt.attemptedRaw && localStorage.getItem(legacyKey(profileId)) === receipt.prior.legacyRaw &&
        (receipt.prior.canonicalRaw !== null || profileId !== 'default' || localStorage.getItem(STORAGE_KEY) === receipt.prior.aliasRaw) && ownerCurrent() && ownsProfilePreferenceMutation(receipt.lease)
    } catch { return false }
  }, [ownerCurrent, ownerToken, profileId])
  const publishPreparedPreferenceRestore = useCallback((receipt: PreparedRestore): boolean => {
    if (!verifyPreparedPreferenceRestore(receipt) || current.current.canonicalRaw !== receipt.attemptedRaw) { fence(); return false }
    setSnapshot(current.current)
    publishSaved()
    return true
  }, [verifyPreparedPreferenceRestore, fence, publishSaved])
  const confirmExternallyAppliedPreparedPreferenceRestore = useCallback((receipt: PreparedRestore): boolean => {
    if (!preparedRestores.current.has(receipt) || attemptedRestores.current.has(receipt) || receipt.owner !== ownerToken || !ownerCurrent() ||
        !ownsProfilePreferenceMutation(receipt.lease) || current.current.blocked || current.current.canonicalRaw !== receipt.prior.canonicalRaw) { fence(); return false }
    // The portable multi-section transaction reports exact attempted bytes;
    // never adopt an arbitrary valid replacement at publication.
    attemptedRestores.current.add(receipt)
    if (!verifyPreparedPreferenceRestore(receipt)) { fence(); return false }
    try {
      const record: unknown = JSON.parse(receipt.attemptedRaw)
      if (!isPreferenceRecord(record) || !validCanonical(record) || !verifyPreparedPreferenceRestore(receipt)) { fence(); return false }
      const confirmed = { owner: ownerToken, profileId, canonicalRaw: receipt.attemptedRaw, aliasRaw: null,
        model: preferenceModel(record, receipt.prior.legacyRaw), blocked: false }
      knownProfiles.current.add(profileId)
      current.current = confirmed
      setSnapshot(confirmed)
      publishSaved()
      return true
    } catch { fence(); return false }
  }, [ownerCurrent, ownerToken, profileId, fence, verifyPreparedPreferenceRestore, publishSaved])
  const recoverPreparedPreferenceRestore = useCallback((receipt: PreparedRestore): boolean => {
    if (!preparedRestores.current.has(receipt) || receipt.owner !== ownerToken || !ownsProfilePreferenceMutation(receipt.lease) || !ownerCurrent()) return false
    try {
      const key = canonicalKey(profileId)
      const prior = receipt.prior.canonicalRaw
      const observed = localStorage.getItem(key)
      if (observed !== prior && (!attemptedRestores.current.has(receipt) || observed !== receipt.attemptedRaw)) { fence(); return false }
      // Recovery is admitted only while the cooperating writer lease remains held.
      if (localStorage.getItem(legacyKey(profileId)) !== receipt.prior.legacyRaw ||
          (prior === null && profileId === 'default' && localStorage.getItem(STORAGE_KEY) !== receipt.prior.aliasRaw) ||
          !ownsProfilePreferenceMutation(receipt.lease) || !ownerCurrent()) { fence(); return false }
      if (observed !== prior) {
        if (prior === null) localStorage.removeItem(key)
        else localStorage.setItem(key, prior)
      }
      if (!inputsStillCurrent(profileId, receipt.prior) || !ownsProfilePreferenceMutation(receipt.lease) || !ownerCurrent()) { fence(); return false }
      if (prior === null) knownProfiles.current.delete(profileId)
      const restored = { owner: ownerToken, profileId, canonicalRaw: prior, aliasRaw: receipt.prior.aliasRaw,
        model: preferenceModel(receipt.prior.record, receipt.prior.legacyRaw), blocked: false }
      current.current = restored
      setSnapshot(restored)
      preparedRestores.current.delete(receipt)
      attemptedRestores.current.delete(receipt)
      setSaveState('idle')
      return true
    } catch { fence(); return false }
  }, [ownerCurrent, ownerToken, profileId, fence])

  const setRating = useCallback((ref: string, val: RatingValue | null): boolean => {
    if (!safeRef(ref) || (val !== null && !validRating(val))) return reject()
    return commit(canonical => {
      const ratings = { ...(safeMap(canonical.ratings) ? canonical.ratings : {}) }
      if (val === null) delete ratings[ref]
      else ratings[ref] = val
      const dislikeFeedback = { ...(safeMap(canonical.dislikeFeedback) ? canonical.dislikeFeedback : {}) }
      if (val !== 'dislike') delete dislikeFeedback[ref]
      return { ...canonical, ratings, dislikeFeedback }
    })
  }, [commit, reject])
  const setDislikeFeedback = useCallback((ref: string, reason: DislikeReason): boolean => {
    if (!safeRef(ref) || !validReason(reason)) return reject()
    return commit(canonical => ({
      ...canonical, ratings: { ...(safeMap(canonical.ratings) ? canonical.ratings : {}), [ref]: 'dislike' },
      dislikeFeedback: { ...(safeMap(canonical.dislikeFeedback) ? canonical.dislikeFeedback : {}), [ref]: { reason, timestamp: Date.now() } },
    }))
  }, [commit, reject])

  const setItemHiddenChecked = useCallback((ref: string, hidden: boolean): boolean => {
    if (!safeRef(ref) || typeof hidden !== 'boolean') return reject()
    return commit(canonical => {
      const items = stringArray(canonical.hiddenItems) ? canonical.hiddenItems : []
      return items.includes(ref) === hidden ? canonical :
        { ...canonical, hiddenItems: hidden ? [...items, ref] : items.filter(item => item !== ref) }
    })
  }, [commit, reject])
  const hideItem = useCallback((ref: string) => setItemHiddenChecked(ref, true), [setItemHiddenChecked])
  const unhideItem = useCallback((ref: string) => setItemHiddenChecked(ref, false), [setItemHiddenChecked])
  const data = snapshot.owner === ownerToken ? snapshot.model : initialUserPreferences
  // The fallback model is not authority for a different or uncommitted owner.
  const readAuthorityCurrent = () => snapshot.owner === ownerToken &&
    current.current === snapshot && !snapshot.blocked && ownerCurrent()
  const readAuthorityReady = readAuthorityCurrent()
  const isItemHidden = useCallback((ref: string) => data.hiddenItems.includes(ref), [data.hiddenItems])

  const setHomeSectionsConfig = useCallback((config: HomeSectionSetting[]): boolean => commit((canonical, effective) => {
    const next = normalizeHomeSections(config)
    if (!next || JSON.stringify(effective.homeSectionsConfig) !== JSON.stringify(data.homeSectionsConfig)) {
      throw new Error('Home layout changed; reload before editing')
    }
    return { ...canonical, homeSectionsConfig: next, homeSectionsCommitted: true }
  }), [commit, data.homeSectionsConfig])
  const setHomeHubActivityVisible = useCallback((part: HomeHubActivityPart, visible: boolean): boolean => {
    if ((part !== 'playback' && part !== 'tasks') || typeof visible !== 'boolean') return reject()
    return commit(canonical => ({
      ...canonical, homeHubActivityVisibility: { ...normalizeHomeHubActivityVisibility(canonical.homeHubActivityVisibility), [part]: visible },
    }))
  }, [commit, reject])
  const setCardDensity = useCallback((density: UserPreferencesData['cardDensity'], resetSections?: HomeSectionSetting[]): boolean => {
    if (!['compact', 'comfortable', 'spacious'].includes(density)) return reject()
    return commit(canonical => {
      const next = { ...canonical, cardDensity: density }
      if (!resetSections) return next
      const normalizedReset = normalizeHomeSections(resetSections)
      if (!normalizedReset) throw new Error('Invalid Home reset')
      return { ...next, homeSectionsConfig: normalizedReset, homeSectionsCommitted: true,
        homeHubActivityVisibility: undefined }
    })
  }, [commit, reject])
  const setChannelSortOrder = useCallback((order: 'number' | 'name' | 'epg'): boolean =>
    ['number', 'name', 'epg'].includes(order) ? commit(canonical => ({ ...canonical, channelSortOrder: order })) : reject(), [commit, reject])
  const setLastActiveScreen = useCallback((screen: string): boolean =>
    typeof screen === 'string' ? commit(canonical => ({ ...canonical, lastActiveScreen: screen })) : reject(), [commit, reject])

  const commitPreferredServer = useCallback((channelId: string, variantId: string | null, authorize: () => boolean): boolean => {
    if (!safeRef(channelId) || (variantId !== null && !safeRef(variantId))) return reject()
    return commit(canonical => {
      const preferredServers = { ...(safeMap(canonical.preferredServers) ? canonical.preferredServers : {}) }
      if (variantId === null) delete preferredServers[channelId]
      else preferredServers[channelId] = variantId
      return { ...canonical, preferredServers }
    }, authorize)
  }, [commit, reject])
  const setPreferredServer = useCallback((channelId: string, variantId: string, authorize: () => boolean) =>
    commitPreferredServer(channelId, variantId, authorize), [commitPreferredServer])
  const resetPreferredServer = useCallback((channelId: string, authorize: () => boolean) =>
    commitPreferredServer(channelId, null, authorize), [commitPreferredServer])
  const setAutoFallbackEnabled = useCallback((enabled: boolean): boolean =>
    typeof enabled === 'boolean' ? commit(canonical => ({ ...canonical, autoFallbackEnabled: enabled })) : reject(), [commit, reject])
  const setLiveTvGroupingMode = useCallback((mode: 'canonical' | 'provider'): boolean =>
    mode === 'canonical' || mode === 'provider' ? commit(canonical => ({ ...canonical, liveTvGroupingMode: mode })) : reject(), [commit, reject])

  return {
    preferences: data,
    readAuthorityReady,
    readAuthorityCurrent,
    writerStatus,
    retryWriter: retryProfilePreferenceAuthority,
    preparePreferenceRestore, applyPreparedPreferenceRestore, verifyPreparedPreferenceRestore, publishPreparedPreferenceRestore, confirmExternallyAppliedPreparedPreferenceRestore, recoverPreparedPreferenceRestore,
    markPreferenceRestoreUnconfirmed: (lease: ReservedPreferenceMutationLease) => { if (ownsProfilePreferenceMutation(lease)) fence() },
    isWriteUnconfirmed: () => ownerCurrent() && current.current.blocked,
    saveState: snapshot.owner === ownerToken ? snapshot.blocked ? 'unconfirmed' as const : saveState : 'idle' as const,
    restorePreferences, refreshRestoredPreferences, setRating, setDislikeFeedback, hideItem, unhideItem,
    setItemHiddenChecked, isItemHidden, setHomeSectionsConfig, setHomeHubActivityVisible, setCardDensity,
    setChannelSortOrder, setLastActiveScreen, setPreferredServer, resetPreferredServer,
    setAutoFallbackEnabled, setLiveTvGroupingMode,
  }
}
