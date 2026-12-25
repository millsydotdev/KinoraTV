import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useInRouterContext } from 'react-router-dom'
import { Icon } from './Icon'
import { APP_VERSION, inNativeShell } from '../lib/native'
import { normalizeReleaseVersion } from '../lib/strictVersion'
import {
  categoryBadgeTone,
  getAllReleases,
  getReleaseByVersion,
  getReleaseEntries,
  type ChangelogEntry,
} from '../lib/changelog'
import './WhatsNewModal.css'

export const CURRENT_RELEASE_VERSION = APP_VERSION
const STORAGE_KEY = 'kinora.whats_new_seen.v1'
const PROFILE_STORAGE_PREFIX = 'kinora.whats_new_seen.v2.'

type ReleaseUpgrade = { from: string; to: string }
interface WhatsNewSeenState {
  versions: string[]
  features: string[]
  pendingVersions: string[]
  deferredVersions: string[]
  dismissedVersions?: string[]
  upgrade?: ReleaseUpgrade
}

function getKnownUpgrade(from: unknown, to: unknown): ReleaseUpgrade | undefined {
  if (typeof from !== 'string' || typeof to !== 'string') return undefined
  const releases = getAllReleases().filter((entry) => entry.channel === 'stable' || (entry.channel === 'development' && entry.version === to))
  const start = releases.findIndex((entry) => entry.version === from)
  const end = releases.findIndex((entry) => entry.version === to)
  return end >= 0 && start > end ? { from, to } : undefined
}

function interveningReleases({ from, to }: ReleaseUpgrade) {
  const releases = getAllReleases().filter((entry) => entry.channel === 'stable' || (entry.channel === 'development' && entry.version === to))
  return releases.slice(releases.findIndex((entry) => entry.version === to) + 1, releases.findIndex((entry) => entry.version === from))
}

const releaseDestinations = ['/', '/series', '/help', '/sources', '/settings', '/movies', '/live', '/books', '/discover', '/podcasts'] as const
type ReleaseDestination = typeof releaseDestinations[number]
const isReleaseDestination = (screen: string | undefined): screen is ReleaseDestination =>
  releaseDestinations.some((route) => route === screen)

function ReleaseLink({ to, onClose, label }: { to: ReleaseDestination; onClose: () => void; label: string }) {
  const inRouter = useInRouterContext()
  return inRouter ? <Link to={to} onClick={onClose}>{label}</Link> : <a href={to} onClick={onClose}>{label}</a>
}

function featureKey(featureId: string, version: string): string {
  return `${version}:${featureId}`
}

function qualifyLegacyFeatures(features: string[]): string[] {
  const releases = getAllReleases()
  return features.map((featureId) => {
    if (featureId.includes(':')) return featureId
    const matches = releases.filter((release) => release.entries.some((entry) => entry.id === featureId))
    return matches.length === 1 && matches[0] ? featureKey(featureId, matches[0].version) : featureId
  })
}

function storageKey(profileId: string): string {
  return `${PROFILE_STORAGE_PREFIX}${/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) ? profileId : 'default'}`
}

