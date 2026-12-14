import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useInRouterContext } from 'react-router-dom'
import { Icon } from './Icon'
import { APP_VERSION, inNativeShell } from '../lib/native'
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
  const releases = getAllReleases().filter((entry) => entry.channel === 'stable')
  const start = releases.findIndex((entry) => entry.version === from)
  const end = releases.findIndex((entry) => entry.version === to)
  return end >= 0 && start > end ? { from, to } : undefined
}

function interveningReleases({ from, to }: ReleaseUpgrade) {
  const releases = getAllReleases().filter((entry) => entry.channel === 'stable')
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

function readSeenState(profileId = 'default'): WhatsNewSeenState {
  try {
    const raw = localStorage.getItem(storageKey(profileId))
    if (raw) {
      const value = JSON.parse(raw) as Partial<WhatsNewSeenState>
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
      if (legacy) {
        const versions: unknown = JSON.parse(legacy)
        if (Array.isArray(versions)) return { versions: versions.filter((item): item is string => typeof item === 'string'), features: [], pendingVersions: [], deferredVersions: [] }
      }
    }
  } catch {
    // Treat unreadable acknowledgement state as unseen.
  }
  return { versions: profileId === 'default' ? [] : getAllReleases().slice(1).map((release) => release.version), features: [], pendingVersions: [], deferredVersions: [] }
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

function dismissWhatsNew(version: string, profileId: string): void {
  try {
    const seen = readSeenState(profileId)
    localStorage.setItem(storageKey(profileId), JSON.stringify({
      ...seen,
      pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
      deferredVersions: seen.deferredVersions.filter((pending) => pending !== version),
      dismissedVersions: [...new Set([...(seen.dismissedVersions ?? []), version])],
    }))
  } catch { /* A failed write must not create a dismissal receipt. */ }
}

export function hasPendingWhatsNew(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): boolean {
  return readSeenState(profileId).pendingVersions.includes(version)
}

export function deferWhatsNew(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): void {
  try {
    const seen = readSeenState(profileId)
    localStorage.setItem(storageKey(profileId), JSON.stringify({
      ...seen,
      pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
      deferredVersions: [...new Set([...seen.deferredVersions, version])],
    }))
  } catch {
    // Keep the announcement pending if deferral cannot be saved.
  }
}

export function prepareWhatsNewForStartup(lastVersion: string | null, version = CURRENT_RELEASE_VERSION, profileId = 'default'): { open: boolean; canRecordInstalledVersion: boolean } {
  const seen = readSeenState(profileId)
  const pendingVersions = seen.pendingVersions.filter((pending) => !announcementResolved(seen, pending))
  const upgrade = Boolean(lastVersion && lastVersion !== version)
  const newProfile = lastVersion === version && profileId !== 'default'
  const needsPending = !announcementResolved(seen, version) && (upgrade || newProfile)
  if (needsPending && !pendingVersions.includes(version)) {
    pendingVersions.push(version)
  }
  const knownUpgrade = needsPending ? getKnownUpgrade(lastVersion, version) : undefined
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

export function markFeatureSeen(featureId: string, version: string, profileId = 'default'): void {
  try {
    const seen = readSeenState(profileId)
    localStorage.setItem(storageKey(profileId), JSON.stringify({
      ...seen,
      features: [...new Set([...seen.features, featureKey(featureId, version)])],
      pendingVersions: seen.pendingVersions,
      deferredVersions: seen.deferredVersions,
    }))
  } catch {
    // Ignore storage errors.
  }
}

export function markWhatsNewSeen(version: string = CURRENT_RELEASE_VERSION, profileId = 'default'): void {
  try {
    const seen = readSeenState(profileId)
    const next = {
      ...seen,
      versions: [...new Set([...seen.versions, version])],
      features: seen.features,
      pendingVersions: seen.pendingVersions.filter((pending) => pending !== version),
      deferredVersions: seen.deferredVersions.filter((deferred) => deferred !== version),
      dismissedVersions: seen.dismissedVersions?.filter((dismissed) => dismissed !== version),
    }
    localStorage.setItem(storageKey(profileId), JSON.stringify(next))
    if (profileId === 'default') localStorage.setItem(STORAGE_KEY, JSON.stringify(next.versions))
  } catch {
    // Ignore storage errors
  }
}

interface WhatsNewModalProps {
  open: boolean
  onClose: () => void
  version?: string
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
  const initialRelease = useMemo(() => getReleaseByVersion(version) ?? releases[0]!, [version, releases])

  const [selectedVersion, setSelectedVersion] = useState<string>(initialRelease.version)
  const [selectedCategory, setSelectedCategory] = useState<string>('All')
  const [showTechnical, setShowTechnical] = useState(false)
  const [showPlatformHistory, setShowPlatformHistory] = useState(false)
  const nativeRuntime = inNativeShell()
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [seenVersions, setSeenVersions] = useState(() => new Set(readSeenState(profileId).versions))
  const [seenFeatures, setSeenFeatures] = useState(() => new Set(readSeenState(profileId).features))
  const modalRef = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const activeRelease = useMemo(
    () => releases.find((r) => r.version === selectedVersion) ?? initialRelease,
    [releases, selectedVersion, initialRelease],
  )
  const upgrade = readSeenState(profileId).upgrade
  const skippedReleases = upgrade?.to === version && upgrade ? interveningReleases(upgrade) : []
  const genreMigration = skippedReleases.find((entry) => entry.version === '0.6.0')?.entries
    .find((entry) => entry.id === 'v060-artwork-genre-fixes' && entry.screen === '/series')
  const showUpgradeContext = Boolean(upgrade && skippedReleases.length)
  const close = () => {
    onClose()
  }

  const acknowledgeInstalledRelease = () => {
    markWhatsNewSeen(version, profileId)
    onClose()
  }

  const remindLater = () => {
    deferWhatsNew(version, profileId)
    onClose()
  }

  useEffect(() => {
    if (open) {
      setSelectedVersion(initialRelease.version)
      setSelectedCategory('All')
      setShowPlatformHistory(false)
      setSeenVersions(new Set(readSeenState(profileId).versions))
      setSeenFeatures(new Set(readSeenState(profileId).features))
    }
  }, [open, version, initialRelease.version, profileId])

  const acknowledgeFeature = (featureId: string, featureVersion: string) => {
    const key = featureKey(featureId, featureVersion)
    if (seenFeatures.has(key)) return
    markFeatureSeen(featureId, featureVersion, profileId)
    setSeenFeatures((seen) => new Set([...seen, key]))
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
    if (!open || typeof IntersectionObserver === 'undefined' || !listRef.current) return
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
        if (seenFeatures.has(key) || pending.has(item.target)) continue
        pending.set(item.target, window.setTimeout(() => {
          pending.delete(item.target)
          if (!item.target.isConnected || !modalRef.current?.open || document.visibilityState === 'hidden') return
          markFeatureSeen(featureId, activeRelease.version, profileId)
          setSeenFeatures((seen) => seen.has(key) ? seen : new Set([...seen, key]))
        }, 700))
      }
    }, { root: listRef.current.closest('.whats-new-content'), threshold: 0.25 })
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
  }, [open, entries, activeRelease.version, profileId, seenFeatures])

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
            const isCurrentInstalled = rel.version === CURRENT_RELEASE_VERSION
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
                  if (contentRef.current) contentRef.current.scrollTop = 0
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
          <div className="whats-new-title-block">
            <div className="whats-new-title-row">
              <h2 id="whats-new-title" className="whats-new-title">
                Kinora v{activeRelease.version}
              </h2>
              <span className="whats-new-date">
                Released {activeRelease.releaseDate} ({activeRelease.channel})
              </span>
            </div>
            <p className="whats-new-subtitle">{activeRelease.title}</p>
            <p className="whats-new-summary">{activeRelease.summary}</p>
          </div>

          {onlineReleaseNotice && onlineReleaseNotice.version !== CURRENT_RELEASE_VERSION && (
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
          <ul className="whats-new-list" ref={listRef}>
            {entries.map((item) => {
              const tone = categoryBadgeTone(item.category)
              const isExpanded = Boolean(expandedIds[item.id])
              const liveTvTour = canStartFeatureTours && (nativeRuntime || item.availability !== 'native-app') && (
                (activeRelease.version === '0.6.0' && item.id === 'v060-virtualized-epg') ||
                (activeRelease.version === '0.6.1' && item.id === 'v061-live-tv-overhaul')
              )
              return (
                <li key={item.id} className="whats-new-item" data-feature-id={item.id} onFocusCapture={(event) => {
                  if (event.target instanceof HTMLElement && event.target.dataset.featureTour === 'true') return
                  acknowledgeFeature(item.id, activeRelease.version)
                }}>
                  <span className={`whats-new-tag tag-${tone}`}>
                    {item.category}
                  </span>
                  <div className="whats-new-item-body">
                    <h4 className="whats-new-item-title">{item.title}</h4>
                    {!seenFeatures.has(featureKey(item.id, activeRelease.version)) && <span className="whats-new-new-label">New for this profile</span>}
                    <p className="whats-new-item-desc">{item.description}</p>
                    {!nativeRuntime && item.availability === 'native-app'
                      ? <p className="whats-new-item-desc">This change requires the native Kinora app.</p>
                      : isReleaseDestination(item.screen) && <ReleaseLink to={item.screen} label="Open feature" onClose={close} />}
                    {liveTvTour && (
                      <button type="button" className="whats-new-details-btn" data-feature-tour="true" onClick={() => {
                        acknowledgeFeature(item.id, activeRelease.version)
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
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        <footer className="whats-new-footer">
          <div className="whats-new-creator-credit">
            Installed: <strong>v{CURRENT_RELEASE_VERSION}</strong> (offline history bundled) | Created by{' '}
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
            {returningPresentation && (
              <button type="button" className="btn btn-secondary" onClick={() => { dismissWhatsNew(version, profileId); onClose() }}>
                Dismiss
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={remindLater}>
              Remind me later
            </button>
            <button type="button" className="btn btn-primary" onClick={acknowledgeInstalledRelease}>
              {returningPresentation ? 'Continue' : 'Got It'}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode
}