function readSeenState(profileId = 'default', strict = false, canonicalRaw?: string | null): WhatsNewSeenState {
  try {
    const raw = canonicalRaw === undefined ? localStorage.getItem(storageKey(profileId)) : canonicalRaw
    if (raw !== null) {
      const value = JSON.parse(raw) as Partial<WhatsNewSeenState>
      if (strict && (!value || typeof value !== 'object' || Array.isArray(value) ||
        ([value.versions, value.features, value.pendingVersions, value.deferredVersions, value.dismissedVersions]
          .some((items) => items !== undefined && (!Array.isArray(items) || items.some((item) => typeof item !== 'string')))))) {
        throw new Error('Release acknowledgement storage is unreadable.')
      }
      return {
        upgrade: getKnownUpgrade(value.upgrade?.from, value.upgrade?.to),
        versions: Array.isArray(value.versions) ? value.versions.filter((item): item is string => typeof item === 'string') : [],
        features: qualifyLegacyFeatures(Array.isArray(value.features) ? value.features.filter((item): item is string => typeof item === 'string') : []),
        pendingVersions: Array.isArray(value.pendingVersions) ? value.pendingVersions.filter((item): item is string => typeof item === 'string') : [],
        deferredVersions: Array.isArray(value.deferredVersions) ? value.deferredVersions.filter((item): item is string => typeof item === 'string') : [],
        dismissedVersions: Array.isArray(value.dismissedVersions) ? value.dismissedVersions.filter((item): item is string => typeof item === 'string') : [],
      }
    }
    if (profileId === 'default') {
      const legacy = localStorage.getItem(STORAGE_KEY)
      if (legacy !== null) {
        const versions: unknown = JSON.parse(legacy)
        if (strict && (!Array.isArray(versions) || versions.some((item) => typeof item !== 'string'))) {
          throw new Error('Legacy release acknowledgement storage is unreadable.')
        }
        if (Array.isArray(versions)) return { versions: versions.filter((item): item is string => typeof item === 'string'), features: [], pendingVersions: [], deferredVersions: [] }
      }
    }
  } catch (error) {
    // Display can treat an unreadable receipt as unseen. Mutations must not
    // replace unreadable state with the display fallback.
    if (strict) throw error
  }
  return { versions: profileId === 'default' ? [] : getAllReleases().slice(1).map((release) => release.version), features: [], pendingVersions: [], deferredVersions: [] }
}

// IntersectionObserver exit notifications are asynchronous. Recheck actual
// rendered geometry at the moment the reading dwell expires, not the old entry.
export function hasVisibleFeatureCard(target: HTMLElement): boolean {
  if (!target.isConnected || document.visibilityState === 'hidden') return false
  const panel = target.closest<HTMLElement>('.whats-new-modal')
  const dialog = target.closest<HTMLDialogElement>('dialog.whats-new-backdrop')
  if (!panel || !dialog?.open) return false
  const rect = target.getBoundingClientRect()
  const area = rect.width * rect.height
  if (!(area > 0)) return false
  let left = Math.max(0, rect.left)
  let top = Math.max(0, rect.top)
  let right = Math.min(document.documentElement.clientWidth || window.innerWidth, rect.right)
  let bottom = Math.min(document.documentElement.clientHeight || window.innerHeight, rect.bottom)
  for (let node: HTMLElement | null = target; node && node !== dialog; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || (style.visibility === 'hidden' || style.visibility === 'collapse') || style.opacity === '0') return false
    if (node === target) continue
    const clipX = /^(auto|scroll|hidden|clip)$/.test(style.overflowX)
    const clipY = /^(auto|scroll|hidden|clip)$/.test(style.overflowY)
    if (!clipX && !clipY) continue
    const bounds = node.getBoundingClientRect()
    const x = bounds.left + node.clientLeft
    const y = bounds.top + node.clientTop
    if (clipX) {
      left = Math.max(left, x)
      right = Math.min(right, x + node.clientWidth)
    }
    if (clipY) {
      top = Math.max(top, y)
      bottom = Math.min(bottom, y + node.clientHeight)
    }
  }
  return Math.max(0, right - left) * Math.max(0, bottom - top) >= area * 0.25
}

export interface ReleaseHighlight {
  category: 'Feature' | 'Improvement' | 'Fix' | 'Security'
  title: string
  description: string
}

function mapEntriesToLegacyHighlights(version: string): ReleaseHighlight[] {
  const rel = getReleaseByVersion(version)
  if (!rel) return []
  return getReleaseEntries(rel).map((entry) => {
    const tone = categoryBadgeTone(entry.category)
    const category: ReleaseHighlight['category'] =
      tone === 'security' ? 'Security' : tone === 'fix' ? 'Fix' : tone === 'feature' ? 'Feature' : 'Improvement'
    return {
      category,
      title: entry.title,
      description: entry.description,
    }
  })
}

export const V060_HIGHLIGHTS: ReleaseHighlight[] = mapEntriesToLegacyHighlights('0.6.0')
export const V050_HIGHLIGHTS: ReleaseHighlight[] = mapEntriesToLegacyHighlights('0.5.0')

export function hasSeenWhatsNew(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return readSeenState(profileId).versions.includes(version)
}

function announcementResolved(seen: WhatsNewSeenState, version: string): boolean {
  return seen.versions.includes(version) || seen.deferredVersions.includes(version) || Boolean(seen.dismissedVersions?.includes(version))
}

export function isWhatsNewAnnouncementResolved(version = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return announcementResolved(readSeenState(profileId), version)
}

function persistSeenChoice(profileId: string, update: (seen: WhatsNewSeenState) => WhatsNewSeenState, mirrorLegacy = false): boolean {
  // Never redirect an invalid owner to the default profile when saving.
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) return false
  try {
    const key = storageKey(profileId)
    const canonicalRaw = localStorage.getItem(key)
    const seen = readSeenState(profileId, true, canonicalRaw)
    const next = update(seen)
    // A fresh, readable canonical receipt already containing the choice is
    // enough. Do not rewrite merely to normalize order/duplicates or strip
    // future fields, especially when a prior write's readback was refused.
    // The absence of a v2 receipt still requires a real canonical write.
    const sameList = (a: string[] = [], b: string[] = []) => {
      const left = new Set(a)
      const right = new Set(b)
      return left.size === right.size && [...left].every(value => right.has(value))
    }
    if (canonicalRaw !== null &&
      sameList(seen.versions, next.versions) &&
      sameList(seen.features, next.features) &&
      sameList(seen.pendingVersions, next.pendingVersions) &&
      sameList(seen.deferredVersions, next.deferredVersions) &&
      sameList(seen.dismissedVersions, next.dismissedVersions) &&
      JSON.stringify(seen.upgrade) === JSON.stringify(next.upgrade)) return true
    const serialized = JSON.stringify(next)
    localStorage.setItem(key, serialized)
    if (localStorage.getItem(key) !== serialized) return false
    // The current per-profile v2 record is authoritative. The old default
    // mirror is compatibility-only and must not mask its successful receipt.
    if (mirrorLegacy && profileId === 'default') {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next.versions)) } catch { /* Canonical receipt is already confirmed. */ }
    }
    return true
  } catch {
    return false
  }
}

function dismissWhatsNew(version: string, profileId: string): boolean {
  return persistSeenChoice(profileId, (seen) => ({
    ...seen,
    pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
    deferredVersions: seen.deferredVersions.filter((pending) => pending !== version),
    dismissedVersions: [...new Set([...(seen.dismissedVersions ?? []), version])],
  }))
}

export function hasPendingWhatsNew(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return readSeenState(profileId).pendingVersions.includes(version)
}

export function deferWhatsNew(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return persistSeenChoice(profileId, (seen) => ({
    ...seen,
    pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
    deferredVersions: [...new Set([...seen.deferredVersions, version])],
  }))
}

export function prepareWhatsNewForStartup(lastVersion: string | null, version = CURRENT_RELEASE_VERSION, profileId = 'default'): { open: boolean; canRecordInstalledVersion: boolean } {
  const exactVersion = getReleaseByVersion(version)?.version
  if (!exactVersion) return { open: false, canRecordInstalledVersion: normalizeReleaseVersion(version) !== null }
  version = exactVersion
  // Startup must not replace an unreadable record with an empty display fallback.
  let seen: WhatsNewSeenState
  try {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId)) throw new Error('Invalid release acknowledgement owner.')
    seen = readSeenState(profileId, true)
  } catch {
    return { open: true, canRecordInstalledVersion: false }
  }
  const pendingVersions = seen.pendingVersions.filter((pending) => !announcementResolved(seen, pending))
  const previous = lastVersion === null ? null : normalizeReleaseVersion(lastVersion)
  const upgrade = Boolean(previous && previous !== version)
  const newProfile = previous === version && profileId !== 'default'
  const needsPending = !announcementResolved(seen, version) && (upgrade || newProfile)
  if (needsPending && !pendingVersions.includes(version)) {
    pendingVersions.push(version)
  }
  const knownUpgrade = needsPending ? getKnownUpgrade(previous, version) : undefined
  if (knownUpgrade || pendingVersions.length !== seen.pendingVersions.length || pendingVersions.some((pending, index) => pending !== seen.pendingVersions[index])) {
    try {
      localStorage.setItem(storageKey(profileId), JSON.stringify({ ...seen, pendingVersions, ...(knownUpgrade ? { upgrade: knownUpgrade } : {}) }))
    } catch { /* Re-open only in this session when storage is unavailable. */ }
  }
  const durablePending = hasPendingWhatsNew(version, profileId)
  const acknowledged = announcementResolved(seen, version)
  return {
    open: pendingVersions.length > 0 || needsPending,
    canRecordInstalledVersion: !upgrade || acknowledged || durablePending,
  }
}

export function hasSeenFeature(featureId: string, version: string, profileId = 'default'): boolean {
  return readSeenState(profileId).features.includes(featureKey(featureId, version))
}

export function markFeatureSeen(featureId: string, version: string, profileId = 'default'): boolean {
  return persistSeenChoice(profileId, (seen) => ({
    ...seen,
    features: [...new Set([...seen.features, featureKey(featureId, version)])],
  }))
}

export function markWhatsNewSeen(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return persistSeenChoice(profileId, (seen) => ({
    ...seen,
    versions: [...new Set([...seen.versions, version])],
    pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
    deferredVersions: seen.deferredVersions.filter((deferred) => deferred !== version),
    dismissedVersions: seen.dismissedVersions?.filter((dismissed) => dismissed !== version),
  }), true)
}

interface WhatsNewModalProps {
  open: boolean
  onClose: () => void
  version?: string | null
  profileId?: string
  returningPresentation?: boolean
  canStartFeatureTours?: boolean
  /** Optional fresh online release note banner fetched from the trusted updater manifest. */
  onlineReleaseNotice?: { version: string; releaseDate?: string | null; notes?: string | null } | null
}

export function WhatsNewModal({
  open,
  onClose,
  version = CURRENT_RELEASE_VERSION,
  profileId = 'default',
  onlineReleaseNotice = null,
  returningPresentation = false,
  canStartFeatureTours = false,
}: WhatsNewModalProps) {
  const releases = useMemo(() => getAllReleases(), [])
  const normalizedVersion = version === null ? null : normalizeReleaseVersion(version)
  const exactRelease = useMemo(() => normalizedVersion === null ? undefined : getReleaseByVersion(normalizedVersion), [normalizedVersion])
  // History remains browsable, but this fallback is never the installed release.
  const initialRelease = exactRelease ?? releases[0]!

  const [selectedVersion, setSelectedVersion] = useState<string>(initialRelease.version)
  const [selectedCategory, setSelectedCategory] = useState<string>('All')
  const [showTechnical, setShowTechnical] = useState(false)
  const [showPlatformHistory, setShowPlatformHistory] = useState(false)
  const nativeRuntime = inNativeShell()
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [seenVersions, setSeenVersions] = useState(() => new Set(readSeenState(profileId).versions))
  const [seenFeatures, setSeenFeatures] = useState(() => new Set(readSeenState(profileId).features))
  const [choiceError, setChoiceError] = useState(false)
  const [featureErrors, setFeatureErrors] = useState(() => new Set<string>())
  const owner = JSON.stringify([profileId, version])
  const currentOwner = useRef<string | null>(null)
  currentOwner.current = open ? owner : null
  const modalRef = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const activeRelease = useMemo(
    () => releases.find((r) => r.version === selectedVersion) ?? initialRelease,
    [releases, selectedVersion, initialRelease],
  )
  const currentView = useRef(activeRelease.version)
  currentView.current = activeRelease.version
  const upgrade = readSeenState(profileId).upgrade
  const skippedReleases = upgrade?.to === exactRelease?.version && upgrade ? interveningReleases(upgrade) : []
  const genreMigration = skippedReleases.find((entry) => entry.version === '0.6.0')?.entries
    .find((entry) => entry.id === 'v060-artwork-genre-fixes' && entry.screen === '/series')
  const showUpgradeContext = Boolean(upgrade && skippedReleases.length)
  const close = () => {
    onClose()
  }

  const confirmChoice = (choice: () => boolean) => {
    if (currentOwner.current !== owner) return
    if (!choice()) {
      setChoiceError(true)
      return
    }
    setChoiceError(false)
    onClose()
  }
  const acknowledgeInstalledRelease = () => exactRelease ? confirmChoice(() => markWhatsNewSeen(exactRelease.version, profileId)) : onClose()
  const remindLater = () => { if (exactRelease) confirmChoice(() => deferWhatsNew(exactRelease.version, profileId)) }
  const dismiss = () => { if (exactRelease) confirmChoice(() => dismissWhatsNew(exactRelease.version, profileId)) }

  useEffect(() => {
    if (open) {
      setSelectedVersion(initialRelease.version)
      setSelectedCategory('All')
      setChoiceError(false)
      setFeatureErrors(new Set())
      setExpandedIds({})
      setShowTechnical(false)
      setShowPlatformHistory(false)
      setSeenVersions(new Set(readSeenState(profileId).versions))
      setSeenFeatures(new Set(readSeenState(profileId).features))
    }
  }, [open, version, initialRelease.version, profileId])

  const acknowledgeFeature = (featureId: string, featureVersion: string, retry = false): boolean => {
    if (!exactRelease || currentOwner.current !== owner) return false
    const key = featureKey(featureId, featureVersion)
    if (seenFeatures.has(key)) return true
    if (featureErrors.has(key) && !retry) return false
    if (!markFeatureSeen(featureId, featureVersion, profileId)) {
      setFeatureErrors((errors) => errors.has(key) ? errors : new Set([...errors, key]))
      return false
    }
    setSeenFeatures((seen) => seen.has(key) ? seen : new Set([...seen, key]))
    setFeatureErrors((errors) => {
      if (!errors.has(key)) return errors
      const next = new Set(errors)
      next.delete(key)
      return next
    })
    return true
  }

  useEffect(() => {
    const modal = modalRef.current
    if (!open || !modal) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!modal.open) modal.showModal()
    closeButton.current?.focus()
    return () => {
      if (modal.open) modal.close()
      // Native restoration can be skipped if React removed the dialog first.
      if (opener?.isConnected && (document.activeElement === document.body || modal.contains(document.activeElement))) {
        opener.focus()
      }
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      const modal = modalRef.current
      if (!modal?.open || (document.activeElement?.closest('dialog[open]') && !modal.contains(document.activeElement))) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== 'Tab') return

      const controls = Array.from(modal.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
      const first = controls[0]
      const last = controls.at(-1)
      if (!first || !last) return
      const active = document.activeElement
      if (!modal.contains(active) || active === modal || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  const releaseEntries = useMemo(() => getReleaseEntries(activeRelease, { includeDeveloper: showTechnical }), [activeRelease, showTechnical])
  const platformOnly = !nativeRuntime && releaseEntries.some((item) => item.availability === 'native-app')
  const relevantEntries = useMemo(() => releaseEntries.filter((item) =>
    nativeRuntime || showPlatformHistory || item.availability !== 'native-app'
  ), [releaseEntries, nativeRuntime, showPlatformHistory])
  const categories = useMemo(() => [...new Set(relevantEntries.map((item) => item.category))], [relevantEntries])
  const entries: ChangelogEntry[] = useMemo(() => selectedCategory === 'All'
    ? relevantEntries : relevantEntries.filter((item) => item.category === selectedCategory)
  , [relevantEntries, selectedCategory])

  useEffect(() => {
    if (!open || !exactRelease || typeof IntersectionObserver === 'undefined' || !listRef.current) return
    const pending = new Map<Element, number>()
    const clear = (target: Element) => {
      const timer = pending.get(target)
      if (timer !== undefined) window.clearTimeout(timer)
      pending.delete(target)
    }
    const clearAll = () => pending.forEach((_, target) => clear(target))
    const observer = new IntersectionObserver((items) => {
      for (const item of items) {
        const featureId = (item.target as HTMLElement).dataset.featureId
        if (!item.isIntersecting || item.intersectionRatio < 0.25 || document.visibilityState === 'hidden' || !featureId) {
          clear(item.target)
          continue
        }
        const key = featureKey(featureId, activeRelease.version)
        if (seenFeatures.has(key) || featureErrors.has(key) || pending.has(item.target)) continue
        pending.set(item.target, window.setTimeout(() => {
          pending.delete(item.target)
          if (currentOwner.current !== owner || currentView.current !== activeRelease.version || !item.target.isConnected || !modalRef.current?.open || document.visibilityState === 'hidden') return
          if (item.target instanceof HTMLElement && hasVisibleFeatureCard(item.target)) acknowledgeFeature(featureId, activeRelease.version)
        }, 700))
      }
    // The viewport root observes clipping by either the desktop content
    // scroller or compact modal scroller. A non-scrolling compact content
    // element itself would otherwise admit cards outside the visible panel.
    }, { threshold: 0.25 })
    const cards = listRef.current.querySelectorAll('[data-feature-id]')
    const onVisibility = () => {
      clearAll()
      observer.disconnect()
      if (document.visibilityState === 'visible') cards.forEach((item) => observer.observe(item))
    }
    cards.forEach((item) => observer.observe(item))
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearAll()
      observer.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [open, entries, activeRelease.version, profileId, seenFeatures, featureErrors, exactRelease])

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  if (!open) return null

  const dialogNode = (
    <dialog
      ref={modalRef}
      className="whats-new-backdrop"
      data-preserve-route-focus
      aria-modal="true"
      aria-labelledby="whats-new-title"
      onClick={close}
    >
      <div className="whats-new-modal" onClick={(e) => e.stopPropagation()}>
        <header className="whats-new-header">
          <div className="whats-new-badge">
            <Icon name="info" size={14} />
            <span>Release Notes &amp; Version History</span>
          </div>
          <button
            type="button"
            className="whats-new-close-btn"
            ref={closeButton}
            onClick={close}
            aria-label="Close release notes"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="whats-new-version-bar" role="tablist" aria-label="Kinora version history">
          {releases.map((rel) => {
            const isCurrentInstalled = nativeRuntime && rel.version === normalizedVersion
            const isSelected = rel.version === activeRelease.version
            return (
              <button
                key={rel.version}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`whats-new-version-chip ${isSelected ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedVersion(rel.version)
                  setSelectedCategory('All')
                  if (contentRef.current) {
                    contentRef.current.scrollTop = 0
                    const panel = contentRef.current.closest<HTMLElement>('.whats-new-modal')
                    if (panel && getComputedStyle(panel).overflowY === 'auto') panel.scrollTop = 0
                  }
                }}
              >
                <span>v{rel.version}</span>
                {!seenVersions.has(rel.version) && <span className="whats-new-installed-dot" title="New for this profile" aria-label="New" />}
                {isCurrentInstalled && <span className="whats-new-installed-dot" title="Installed version" />}
              </button>
            )
          })}
        </div>

        <div className="whats-new-content" ref={contentRef}>
          {!exactRelease && <p className="whats-new-online-banner" role="status">
            {normalizedVersion === null ? 'The installed version could not be verified.' : `No bundled release notes match v${normalizedVersion}.`} Browsing bundled history only.
          </p>}
          <div className="whats-new-title-block">
            <div className="whats-new-title-row">
              <h2 id="whats-new-title" className="whats-new-title">
                Kinora v{activeRelease.version}
              </h2>
              <span className="whats-new-date">
                {activeRelease.channel === 'development' ? `Unreleased development snapshot: ${activeRelease.releaseDate}` : `Released ${activeRelease.releaseDate} (${activeRelease.channel})`}
              </span>
            </div>
            <p className="whats-new-subtitle">{activeRelease.title}</p>
            <p className="whats-new-summary">{activeRelease.summary}</p>
          </div>

          {onlineReleaseNotice && onlineReleaseNotice.version !== normalizedVersion && (
            <div className="whats-new-online-banner">
              <strong>Newer release available online: v{onlineReleaseNotice.version}</strong>
              {onlineReleaseNotice.notes && <span> ({onlineReleaseNotice.notes.slice(0, 140)})</span>}
            </div>
          )}

          <div className="whats-new-filters">
            <div className="whats-new-category-chips" role="group" aria-label="Filter release changes by category">
              <button
                type="button"
                className={`whats-new-cat-chip ${selectedCategory === 'All' ? 'is-active' : ''}`}
                onClick={() => setSelectedCategory('All')}
              >
                All ({relevantEntries.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`whats-new-cat-chip ${selectedCategory === cat ? 'is-active' : ''}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>

            <label className="whats-new-tech-toggle">
              <input
                type="checkbox"
                checked={showTechnical}
                onChange={(e) => {
                  setShowTechnical(e.target.checked)
                  setSelectedCategory('All')
                }}
              />
              <span>Engineering notes</span>
            </label>
          </div>

          {platformOnly && (
            <label className="whats-new-tech-toggle">
              <input type="checkbox" checked={showPlatformHistory} onChange={(event) => {
                setShowPlatformHistory(event.currentTarget.checked)
                setSelectedCategory('All')
              }} />
              <span>Include desktop-app-only history</span>
            </label>
          )}

          {showUpgradeContext && upgrade && (
            <section className="whats-new-online-banner whats-new-upgrade-note" aria-label="Notes from skipped versions">
              <strong>Updated from v{upgrade.from} to v{upgrade.to}</strong>
              <p>Release notes between those versions: {skippedReleases.map((entry) => 'v' + entry.version).join(', ')}. Select a version in the history above to read its notes.</p>
              {genreMigration && (
                <p>v0.6.0 includes automatic migration of the legacy genre cache. The release notes do not list a manual step for this change. <ReleaseLink to="/series" onClose={close} label="Open Series" /></p>
              )}
              <ReleaseLink to="/help" onClose={close} label="Find guides and tours in Help" />
            </section>
          )}
          {entries.length === 0 && (
            <p role="status" className="whats-new-item-desc">
              {activeRelease.channel === 'development' && !showTechnical
                ? 'No reviewed user changes are listed in this development snapshot yet. Engineering notes may contain technical changes.'
                : 'No changes match the selected filters.'}
            </p>
          )}
          <ul className="whats-new-list" ref={listRef}>
            {entries.map((item) => {
              const tone = categoryBadgeTone(item.category)
              const isExpanded = Boolean(expandedIds[item.id])
              const isRead = seenFeatures.has(featureKey(item.id, activeRelease.version))
              const liveTvTour = Boolean(exactRelease) && canStartFeatureTours && (nativeRuntime || item.availability !== 'native-app') && (
                (activeRelease.version === '0.6.0' && item.id === 'v060-virtualized-epg') ||
                (activeRelease.version === '0.6.1' && item.id === 'v061-live-tv-overhaul')
              )
              return (
                <li key={item.id} className="whats-new-item" data-feature-id={item.id} onFocusCapture={(event) => {
                  if (event.target instanceof HTMLElement && (event.target.dataset.featureTour === 'true' || event.target.dataset.featureRetry === 'true')) return
                  if (exactRelease) acknowledgeFeature(item.id, activeRelease.version)
                }}>
                  <span className={`whats-new-tag tag-${tone}`}>
                    {item.category}
                  </span>
                  <div className="whats-new-item-body">
                    <h4 className="whats-new-item-title" tabIndex={-1}>{item.title}</h4>
                    {/* Keep the status row mounted: focus and the dwell observer may
                        confirm a read during a touch gesture. Removing the badge would
                        move the intended button before the browser synthesizes click. */}
                    <span className={`whats-new-new-label${isRead ? ' is-read' : ''}`}>{isRead ? 'Read for this profile' : 'New for this profile'}</span>
                    <p className="whats-new-item-desc">{item.description}</p>
                    {!nativeRuntime && item.availability === 'native-app'
                      ? <p className="whats-new-item-desc">This change requires the native Kinora app.</p>
                      : isReleaseDestination(item.screen) && <ReleaseLink to={item.screen} label="Open feature" onClose={close} />}
                    {liveTvTour && (
                      <button type="button" className="whats-new-details-btn" data-feature-tour="true" onClick={() => {
                        if (!acknowledgeFeature(item.id, activeRelease.version, true)) return
                        close()
                        window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'live-tv', profileId } }))
                      }}>Start the Live TV tour</button>
                    )}
                    {item.details && (
                      <div className="whats-new-details-wrap">
                        <button
                          type="button"
                          className="whats-new-details-btn"
                          onClick={() => toggleExpanded(item.id)}
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? 'Hide details' : 'More details'}
                        </button>
                        {isExpanded && <p className="whats-new-item-details">{item.details}</p>}
                      </div>
                    )}
                    {featureErrors.has(featureKey(item.id, activeRelease.version)) && (
                      <div className="whats-new-details-wrap">
                        <p className="whats-new-item-desc" role="status">Could not confirm saving this feature as read. Check device storage and try again.</p>
                        <button type="button" className="whats-new-details-btn" data-feature-retry="true" onClick={(event) => {
                          const title = event.currentTarget.closest('li')?.querySelector<HTMLElement>('h4')
                          if (acknowledgeFeature(item.id, activeRelease.version, true)) title?.focus()
                        }}>Retry marking read</button>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        <footer className="whats-new-footer">
          {choiceError && <p id="whats-new-choice-error" className="whats-new-choice-error" role="alert">
            Could not confirm saving your release notes choice. Check device storage and try again. Closing release notes without confirmation may show them again.
          </p>}
          <div className="whats-new-creator-credit">
            {nativeRuntime ? 'Installed: ' : 'Browser preview: '}<strong>{normalizedVersion === null ? 'Unavailable' : `v${normalizedVersion}`}</strong> (offline history bundled) | Created by{' '}
            <a
              href="https://github.com/millsydotdev"
              target="_blank"
              rel="noopener noreferrer"
              className="whats-new-creator-link"
            >
              millsydotdev
            </a>
          </div>
          <div className="whats-new-actions">
            {returningPresentation && exactRelease && (
              <button type="button" className="btn btn-secondary" onClick={dismiss} aria-describedby={choiceError ? 'whats-new-choice-error' : undefined}>
                Dismiss
              </button>
            )}
            {exactRelease && <button type="button" className="btn btn-secondary" onClick={remindLater} aria-describedby={choiceError ? 'whats-new-choice-error' : undefined}>
              Remind me later
            </button>}
            <button type="button" className="btn btn-primary" onClick={acknowledgeInstalledRelease} aria-describedby={choiceError ? 'whats-new-choice-error' : undefined}>
              {!exactRelease ? 'Close history' : returningPresentation ? 'Continue' : 'Got It'}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode
}
