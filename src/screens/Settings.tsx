import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getPinLockoutRemainingSeconds } from '../lib/crypto'
import { Dialog } from '../components/Dialog'
import { Icon, type IconName } from '../components/Icon'
import { useToast } from '../components/Toast'
import { NotificationContext } from '../components/Notifications'
import { PageHeader } from '../components/PageHeader'
import { Segmented, Switch } from '../components/ui'
import { getAppInfo, checkForUpdates, installUpdate, restartApp, inNativeShell, getArtworkCacheStats, clearArtworkCache, retryFailedArtwork, type ArtworkCacheStats, type AppInfo, APP_VERSION, APP_ENV, isStaging, isProduction, getVersionChannel, formatChannelName, getPlatformMode, setPlatformMode, startRemoteServer, discoverKinoraServers, type PlatformMode, saveSources, openLocalMediaFolder } from '../lib/native'
import { useClientSync, evaluateServerCompatibility } from '../lib/clientSync'
import {
  createInitialUpdaterState,
  describeUpdaterStage,
  formatDownloadSize,
  recordUpdateHistory,
  reduceUpdateCheckResult,
  saveAutoCheckEnabled,
  saveUpdateChannel,
  type UpdateChannel,
  type UpdaterState,
} from '../lib/updaterState'
import { useOptionalUpdater } from '../state/updater'
import { useVoiceAndAgentControl } from '../lib/voiceAndAgent'
import { CODEC_HELP, codecSupport } from '../lib/playback'
import { ACCENTS, ACCENT_ROLE_LABELS, ACCENT_ROLES, SPATIAL_ENVIRONMENTS, THEME_PRESETS, applyThemeTokensToElement, defaultAccentRoleValue, resolveAppearance, safeHex, type AccentName, type AccentRole } from '../lib/theme'
import { MATERIAL_ACTIVE_SURFACES, MATERIAL_PRESETS, MATERIAL_SURFACES, classicMaterial, defaultSpatialMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial, type MaterialConfig, type MaterialProperty, type MaterialSurface } from '../lib/material'
import { defaultPrefs, useStore, type Library, type Prefs } from '../state/store'
import { GEOMETRY_ROLE_MAX, defaultGeometry, resolveGeometry } from '../lib/geometry'
import { defaultTypography, resolveTypography } from '../lib/typography'
import { defaultMotion, resolveMotion } from '../lib/motion'
import { appearanceLookSettings, loadAppearanceLooks, parseAppearanceLooks, saveAppearanceLooks, type AppearanceLook, type AppearanceLookSettings } from '../lib/appearanceLooks'
import { useLocalMedia } from '../state/localMedia'
import { useProfiles } from '../state/profiles'
import { normalizeProgressPercent } from '../components/design-system/Feedback'
import { Input } from '../components/design-system/Input'
import { Button } from '../components/design-system/Button'
import { DropdownSelect } from '../components/design-system/DropdownSelect'
import {
  METADATA_ATTRIBUTIONS,
  METADATA_PROVIDERS_REGISTRY,
  clearMetadataCredentials,
  getMetadataCredentialSaveStatus,
  getProviderHealth,
  loadMetadataConfig,
  saveMetadataConfig,
  testProviderConnection,
  type ArtworkSourcePreference,
  type MetadataConfig,
  type MetadataCredentialSaveStatus,
} from '../data/metadataProviders'
import { artworkEngine, type EnrichmentCandidate, type EnrichmentProgress } from '../data/artworkEngine'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { CollapsibleSection } from '../components/CollapsibleSection'
import { EncryptedBackupModal } from '../components/EncryptedBackupModal'
import { RemoteControlModal } from '../components/RemoteControlModal'
import { TraktSettingsModal } from '../components/TraktSettingsModal'
import { useCasting } from '../lib/casting/manager'
import { loadBingeSettings, saveBingeSettings } from '../lib/bingeMode'
import { WhatsNewModal } from '../components/WhatsNewModal'
import { setFeatureFlag, useAllFeatureFlags, useFeatureFlag, type FlagCategory } from '../lib/featureFlags'
import { KPlayMark } from '../components/KPlayMark'
import { GenreArtworkSettings } from '../components/GenreArtworkSettings'
import { InputControllerSettings } from '../components/InputControllerSettings'
import './Settings.css'

// Categories follow the mockup's Settings list (Playback, Interface, EPG, Sources, Library, Advanced),
// split further where the brief asks for Audio, Subtitles, Data and About.
const sections: { id: string; label: string; icon: IconName; blurb: string }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'desktop', blurb: 'Personalise the look and feel of Kinora across all devices' },
  { id: 'playback', label: 'Playback & Video', icon: 'play', blurb: 'Video quality, resuming, next episode' },
  { id: 'audio', label: 'Audio & Sound', icon: 'volume', blurb: 'Preferred audio language and stream decoding' },
  { id: 'subtitles', label: 'Subtitles & Captions', icon: 'subtitles', blurb: 'Language, font, audio streams, and style' },
  { id: 'casting', label: 'Casting & Displays', icon: 'cast', blurb: 'Find Google Cast, DLNA, and Kinora TV receivers' },
  { id: 'epg', label: 'TV Guide & EPG', icon: 'calendar', blurb: 'Guide settings, time format, timezone' },
  { id: 'dvr', label: 'DVR & Recording', icon: 'record', blurb: 'Recording storage, retention, padding and live timeshift' },
  { id: 'sources', label: 'Sources & Providers', icon: 'sources', blurb: 'How playlists are imported and refreshed' },
  { id: 'library', label: 'Library & History', icon: 'bookmark', blurb: 'Film layout, watched filter and viewing history' },
  { id: 'storage', label: 'Local Media Library', icon: 'library', blurb: 'Physical storage volumes, connected local folders, media indexing' },
  { id: 'metadata', label: 'Metadata & Art', icon: 'sparkles', blurb: 'TMDb and TVMaze enrichment providers, artwork and posters' },
  { id: 'genres', label: 'Genres & Discovery Art', icon: 'tag', blurb: 'Canonical genre taxonomy, artwork library, provenance, and provider category mappings' },
  { id: 'notifications', label: 'Notifications', icon: 'bell', blurb: 'System notifications, episode reminders, recordings' },
  { id: 'shortcuts', label: 'Remotes, Gamepads & Shortcuts', icon: 'gaming', blurb: 'Firestick, TV, PC remotes, Xbox / PS4 / Switch controllers, and custom key mapping' },
  { id: 'profiles', label: 'User Profile', icon: 'user', blurb: 'Household profiles, Kids mode, avatar, parental lock' },
  { id: 'privacy', label: 'Privacy & Security', icon: 'shield', blurb: 'Telemetry, permissions, security policies' },
  { id: 'data', label: 'Advanced', icon: 'adjustments', blurb: 'Data backup, export, reset, performance' },
  { id: 'labs', label: 'Labs & Feature Flags', icon: 'sparkles', blurb: 'Configure experimental features, modular extensions, and progressive rollouts' },
  { id: 'about', label: 'About Kinora', icon: 'info', blurb: 'Version, licences, documentation' },
]

const sectionGroups = [
  { label: 'Experience & Controls', ids: ['appearance', 'playback', 'audio', 'subtitles', 'epg', 'shortcuts', 'casting', 'notifications'] },
  { label: 'Content & Libraries', ids: ['sources', 'library', 'storage', 'metadata', 'genres'] },
  { label: 'Recording & Household', ids: ['dvr', 'profiles', 'privacy'] },
  { label: 'System', ids: ['data', 'labs', 'about'] },
] as const

type BoolPref = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs]

const PENDING = 'Applies to films and series'

function Row({ title, hint, pending, badge, children, htmlFor, id }: { title: string; hint?: string; pending?: boolean; badge?: ReactNode; children: ReactNode; htmlFor?: string; id?: string }) {
  const rowId = id ?? `set-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
  return (
    <div className="set-row" id={rowId}>
      <div className="set-text">
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          {htmlFor ? <label htmlFor={htmlFor} className="set-title">{title}</label> : <span className="set-title">{title}</span>}
          {badge}
        </div>
        {hint && <span className="faint">{hint}</span>}
        {pending && <span className="pending-tag">{PENDING}</span>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  )
}

type MaterialSetter = <K extends keyof Prefs>(key: K, value: Prefs[K]) => void

function updateMaterialValue(prefs: MaterialConfig, setPref: MaterialSetter, property: MaterialProperty, value: number) {
  setPref('material', { ...prefs, values: { ...prefs.values, [property]: value } })
}

function updateSurfaceValue(prefs: MaterialConfig, setPref: MaterialSetter, surface: MaterialSurface, property: MaterialProperty, value: number) {
  setPref('material', { ...prefs, surfaces: { ...prefs.surfaces, [surface]: { ...prefs.surfaces[surface], [property]: value } } })
}

function resetSurfaceProperty(prefs: MaterialConfig, setPref: MaterialSetter, surface: MaterialSurface, property: MaterialProperty) {
  const surfaces = { ...prefs.surfaces }
  const override = { ...surfaces[surface] }
  delete override[property]
  if (Object.keys(override).length) surfaces[surface] = override
  else delete surfaces[surface]
  setPref('material', { ...prefs, surfaces })
}

function MaterialRange({ label, property, min, max, step, value, unit, inherited, onChange, onReset }: {
  label: string; property: MaterialProperty; min: number; max: number; step: number; value: number; unit: string
  inherited?: false | 'global' | 'role'; onChange: (value: number) => void; onReset?: () => void
}) {
  const id = `material-${property}-${useId().replace(/:/g, '')}`
  return <div className="settings-material-range" data-material-property={property}>
    <label htmlFor={id}>{label}{inherited && <small>Inherits {inherited}</small>}</label>
    <input id={id} type="range" min={min} max={max} step={step} value={Math.round(value)} onChange={(event) => onChange(Number(event.target.value))} />
    <output htmlFor={id}>{Math.round(value)}{unit}</output>
    {onReset && !inherited && <button type="button" className="btn btn-secondary" onClick={onReset} aria-label={`Reset ${label} to inherited`}>Reset</button>}
  </div>
}

function Group({ title, children, defaultOpen = true }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return (
    <CollapsibleSection
      id={`settings-group-${slug}`}
      title={title}
      defaultOpen={defaultOpen}
      persistKey={`kinora.settings.group.${slug}`}
      className="set-group"
    >
      {children}
    </CollapsibleSection>
  )
}

function CastingSettings() {
  const { isScanning, devices, session, error, startDiscovery, connect, disconnect, setVolume } = useCasting()
  const isCastingEnabled = useFeatureFlag('dlnaCasting')

  return (
    <div className="settings-panel">
      {!isCastingEnabled && (
        <Group title="Casting Feature Flag">
          <Row
            title="Casting is off"
            hint="Enable casting to use Google Cast, DLNA / UPnP, and Kinora TV from the header and player."
          >
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => setFeatureFlag('dlnaCasting', true)}
            >
              Enable Casting
            </button>
          </Row>
        </Group>
      )}
      {error && (
        <div className="notice" role="alert" style={{ marginBottom: 12 }}>
          <Icon name="warning" size={16} />
          <span>{error}</span>
        </div>
      )}
      {session && (
        <Group title="Active Cast Session">
          <div className="set-row">
            <div className="set-text">
              <span className="set-title">{session.device.name}</span>
              <span className="faint">
                {session.device.model} ({session.device.protocol.toUpperCase()}) - Connected at {session.device.ip}
              </span>
            </div>
            <div className="set-control">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => disconnect()}
              >
                Disconnect
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-text">
              <span className="set-title">Receiver Volume</span>
              <span className="faint">{session.volume}%</span>
            </div>
            <div className="set-control">
              <input
                type="range"
                min="0"
                max="100"
                value={session.volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                style={{ width: 140 }}
              />
            </div>
          </div>
        </Group>
      )}

      <Group title="Discovered Receivers">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="faint">Find supported receivers on your local network.</span>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => startDiscovery()}
            disabled={isScanning}
          >
            {isScanning ? 'Scanning...' : 'Scan Network'}
          </button>
        </div>

        {devices.map((device) => (
          <div key={device.id} className="set-row">
            <div className="set-text">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="set-title">{device.name}</span>
                <span
                  style={{
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: 'var(--surface-3)',
                    color: 'var(--text-2)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {device.protocol}
                </span>
                {device.signalStrength && (
                  <span className="faint" style={{ fontSize: '0.75rem' }}>
                    {device.signalStrength}% signal
                  </span>
                )}
              </div>
              <span className="faint">{device.model} ({device.ip})</span>
            </div>
            <div className="set-control">
              {session?.device.id === device.id ? (
                <span style={{ color: 'var(--accent)', fontWeight: 600, fontSize: '0.875rem' }}>Active</span>
              ) : device.protocol === 'chromecast' ? (
                <span className="muted">Select from Cast while watching</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => connect(device)}
                  disabled={device.status === 'busy' || isScanning}
                >
                  Connect
                </button>
              )}
            </div>
          </div>
        ))}
      </Group>

      <Group title="Discovery Protocols">
        <Row title="DLNA / UPnP AV" hint="Discover DLNA MediaRenderer devices and network media streamers on your local network.">
          <span className="muted">Supported (UPnP AV)</span>
        </Row>
        <Row title="Google Cast (Chromecast)" hint="Start HLS video in Kinora, then select your receiver from the Cast menu.">
          <span className="muted">HLS video</span>
        </Row>
        <Row title="Apple AirPlay" hint="AirPlay discovery and receiver streaming are planned for a future release.">
          <span className="pending-tag">Not yet supported</span>
        </Row>
      </Group>
    </div>
  )
}

const SETTING_DIRECT_LINKS = [
  { label: 'Theme presets', section: 'appearance', rowId: 'set-curated-visual-presets', keywords: 'theme appearance studio style dark light midnight dim slate oled spatial glass classic look' },
  { label: 'Glass material controls', section: 'appearance', rowId: 'appearance-studio-stage-title', keywords: 'material glass spatial blur translucency opacity surface refraction tint reflection elevation depth' },
  { label: 'Saved appearance looks', section: 'appearance', rowId: 'set-save-this-preview', keywords: 'my looks preset export import duplicate preview apply revert' },
  { label: 'Text size and motion', section: 'appearance', rowId: 'set-text-scale', keywords: 'geometry corner radius typography font text scale line height density motion reduced' },
  { label: 'Accent colour', section: 'appearance', rowId: 'set-accent-colour', keywords: 'accent color colour environment red blue green teal custom secondary' },
  { label: 'Layout mode', section: 'appearance', rowId: 'set-layout-mode', keywords: 'layout compact wide tv mode 10ft sidebar' },
  { label: 'Display options', section: 'appearance', rowId: 'set-display-options', keywords: 'glow border artwork animations badges ratings transparency' },
  { label: 'Streaming quality', section: 'playback', rowId: 'set-streaming-quality', keywords: 'quality video resolution 4k 1080p stream buffer resume autoplay next episode binge' },
  { label: 'Preferred audio language', section: 'audio', rowId: 'set-preferred-language', keywords: 'audio sound language speech track decoding volume' },
  { label: 'Subtitle size', section: 'subtitles', rowId: 'set-size', keywords: 'subtitle caption font size language' },
  { label: 'Subtitle colour', section: 'subtitles', rowId: 'set-font-color', keywords: 'subtitle caption color colour opacity box style shadow' },
  { label: 'DLNA discovery', section: 'casting', rowId: 'set-dlna-upnp-av', keywords: 'cast chromecast dlna upnp airplay tv receiver display' },
  { label: 'TV Guide time format', section: 'epg', rowId: 'set-time-format', keywords: 'epg tv guide xmltv timezone 24h clock zoom prime time channels' },
  { label: 'Recording storage and retention', section: 'dvr', rowId: 'set-storage-directory', keywords: 'dvr record schedule recording storage retention padding timeshift' },
  { label: 'Refresh sources', section: 'sources', rowId: 'set-refresh-sources', keywords: 'source playlist m3u xtream stalker jellyfin emby plex opds discovery refresh' },
  { label: 'Film layout and history', section: 'library', rowId: 'set-film-layout', keywords: 'library history watched films layout watchlist favourites' },
  { label: 'Local media folders', section: 'storage', rowId: 'set-local-folders', keywords: 'local media folder disk volume storage index scan' },
  { label: 'Metadata provider', section: 'metadata', rowId: 'set-enable-tmdb-metadata', keywords: 'tmdb tvmaze metadata artwork posters cache enrichment' },
  { label: 'Genre taxonomy', section: 'genres', rowId: 'set-genre-taxonomy', keywords: 'genre taxonomy category mapping discovery art provenance' },
  { label: 'Notifications', section: 'notifications', rowId: 'set-notifications', keywords: 'notification alert reminder recording episode toast' },
  { label: 'Input mode and shortcuts', section: 'shortcuts', rowId: 'set-input-profile', keywords: 'remote gamepad controller xbox playstation switch firestick keyboard shortcut keybind voice microphone' },
  { label: 'Household profiles and parental PIN', section: 'profiles', rowId: 'set-add-household-profile', keywords: 'pin parental lockout lock children kids profile avatar switch' },
  { label: 'Privacy controls', section: 'privacy', rowId: 'set-privacy', keywords: 'privacy security telemetry permissions policy pin encryption' },
  { label: 'Backup and restore', section: 'data', rowId: 'set-export-a-backup', keywords: 'backup export import restore data json portable server client standalone reset cache performance' },
  { label: 'Feature flags', section: 'labs', rowId: 'set-feature-flags', keywords: 'labs feature flag beta experimental mosaic rollout' },
  { label: 'Updates', section: 'about', rowId: 'set-updates', keywords: 'about version update channel updater staging release notes licence license docs help tour' },
]

function SettingsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const navigate = useNavigate()
  const listId = useId()
  const [activeIndex, setActiveIndex] = useState(-1)
  const needle = value.trim().toLowerCase()
  const words = needle.split(/\s+/).filter(Boolean)
  const matches = words.length
    ? SETTING_DIRECT_LINKS.filter((item) => {
        const section = sections.find((candidate) => candidate.id === item.section)
        const text = `${item.label} ${item.keywords} ${section?.label ?? ''}`.toLowerCase()
        return words.every((word) => text.includes(word))
      })
    : []

  useEffect(() => setActiveIndex(-1), [value])

  const openMatch = (index: number) => {
    const match = matches[index]
    if (!match) return
    navigate(`/settings/${match.section}?highlight=${encodeURIComponent(match.rowId)}`)
  }

  return (
    <div className="settings-search">
      <input
        type="search"
        className="input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && matches.length) {
            event.preventDefault()
            setActiveIndex((index) => index < matches.length - 1 ? index + 1 : 0)
          } else if (event.key === 'ArrowUp' && matches.length) {
            event.preventDefault()
            setActiveIndex((index) => index > 0 ? index - 1 : matches.length - 1)
          } else if (event.key === 'Enter' && matches.length) {
            event.preventDefault()
            openMatch(activeIndex >= 0 ? activeIndex : 0)
          } else if (event.key === 'Escape' && value) {
            event.preventDefault()
            onChange('')
          }
        }}
        placeholder="Find a setting..."
        aria-label="Find a setting"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
      />
      {needle && (
        <div className="settings-search-results">
          {matches.length ? (
            <div id={listId} role="listbox" aria-label="Matching settings">
              {matches.map((match, index) => {
                const section = sections.find((candidate) => candidate.id === match.section)
                return (
                  <button
                    key={match.rowId}
                    id={`${listId}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    className="settings-search-result"
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => openMatch(index)}
                  >
                    <span>{match.label}</span>
                    <span className="settings-search-result-section">{section?.label}</span>
                  </button>
                )
              })}
            </div>
          ) : <p className="faint" role="status">No matching settings.</p>}
        </div>
      )}
    </div>
  )
}

export function Settings() {
  const { section: routeSection } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const highlight = params.get('highlight')
  const querySection = params.get('section')
  const activeSectionId = routeSection || querySection || 'appearance'

  useEffect(() => {
    if (!routeSection && querySection) {
      navigate(`/settings/${querySection}${highlight ? `?highlight=${encodeURIComponent(highlight)}` : ''}`, { replace: true })
      return
    }
    if (!routeSection && highlight) {
      const match = SETTING_DIRECT_LINKS.find((l) => l.rowId === highlight)
      if (match) {
        navigate(`/settings/${match.section}?highlight=${encodeURIComponent(highlight)}`, { replace: true })
      }
    }
  }, [routeSection, querySection, highlight, navigate])

  const [settingsSearch, setSettingsSearch] = useState('')
  const activeSectionMeta = sections.find((s) => s.id === activeSectionId)
  const searchNeedle = settingsSearch.trim().toLowerCase()
  const filteredSections = searchNeedle
    ? sections.filter((s) => s.id === activeSectionId || s.label.toLowerCase().includes(searchNeedle) || s.blurb.toLowerCase().includes(searchNeedle) || SETTING_DIRECT_LINKS.some((l) => l.section === s.id && (l.label.toLowerCase().includes(searchNeedle) || l.keywords.toLowerCase().includes(searchNeedle))))
    : sections

  return (
    <>
      <PageHeader title="Settings" />
      <div className="page settings-page">
        <div className="settings-header-banner">
          <div className="settings-header-icon-box">
            <Icon name={activeSectionMeta?.icon ?? 'cog'} size={24} />
          </div>
          <div>
            <h2 className="settings-header-title">{activeSectionMeta?.label ?? 'Preferences'}</h2>
            <p className="settings-header-desc">{activeSectionMeta?.blurb ?? 'Customise Kinora, manage your media, sources and playback preferences.'}</p>
          </div>
        </div>

        <div className="settings-columns-grid">
          <div className="settings-mobile-nav">
            <SettingsSearch value={settingsSearch} onChange={setSettingsSearch} />
            <select
              className="input settings-mobile-section-select"
              value={activeSectionId}
              onChange={(e) => navigate(`/settings/${e.target.value}`)}
              aria-label="Settings category"
            >
              {sectionGroups.map((group) => {
                const options = group.ids.map((id) => sections.find((section) => section.id === id)!).filter((section) => section.id === activeSectionId || filteredSections.some((item) => item.id === section.id))
                return options.length ? <optgroup key={group.label} label={group.label}>{options.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}</optgroup> : null
              })}
            </select>
          </div>
          {/* COLUMN 1: Category Sub-Navigation */}
          <nav className="settings-nav-col" aria-label="Settings sub navigation">
            <SettingsSearch value={settingsSearch} onChange={setSettingsSearch} />
            {sectionGroups.map((group) => {
              const groupSections = group.ids.map((id) => sections.find((section) => section.id === id)!).filter((section) => filteredSections.some((item) => item.id === section.id))
              if (!groupSections.length) return null
              return (
                <div className="settings-nav-group" key={group.label}>
                  <h3>{group.label}</h3>
                  {groupSections.map((section) => {
                    const isActive = section.id === activeSectionId
                    return (
                      <button
                        key={section.id}
                        type="button"
                        className={`settings-nav-btn ${isActive ? 'is-active' : ''}`}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => navigate(`/settings/${section.id}`)}
                      >
                        <Icon name={section.icon} size={18} className="settings-nav-icon" />
                        <span className="settings-nav-label">{section.label}</span>
                        <Icon name="chevronRight" size={14} className="settings-nav-chevron" />
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </nav>

          {/* COLUMN 2: Center Stage Configuration */}
          <div className="settings-center-col">
            <Section id={activeSectionId} />
          </div>
        </div>
      </div>
    </>
  )
}

function SettingsAsidePanel({ activeSection: _ }: { activeSection?: string }) {
  const { prefs, setPref } = useStore()
  const toast = useToast()
  const [previewPopoutOpen, setPreviewPopoutOpen] = useState(false)

  const densityOptions = [
    { label: 'Compact', value: 'compact' as const },
    { label: 'Comfortable', value: 'comfortable' as const },
    { label: 'Spacious', value: 'spacious' as const },
  ]

  return (
    <>
      {/* Live Preview Card */}
      <div className="settings-aside-card">
        <div className="settings-aside-card-header">
          <h4 className="settings-aside-card-title">Live Preview</h4>
          <button
            type="button"
            className="settings-aside-card-action"
            title="Popout preview"
            aria-label="Popout live preview"
            onClick={() => setPreviewPopoutOpen(true)}
          >
            <Icon name="externalLink" size={15} />
          </button>
        </div>
        <div className="settings-mini-preview-box" data-theme={prefs.theme}>
          <div className="smp-sidebar">
            <div className="smp-sidebar-dot is-active" />
            <div className="smp-sidebar-dot" />
            <div className="smp-sidebar-dot" />
            <div className="smp-sidebar-dot" />
          </div>
          <div className="smp-main">
            <div className="smp-header">
              <div className="smp-search" />
              <div className="smp-sidebar-dot" style={{ width: 10, height: 10, borderRadius: '50%' }} />
            </div>
            <div className="smp-hero">
              <div className="smp-hero-title" />
              <div className="smp-hero-btn" />
            </div>
            <div className="smp-cards-row">
              <div className="smp-card" />
              <div className="smp-card" />
              <div className="smp-card" />
            </div>
          </div>
        </div>
      </div>

      <Dialog open={previewPopoutOpen} onClose={() => setPreviewPopoutOpen(false)} title="Live Interface Preview">
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', minWidth: '320px', maxWidth: '640px' }}>
          <p className="faint" style={{ margin: 0 }}>
            Live preview of Kinora using theme: <strong>{prefs.theme}</strong> and accent: <strong>{prefs.accent}</strong>.
          </p>
          <div className="settings-mini-preview-box" data-theme={prefs.theme} style={{ height: '240px', width: '100%' }}>
            <div className="smp-sidebar">
              <div className="smp-sidebar-dot is-active" />
              <div className="smp-sidebar-dot" />
              <div className="smp-sidebar-dot" />
              <div className="smp-sidebar-dot" />
            </div>
            <div className="smp-main">
              <div className="smp-header">
                <div className="smp-search" />
                <div className="smp-sidebar-dot" style={{ width: 10, height: 10, borderRadius: '50%' }} />
              </div>
              <div className="smp-hero">
                <div className="smp-hero-title" />
                <div className="smp-hero-btn" />
              </div>
              <div className="smp-cards-row">
                <div className="smp-card" />
                <div className="smp-card" />
                <div className="smp-card" />
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
            <button type="button" className="btn btn-primary" onClick={() => setPreviewPopoutOpen(false)}>
              Done
            </button>
          </div>
        </div>
      </Dialog>

      {/* Typography Card */}
      <button
        type="button"
        className="settings-typography-card"
        onClick={() => {
          const next = prefs.textSize === 'large' ? 'standard' : 'large'
          setPref('textSize', next)
          toast(`Text size set to ${next}`)
        }}
        title="Toggle text size"
        aria-label={`Toggle text size, currently ${prefs.textSize}`}
      >
        <div className="settings-typography-info">
          <span className="settings-typography-icon">Aa</span>
          <div>
            <p className="settings-typography-title">Typography</p>
            <p className="settings-typography-desc">Font, size and text styling ({prefs.textSize})</p>
          </div>
        </div>
        <Icon name="chevronRight" size={16} className="settings-nav-chevron" />
      </button>

      {/* Interface Density Card */}
      <div className="settings-aside-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="layers" size={18} style={{ color: 'var(--text)' }} />
          <h4 className="settings-aside-card-title">Interface Density</h4>
        </div>
        <Segmented
          label="Interface Density"
          className="segmented-fill"
          value={prefs.density}
          options={densityOptions}
          onChange={(v) => {
            setPref('density', v)
            const opt = densityOptions.find((o) => o.value === v)
            if (opt) toast(`Density: ${opt.label}`)
          }}
        />
      </div>
    </>
  )
}

function AppearanceSection({
  prefs: savedPrefs,
  applyPrefs,
  profileId,
}: {
  prefs: Prefs
  applyPrefs: (prefs: Partial<Prefs>) => boolean
  profileId: string
  toggle?: (key: BoolPref, title: string, hint?: string, pending?: boolean) => ReactNode
}) {
  const toast = useToast()
  const notifications = useContext(NotificationContext)
  const [draft, setDraft] = useState<AppearanceLookSettings>(() => appearanceLookSettings(savedPrefs))
  const [looksState, setLooksState] = useState(() => ({ profileId, ...loadAppearanceLooks(localStorage, profileId) }))
  const [newLookName, setNewLookName] = useState('')
  const [editingLook, setEditingLook] = useState<{ id: string; name: string } | null>(null)
  const [studioBackdrop, setStudioBackdrop] = useState<'cinema' | 'warm' | 'detail'>('cinema')
  const importInput = useRef<HTMLInputElement>(null)
  const looks = looksState.profileId === profileId ? looksState.looks : loadAppearanceLooks(localStorage, profileId).looks
  const looksError = looksState.profileId === profileId ? looksState.error : undefined
  const prefs: Prefs = { ...savedPrefs, ...draft }
  const applyDraftValue: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void = (key, value) => {
    if ((['theme', 'themeMode', 'accent', 'customAccent', 'appearance', 'material', 'geometry', 'typography', 'motion'] as const).includes(key as keyof AppearanceLookSettings)) {
      setDraft((previous) => ({ ...previous, [key]: value }) as AppearanceLookSettings)
    } else if (!applyPrefs({ [key]: value } as Partial<Prefs>)) {
      toast('Could not save this preference. Check storage and try again.')
    }
  }
  const setPref = applyDraftValue
  const dirty = JSON.stringify(draft) !== JSON.stringify(appearanceLookSettings(savedPrefs))
  const [materialSurface, setMaterialSurface] = useState<MaterialSurface>('sidebar')
  const currentThemeMode = prefs.themeMode ?? (prefs.theme === 'light' ? 'light' : 'dark')
  const systemTheme = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const resolvedAppearance = resolveAppearance({ theme: prefs.theme, themeMode: currentThemeMode, systemTheme, accent: prefs.accent, customAccent: prefs.customAccent, appearance: prefs.appearance })
  const resolvedMaterial = resolveMaterial(prefs.material, readMaterialEnvironment(prefs.reduceTransparency))
  const resolvedGeometry = resolveGeometry(prefs.geometry)
  const selectedMaterial = resolvedMaterial.surfaces[materialSurface]
  const presetTheme = currentThemeMode === 'system' ? systemTheme : currentThemeMode
  const inheritedPreset = THEME_PRESETS.find((preset) => preset.theme === presetTheme && preset.accent === prefs.accent && (preset.accent !== 'custom' || preset.accentHex.toLowerCase() === prefs.customAccent.toLowerCase()))
  useEffect(() => {
    setDraft(appearanceLookSettings(savedPrefs))
  }, [profileId])
  useEffect(() => {
    setLooksState({ profileId, ...loadAppearanceLooks(localStorage, profileId) })
  }, [profileId])
  useLayoutEffect(() => {
    const root = document.documentElement
    const apply = (config: AppearanceLookSettings) => {
      applyThemeTokensToElement(root, config.theme, config.accent, config.customAccent, config.appearance, config.themeMode, systemTheme)
      const applyTokens = (tokens: Record<string, string>) => {
        for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value)
      }
      const geometry = resolveGeometry(config.geometry)
      const typography = resolveTypography(config.typography, savedPrefs.textSize)
      const systemReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const motion = resolveMotion(config.motion, { reduceMotion: savedPrefs.reduceMotion, animatedTransitions: savedPrefs.animatedTransitions, systemReducedMotion })
      const environment = readMaterialEnvironment(savedPrefs.reduceTransparency)
      const material = resolveMaterial(config.material, environment)
      root.dataset.geometryPreset = geometry.config.preset
      root.dataset.typographyDensity = typography.config.density
      root.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
      root.dataset.motionSource = systemReducedMotion ? 'system' : savedPrefs.reduceMotion || !savedPrefs.animatedTransitions ? 'application' : 'preference'
      root.dataset.materialStyle = material.requested.blur > 0 && material.requested.tier !== 'solid' ? 'optical' : 'solid'
      root.dataset.materialTier = material.effective.tier
      root.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
      root.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
      applyTokens(geometry.tokens)
      applyTokens(typography.tokens)
      applyTokens(motion.tokens)
      applyTokens(material.tokens)
    }
    apply(draft)
    return () => apply(appearanceLookSettings(savedPrefs))
  }, [draft, savedPrefs, systemTheme])
  const commitLooks = (next: AppearanceLook[]) => {
    if (!saveAppearanceLooks(localStorage, profileId, next)) {
      toast('Could not save My Looks. Check storage and try again.')
      return false
    }
    setLooksState({ profileId, looks: next })
    return true
  }
  const applyAppearanceDraft = () => {
    if (!applyPrefs(draft)) {
      toast('Could not apply this appearance. Check storage and try again.')
      return
    }
    notifications?.dismissByKey('appearance-preview')
    toast('Appearance applied to this profile')
  }
  const saveCurrentLook = () => {
    const name = newLookName.trim()
    if (!name || name.length > 48) return
    const now = Date.now()
    const look: AppearanceLook = { id: `look-${crypto.randomUUID()}`, name, createdAt: now, updatedAt: now, settings: draft }
    if (commitLooks([...looks, look])) {
      setNewLookName('')
      toast(`Saved ${name} to My Looks`)
    }
  }
  const renameLook = (look: AppearanceLook) => {
    const name = editingLook?.name.trim() ?? ''
    if (!name || name.length > 48) return
    if (commitLooks(looks.map((item) => item.id === look.id ? { ...item, name, updatedAt: Date.now() } : item))) {
      setEditingLook(null)
      toast('Look name updated')
    }
  }
  const duplicateLook = (look: AppearanceLook) => {
    const now = Date.now()
    const baseName = look.name.length > 41 ? look.name.slice(0, 41).trim() : look.name
    const copyName = `${baseName} (Copy)`
    const copy: AppearanceLook = {
      id: `look-${crypto.randomUUID()}`,
      name: copyName,
      createdAt: now,
      updatedAt: now,
      settings: look.settings,
    }
    if (commitLooks([...looks, copy])) {
      toast(`Duplicated ${look.name}`)
    }
  }
  const revertAppearanceDraft = () => {
    setDraft(appearanceLookSettings(savedPrefs))
    notifications?.dismissByKey('appearance-preview')
    toast('Preview reverted to saved profile appearance')
  }
  const resetAppearanceToDefaults = () => {
    setDraft(appearanceLookSettings(defaultPrefs))
    toast('Previewing Kinora default appearance. Choose Apply changes to save.', { dedupeKey: 'appearance-preview' })
  }
  const exportLooks = () => {
    try {
      const blob = new Blob([JSON.stringify({ app: 'Kinora', kind: 'appearance-looks', version: 1, looks }, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'kinora-appearance-looks.json'
      anchor.click()
      URL.revokeObjectURL(url)
      toast('My Looks downloaded')
    } catch {
      toast('Could not export My Looks')
    }
  }
  const importLooks = (file: File) => {
    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        const imported = parseAppearanceLooks(JSON.parse(String(event.target?.result ?? '')))
        if (!imported) {
          toast('This is not a valid Kinora My Looks file')
          return
        }
        const now = Date.now()
        const additions = imported.map((look) => ({ ...look, id: `look-${crypto.randomUUID()}`, createdAt: now, updatedAt: now }))
        if (commitLooks([...looks, ...additions])) toast(`Imported ${additions.length} look${additions.length === 1 ? '' : 's'}`)
      } catch {
        toast('Could not read the My Looks file')
      }
    }
    reader.onerror = () => toast('Could not read the My Looks file')
    reader.readAsText(file)
  }
  const applyAppearance = (profile: 'spatial' | 'classic') => {
    const preset = THEME_PRESETS.find((item) => item.profile === profile)!
    setDraft((current) => ({
      ...current,
      theme: preset.theme,
      themeMode: preset.theme,
      accent: preset.accent,
      customAccent: preset.accentHex,
      appearance: profile === 'spatial' ? defaultPrefs.appearance : {
      accentDistribution: 'balanced', accentIntensity: 0.55, secondaryAccentMode: 'inherited', secondaryAccent: null, environmentTint: null, roleOverrides: {},
      },
      material: profile === 'spatial' ? defaultSpatialMaterial : classicMaterial,
      geometry: defaultGeometry,
      typography: defaultTypography,
      motion: defaultMotion,
    }))
  }
  const productPresetActive = (profile: 'spatial' | 'classic') => {
    const preset = THEME_PRESETS.find((item) => item.profile === profile)!
    const appearanceMatches = profile === 'spatial'
      ? JSON.stringify(prefs.appearance) === JSON.stringify(defaultPrefs.appearance)
      : prefs.appearance.accentDistribution === 'balanced' && prefs.appearance.accentIntensity === 0.55 && prefs.appearance.secondaryAccentMode === 'inherited' && prefs.appearance.environmentTint === null && Object.keys(prefs.appearance.roleOverrides).length === 0
    return prefs.theme === preset.theme && prefs.themeMode === preset.theme && prefs.accent === preset.accent && prefs.customAccent.toLowerCase() === preset.accentHex.toLowerCase() && appearanceMatches &&
      JSON.stringify(prefs.material) === JSON.stringify(profile === 'spatial' ? defaultSpatialMaterial : classicMaterial) && JSON.stringify(prefs.geometry) === JSON.stringify(defaultGeometry) && JSON.stringify(prefs.typography) === JSON.stringify(defaultTypography) && JSON.stringify(prefs.motion) === JSON.stringify(defaultMotion)
  }

  return (
    <>
      <div
        className={`appearance-draft-bar material-surface${dirty ? ' is-dirty' : ''}`}
        data-material-surface="header"
        role="region"
        aria-label="Appearance Studio preview status"
      >
        <div className="appearance-draft-status">
          <span className={`appearance-draft-dot${dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
          <div>
            <strong>{dirty ? 'Preview has unapplied changes' : 'Current profile appearance'}</strong>
            <span>{dirty ? 'Changes preview across Kinora right now. Apply saves them to this profile; Revert restores your saved look.' : 'Preview any preset, environment, or fine-tune control before saving to this profile.'}</span>
          </div>
        </div>
        <div className="appearance-draft-actions">
          <button type="button" className="btn btn-primary btn-small" disabled={!dirty} onClick={applyAppearanceDraft}>Apply changes</button>
          <button type="button" className="btn btn-secondary btn-small" disabled={!dirty} onClick={revertAppearanceDraft}>Discard preview</button>
          <button type="button" className="btn btn-ghost btn-small" onClick={resetAppearanceToDefaults}>Reset to defaults</button>
        </div>
      </div>

      <section className="settings-section-card material-surface appearance-studio-stage-card" data-material-surface="settings" aria-labelledby="appearance-studio-stage-title">
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-studio-stage-title">Live Spatial Studio Stage</h3>
            <p>Inspect how your current preview renders navigation, floating menus, cards and cinema controls over real artwork.</p>
          </div>
          <div className="appearance-stage-scenes" role="group" aria-label="Preview backdrop scene">
            {([
              ['cinema', 'Cinema Dark'],
              ['warm', 'Warm Room'],
              ['detail', 'High Detail'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`chip${studioBackdrop === id ? ' is-active' : ''}`}
                aria-pressed={studioBackdrop === id}
                onClick={() => setStudioBackdrop(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className={`appearance-studio-stage is-${studioBackdrop}`}>
          <img
            src={studioBackdrop === 'warm' ? '/onboarding/welcome-room.png' : studioBackdrop === 'detail' ? '/art/glasshouse.jpg' : '/art/low-orbit.jpg'}
            alt=""
            className="appearance-studio-stage-bg"
          />
          <div className="appearance-studio-stage-shell">
            <div className="appearance-studio-stage-nav material-surface" data-material-surface="sidebar">
              <span className="appearance-studio-stage-nav-item is-active"><Icon name="home" size={14} />Home</span>
              <span className="appearance-studio-stage-nav-item"><Icon name="live" size={14} />Live TV</span>
              <span className="appearance-studio-stage-nav-item"><Icon name="film" size={14} />Movies</span>
              <span className="appearance-studio-stage-nav-item"><Icon name="book" size={14} />Books</span>
            </div>
            <div className="appearance-studio-stage-main">
              <div className="appearance-studio-stage-header material-surface" data-material-surface="header">
                <span>Featured Preview</span>
                <span className="appearance-studio-stage-pill material-surface" data-material-surface="search"><Icon name="search" size={12} />Search</span>
              </div>
              <div className="appearance-studio-stage-cards">
                <div className="appearance-studio-stage-panel material-surface" data-material-surface="content">
                  <strong>{MATERIAL_PRESETS[prefs.material.preset].label}</strong>
                  <small>Tier: {resolvedMaterial.effective.tier} · Opacity {Math.round(resolvedMaterial.surfaces.sidebar.effective.opacity * 100)}% · Blur {Math.round(resolvedMaterial.surfaces.sidebar.effective.blur)}px</small>
                  <div className="appearance-studio-stage-controls">
                    <span className="btn btn-primary btn-small">Watch</span>
                    <span className="btn btn-secondary btn-small">Details</span>
                  </div>
                </div>
                <div className="appearance-studio-stage-menu material-surface" data-material-surface="menu">
                  <span className="appearance-studio-stage-menu-row"><Icon name="play" size={12} />Play now</span>
                  <span className="appearance-studio-stage-menu-row"><Icon name="plus" size={12} />Watchlist</span>
                  <span className="appearance-studio-stage-menu-row"><Icon name="info" size={12} />Details</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section-card material-surface appearance-presets" data-material-surface="settings" aria-labelledby="appearance-presets-title">
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-presets-title">Choose your Kinora look</h3>
            <p>Preview a coordinated palette, surfaces, geometry, type and motion. Accessibility settings stay as you set them until you change them separately.</p>
          </div>
        </div>
        <div className="appearance-product-presets">
          {THEME_PRESETS.filter((item) => item.profile).map((item) => {
            const active = productPresetActive(item.profile!)
            const spatial = item.profile === 'spatial'
            const preview = resolveAppearance({
              theme: item.theme, accent: spatial && prefs.material.preset !== 'matte' ? prefs.accent : item.accent,
              customAccent: spatial && prefs.material.preset !== 'matte' ? prefs.customAccent : item.accentHex,
              appearance: spatial ? (prefs.material.preset !== 'matte' ? prefs.appearance : defaultPrefs.appearance) : { secondaryAccentMode: 'inherited' },
            })
            const material = resolveMaterial(spatial ? (prefs.material.preset !== 'matte' ? prefs.material : defaultSpatialMaterial) : classicMaterial, readMaterialEnvironment(prefs.reduceTransparency))
            return <button type="button" key={item.id} className={`appearance-product-preset ${spatial ? 'is-spatial' : 'is-classic'} ${active ? 'is-active' : ''}`} data-tour="appearance-product-preset" aria-pressed={active} onClick={() => applyAppearance(item.profile!)}>
              <span className="appearance-preview" data-material-style={spatial ? 'optical' : 'solid'} aria-hidden="true" style={{ ...preview.tokens, ...material.tokens } as CSSProperties}>
                <span className="appearance-preview-nav material-surface" data-material-surface="sidebar">
                  <Icon name="home" size={14} /><Icon name="live" size={14} /><Icon name="film" size={14} />
                </span>
                <span className="appearance-preview-content">
                  <img src="/art/low-orbit.jpg" alt="" />
                  <span className="appearance-preview-transport material-surface" data-material-surface="playbackControls"><Icon name="play" size={11} /><span /></span>
                </span>
              </span>
              <span className="appearance-product-copy"><strong>{item.name}</strong><span>{item.description}</span></span>
              <span className="appearance-product-action">{active ? 'Preview selected' : 'Preview look'}</span>
            </button>
          })}
        </div>
        <div className="appearance-environment-row">
          <label htmlFor="appearance-environment">Spatial environment</label>
          <select id="appearance-environment" className="input" data-tour="appearance-environment" value={SPATIAL_ENVIRONMENTS.find(({ tint, secondary }) => prefs.appearance.environmentTint === tint && prefs.appearance.secondaryAccent === secondary)?.tint ?? ''} onChange={(event) => {
            const environment = SPATIAL_ENVIRONMENTS.find(({ tint }) => tint === event.target.value)
            if (!environment) return
            setPref('appearance', { ...prefs.appearance, environmentTint: environment.tint, secondaryAccent: environment.secondary, secondaryAccentMode: 'custom' })
          }}>
            <option value="" disabled>Custom environment</option>
            {SPATIAL_ENVIRONMENTS.map(({ name, tint }) => <option key={tint} value={tint}>{name}</option>)}
          </select>
          <small className="muted">Applies to translucent materials. Adjust colour and intensity below.</small>
        </div>
      </section>
      <Group title="My Looks">
        <Row title="Save this preview" hint="Looks save appearance settings for this profile. They do not include your library, sources, or other settings.">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="input" aria-label="Name this look" maxLength={48} value={newLookName} onChange={(event) => setNewLookName(event.target.value)} placeholder="Name this look" />
            <button type="button" className="btn btn-primary btn-small" disabled={!newLookName.trim() || Boolean(looksError)} onClick={saveCurrentLook}>Save look</button>
          </div>
        </Row>
        <Row title="Import or export looks" hint="Versioned JSON contains appearance values only and can be moved between profiles.">
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => importInput.current?.click()}>Import JSON</button>
            <button type="button" className="btn btn-secondary btn-small" onClick={exportLooks} disabled={looks.length === 0}>Export JSON</button>
            <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) importLooks(file); event.target.value = '' }} />
          </div>
        </Row>
        {looksError && <p className="field-error" role="alert">{looksError} Import a valid My Looks file to recover this list.</p>}
        {looks.map((look) => (
          <Row key={look.id} title={look.name} hint={`Saved ${new Date(look.updatedAt).toLocaleDateString()}`}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => { setDraft(look.settings); toast(`Previewing ${look.name}`) }}>Preview</button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => duplicateLook(look)}>Duplicate</button>
              {editingLook?.id === look.id ? <>
                <input className="input" aria-label={`Rename ${look.name}`} maxLength={48} value={editingLook.name} onChange={(event) => setEditingLook({ ...editingLook, name: event.target.value })} />
                <button type="button" className="btn btn-secondary btn-small" disabled={!editingLook.name.trim()} onClick={() => renameLook(look)}>Save name</button>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditingLook(null)}>Cancel</button>
              </> : <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditingLook({ id: look.id, name: look.name })}>Rename</button>}
              <button type="button" className="btn btn-ghost btn-small" onClick={() => { if (commitLooks(looks.filter((item) => item.id !== look.id))) toast(`Deleted ${look.name}`) }}>Delete</button>
            </div>
          </Row>
        ))}
        {looks.length === 0 && <p className="muted">No saved looks in this profile.</p>}
      </Group>
      <details className="appearance-customize">
        <summary data-tour="appearance-fine-tune">Fine-tune colours, surfaces, type, motion and layout</summary>
        <div className="appearance-customize-content">
      <section className="settings-section-card material-surface appearance-foundations" data-material-surface="settings" aria-labelledby="appearance-foundations-title">
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-foundations-title">Geometry, type and motion</h3>
            <p>These settings update the live preview and save to this profile when you choose Apply changes.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            setPref('geometry', defaultPrefs.geometry)
            setPref('typography', defaultPrefs.typography)
            setPref('motion', defaultPrefs.motion)
          }}>Reset</button>
        </div>
        <div className="appearance-foundations-grid">
          <div className="appearance-foundation-control">
            <label htmlFor="appearance-geometry-preset">Geometry preset</label>
            <select id="appearance-geometry-preset" value={prefs.geometry.preset} onChange={(event) => setPref('geometry', { ...prefs.geometry, preset: event.target.value as Prefs['geometry']['preset'], overrides: {} })}>
              {(['refined', 'soft', 'rounded', 'compact', 'custom'] as const).map((preset) => <option key={preset} value={preset}>{preset.charAt(0).toUpperCase() + preset.slice(1)}</option>)}
            </select>
            <small>Intensity {prefs.geometry.intensity}%</small>
            <input aria-label="Geometry intensity" type="range" min="0" max="100" step="5" value={prefs.geometry.intensity} onChange={(event) => setPref('geometry', { ...prefs.geometry, intensity: Number(event.target.value) })} />
          </div>
          <details className="appearance-foundation-advanced">
            <summary>Individual corner roles</summary>
            <div className="appearance-foundation-subgrid">
              {([
                ['structural', 'Structural surfaces'], ['floating', 'Floating surfaces'], ['control', 'Controls'],
                ['artwork', 'Artwork'], ['navigation', 'Navigation'], ['player', 'Player'],
              ] as const).map(([role, label]) => (
                <label className="appearance-foundation-control" key={role}>
                  <span>{label} <small>{resolvedGeometry.values[role]} px{prefs.geometry.overrides[role] === undefined ? ' · preset' : ' · custom'}</small></span>
                  <input aria-label={`${label} corner radius`} type="range" min="0" max={GEOMETRY_ROLE_MAX[role]} step="1" value={resolvedGeometry.values[role]} onChange={(event) => setPref('geometry', { ...prefs.geometry, preset: 'custom', overrides: { ...prefs.geometry.overrides, [role]: Number(event.target.value) } })} />
                </label>
              ))}
            </div>
          </details>
          <label className="appearance-foundation-control">
            <span>Text scale <small>{Math.round(prefs.typography.textScale)}%</small></span>
            <input aria-label="Global text scale" type="range" min="85" max="150" step="5" value={prefs.typography.textScale} onChange={(event) => setPref('typography', { ...prefs.typography, textScale: Number(event.target.value) })} data-tour="appearance-text-scale" />
          </label>
          <details className="appearance-foundation-advanced">
            <summary>Typography details</summary>
            <div className="appearance-foundation-subgrid">
              <label className="appearance-foundation-control">
                <span>Heading scale <small>{Math.round(prefs.typography.headingScale)}%</small></span>
                <input aria-label="Heading scale" type="range" min="85" max="130" step="5" value={prefs.typography.headingScale} onChange={(event) => setPref('typography', { ...prefs.typography, headingScale: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Supporting text <small>{Math.round(prefs.typography.supportingScale)}%</small></span>
                <input aria-label="Supporting text scale" type="range" min="85" max="150" step="5" value={prefs.typography.supportingScale} onChange={(event) => setPref('typography', { ...prefs.typography, supportingScale: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Line height <small>{prefs.typography.lineHeight.toFixed(2)}</small></span>
                <input aria-label="Text line height" type="range" min="1.3" max="1.8" step="0.05" value={prefs.typography.lineHeight} onChange={(event) => setPref('typography', { ...prefs.typography, lineHeight: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Font weight</span>
                <select aria-label="Font weight" value={prefs.typography.weight} onChange={(event) => setPref('typography', { ...prefs.typography, weight: event.target.value as Prefs['typography']['weight'] })}>
                  <option value="light">Light</option><option value="standard">Standard</option><option value="strong">Strong</option>
                </select>
              </label>
              <label className="appearance-foundation-control">
                <span>Typography density</span>
                <select aria-label="Typography density" value={prefs.typography.density} onChange={(event) => setPref('typography', { ...prefs.typography, density: event.target.value as Prefs['typography']['density'] })}>
                  <option value="standard">Standard</option><option value="compact">Compact</option>
                </select>
              </label>
            </div>
          </details>
          <label className="appearance-foundation-control">
            <span>Motion</span>
            <select aria-label="Motion intensity" value={prefs.motion.intensity} onChange={(event) => setPref('motion', { ...prefs.motion, intensity: event.target.value as Prefs['motion']['intensity'] })} data-tour="appearance-motion">
              <option value="full">Full</option><option value="refined">Refined</option><option value="minimal">Minimal</option><option value="reduced">Reduced</option>
            </select>
            <small>System reduced-motion preference always takes priority.</small>
          </label>
        </div>
        <div className="appearance-foundation-preview" aria-label="Live geometry and typography preview">
          <div className="appearance-foundation-preview-panel" style={{ borderRadius: 'var(--geometry-radius-floating-panel)' }}>
            <strong className="type-section-title">Cinema, shaped around you</strong>
            <p className="type-supporting">A live preview of your text settings and nested surface corners.</p>
            <button type="button" className="btn btn-primary">Preview action</button>
          </div>
          <span className="appearance-preview-chip" style={{ borderRadius: 'var(--geometry-radius-control)' }}>Control</span>
          <span className="appearance-preview-art" style={{ borderRadius: 'var(--geometry-radius-artwork)' }} aria-hidden="true" />
        </div>
      </section>
      {/* Theme */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-curated-visual-presets">
        <h3 className="settings-card-title">Theme</h3>
        <div className="settings-theme-cards-grid" role="radiogroup" aria-label="Theme mode" data-tour="appearance-theme">
          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'dark' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'dark')
              setPref('theme', 'dark')
            }}
            aria-checked={currentThemeMode === 'dark'}
            role="radio"
          >
            {currentThemeMode === 'dark' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="moon" size={24} />
            <span className="settings-theme-name">Dark</span>
            <span className="settings-theme-sub">Kinora Deep Black</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'midnight' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'midnight')
              setPref('theme', 'midnight')
            }}
            aria-checked={currentThemeMode === 'midnight'}
            role="radio"
          >
            {currentThemeMode === 'midnight' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="star" size={24} />
            <span className="settings-theme-name">Midnight</span>
            <span className="settings-theme-sub">Deep Nocturnal Navy</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'dim' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'dim')
              setPref('theme', 'dim')
            }}
            aria-checked={currentThemeMode === 'dim'}
            role="radio"
          >
            {currentThemeMode === 'dim' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="desktop" size={24} />
            <span className="settings-theme-name">Dim</span>
            <span className="settings-theme-sub">Warm Muted Graphite</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'slate' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'slate')
              setPref('theme', 'slate')
            }}
            aria-checked={currentThemeMode === 'slate'}
            role="radio"
          >
            {currentThemeMode === 'slate' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="film" size={24} />
            <span className="settings-theme-name">Slate</span>
            <span className="settings-theme-sub">Mineral Cold Grey</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'oled' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'oled')
              setPref('theme', 'oled')
            }}
            aria-checked={currentThemeMode === 'oled'}
            role="radio"
          >
            {currentThemeMode === 'oled' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="sparkles" size={24} />
            <span className="settings-theme-name">OLED</span>
            <span className="settings-theme-sub">Absolute Pure Black</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'light' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'light')
              setPref('theme', 'light')
            }}
            aria-checked={currentThemeMode === 'light'}
            role="radio"
          >
            {currentThemeMode === 'light' && (
              <span className="settings-theme-badge"><Icon name="check" size={11} /></span>
            )}
            <Icon name="sun" size={24} />
            <span className="settings-theme-name">Light</span>
            <span className="settings-theme-sub">Daylight High Contrast</span>
          </button>

          <button
            type="button"
            className={`settings-theme-option-card ${currentThemeMode === 'system' ? 'is-active' : ''}`}
            onClick={() => {
              setPref('themeMode', 'system')
            }}
            aria-checked={currentThemeMode === 'system'}
            role="radio"
          >
            {currentThemeMode === 'system' && (
              <span className="settings-theme-badge"><Icon name="desktop" size={11} /></span>
            )}
            <Icon name="desktop" size={24} />
            <span className="settings-theme-name">System</span>
            <span className="settings-theme-sub">Follow your OS setting</span>
          </button>
        </div>
      </div>

      {/* Accent Colour */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-accent-colour">
        <h3 className="settings-card-title">Accent Colour</h3>
        <div className="settings-swatches-row" role="radiogroup" aria-label="Accent colour">
          {(Object.entries(ACCENTS) as [AccentName, string][]).map(([name, hex]) => {
            const isActive = prefs.accent === name
            return (
              <button
                key={name}
                type="button"
                className={`settings-swatch-btn ${isActive ? 'is-active' : ''}`}
                style={{ background: hex }}
                onClick={() => setPref('accent', name)}
                aria-label={`Accent ${name}`}
                aria-checked={isActive}
                role="radio"
                title={name[0]!.toUpperCase() + name.slice(1)}
              >
                {isActive && <Icon name="check" size={14} />}
              </button>
            )
          })}
          <label className={`settings-swatch-custom ${prefs.accent === 'custom' ? 'is-active' : ''}`} title="Custom colour picker">
            <Icon name="colorPicker" size={16} />
            <input
              type="color"
              value={prefs.customAccent}
              onChange={(e) => {
                const hex = safeHex(e.target.value)
                if (hex) {
                  setPref('customAccent', hex)
                  setPref('accent', 'custom')
                }
              }}
              aria-label="Custom accent colour"
            />
          </label>
        </div>
      </div>

      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-colour-environment">
        <h3 className="settings-card-title">Colour environment</h3>
        <div className="settings-toggle-row">
          <span className="settings-toggle-info">
            <span className="settings-toggle-title">Accent distribution</span>
            <span className="settings-toggle-desc">{prefs.appearance.accentDistribution === 'minimal' ? 'Keeps accent on actions, progress and focus.' : prefs.appearance.accentDistribution === 'immersive' ? 'Adds restrained palette tint to surfaces and lighting.' : prefs.appearance.accentDistribution === 'custom' ? 'Set accent influence for each application role.' : 'Balances navigation, selections and supporting surfaces.'}</span>
          </span>
          <select
            className="ds-select"
            aria-label="Accent distribution"
            value={prefs.appearance.accentDistribution}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, accentDistribution: event.target.value as Prefs['appearance']['accentDistribution'] })}
          >
            <option value="minimal">Minimal</option>
            <option value="balanced">Balanced</option>
            <option value="immersive">Immersive</option>
            <option value="custom">Custom</option>
          </select>
        </div>
        <div className="settings-toggle-row">
          <span className="settings-toggle-info">
            <span className="settings-toggle-title">Accent intensity</span>
            <span className="settings-toggle-desc">Adjust accent highlights and illumination.</span>
          </span>
          <input
            type="range" min="0" max="1" step="0.05"
            aria-label="Accent intensity"
            value={prefs.appearance.accentIntensity}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, accentIntensity: Number(event.target.value) })}
          />
        </div>
        <div className="settings-toggle-row">
          <span className="settings-toggle-info">
            <span className="settings-toggle-title">Secondary accent</span>
            <span className="settings-toggle-desc">A companion hue for selected highlights and material tint.</span>
          </span>
          <select
            className="ds-select"
            aria-label="Secondary accent source"
            value={prefs.appearance.secondaryAccentMode}
            onChange={(event) => {
              const mode = event.target.value as Prefs['appearance']['secondaryAccentMode']
              setPref('appearance', { ...prefs.appearance, secondaryAccentMode: mode, secondaryAccent: mode === 'custom' ? resolvedAppearance.secondary : null })
            }}
          >
            <option value="automatic">Automatic companion</option>
            <option value="inherited" disabled={!inheritedPreset}>Inherit preset colour</option>
            <option value="custom">Custom override</option>
          </select>
          <input
            type="color" aria-label="Secondary accent colour"
            value={prefs.appearance.secondaryAccentMode === 'custom' ? prefs.appearance.secondaryAccent ?? resolvedAppearance.secondary : resolvedAppearance.secondary}
            disabled={prefs.appearance.secondaryAccentMode !== 'custom'}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, secondaryAccentMode: 'custom', secondaryAccent: safeHex(event.target.value) })}
          />
          <span className="settings-appearance-value" aria-live="polite">
            {prefs.appearance.secondaryAccentMode === 'custom' ? 'Custom override' : prefs.appearance.secondaryAccentMode === 'inherited' && inheritedPreset ? `Inherited from ${inheritedPreset.name}` : 'Automatic companion'}: {resolvedAppearance.secondary.toUpperCase()}
          </span>
          {prefs.appearance.secondaryAccentMode !== 'automatic' && <button type="button" className="btn btn-secondary" onClick={() => setPref('appearance', { ...prefs.appearance, secondaryAccentMode: 'automatic', secondaryAccent: null })}>Reset to Automatic</button>}
        </div>
        <div className="settings-toggle-row">
          <span className="settings-toggle-info">
            <span className="settings-toggle-title">Environmental tint</span>
            <span className="settings-toggle-desc">Immersive derives a restrained tint automatically. Choose a colour to override it.</span>
          </span>
          <input
            type="color" aria-label="Environmental tint colour"
            value={prefs.appearance.environmentTint ?? '#6b7280'}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, environmentTint: safeHex(event.target.value) })}
          />
          {prefs.appearance.environmentTint && <button type="button" className="btn btn-secondary" onClick={() => setPref('appearance', { ...prefs.appearance, environmentTint: null })}>Clear tint</button>}
        </div>
        {prefs.appearance.accentDistribution === 'custom' && <div className="settings-appearance-roles" aria-label="Custom accent role influence">
          <div className="settings-appearance-roles-heading">
            <div><strong>Role influence</strong><span>Unchanged roles inherit Balanced defaults. Focus colours stay contrast-checked.</span></div>
            {Object.keys(prefs.appearance.roleOverrides).length > 0 && <button type="button" className="btn btn-secondary" onClick={() => setPref('appearance', { ...prefs.appearance, roleOverrides: {} })}>Reset all roles</button>}
          </div>
          {ACCENT_ROLES.map((role: AccentRole) => {
            const override = prefs.appearance.roleOverrides[role]
            const value = override ?? defaultAccentRoleValue('balanced', role)
            return <div className="settings-appearance-role" key={role}>
              <label htmlFor={`accent-role-${role}`}>{ACCENT_ROLE_LABELS[role]}<small>{override === undefined ? 'Inherited' : 'Custom'}</small></label>
              <input id={`accent-role-${role}`} type="range" min="0" max="100" step="5" value={Math.round(value * 100)} aria-valuetext={`${Math.round(value * 100)} percent accent influence`} onChange={(event) => setPref('appearance', { ...prefs.appearance, roleOverrides: { ...prefs.appearance.roleOverrides, [role]: Number(event.target.value) / 100 } })} />
              <output htmlFor={`accent-role-${role}`}>{Math.round(value * 100)}%</output>
              {override !== undefined && <button type="button" className="btn btn-secondary" aria-label={`Reset ${ACCENT_ROLE_LABELS[role]} to inherited`} onClick={() => {
                const roleOverrides = { ...prefs.appearance.roleOverrides }
                delete roleOverrides[role]
                setPref('appearance', { ...prefs.appearance, roleOverrides })
              }}>Reset</button>}
            </div>
          })}
        </div>}
      </div>

      <details className="settings-section-card material-surface appearance-material-disclosure" id="set-material-glass" data-material-surface="settings">
        <summary className="settings-card-title">Material and Glass <span>Advanced surface controls</span></summary>
        <p className="settings-toggle-desc">Materials control tint, translucency, filtering and optical depth. Each surface applies its own legibility limit while keeping your requested values.</p>
        <div className="settings-toggle-row">
          <label className="settings-toggle-info" htmlFor="material-preset"><span className="settings-toggle-title">Material preset</span><span className="settings-toggle-desc">Presets reset global values and retain surface overrides. Theme and accent stay unchanged.</span></label>
          <select id="material-preset" className="ds-select" value={prefs.material.preset} onChange={(event) => {
            const preset = event.target.value as keyof typeof MATERIAL_PRESETS
            setPref('material', { ...prefs.material, preset, values: { ...materialPresetValues(preset), tier: prefs.material.values.tier } })
          }}>
            {Object.entries(MATERIAL_PRESETS).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
          </select>
        </div>
        <div className="settings-material-global">
          <MaterialRange label="Background opacity" property="opacity" min={35} max={100} step={1} value={prefs.material.values.opacity * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'opacity', value / 100)} />
          <p className="settings-appearance-value">{resolvedMaterial.customised ? 'Customised preset' : 'Preset defaults'}: requested opacity {Math.round(resolvedMaterial.requested.opacity * 100)}% ({Math.round((1 - resolvedMaterial.requested.opacity) * 100)}% transparent); global effective opacity {Math.round(resolvedMaterial.effective.opacity * 100)}%. Active tier: {resolvedMaterial.effective.tier}.</p>
          <MaterialRange label="Backdrop blur" property="blur" min={0} max={32} step={1} value={prefs.material.values.blur} unit="px" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'blur', value)} />
          <details className="settings-material-advanced"><summary>Advanced material controls</summary>
            <MaterialRange label="Backdrop saturation" property="saturation" min={75} max={130} step={1} value={prefs.material.values.saturation * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'saturation', value / 100)} />
            <MaterialRange label="Tint intensity" property="tint" min={0} max={50} step={1} value={prefs.material.values.tint * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'tint', value / 100)} />
            <MaterialRange label="Edge visibility" property="edge" min={0} max={100} step={1} value={prefs.material.values.edge * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'edge', value / 100)} />
            <MaterialRange label="Edge highlight" property="highlight" min={0} max={100} step={1} value={prefs.material.values.highlight * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'highlight', value / 100)} />
            <MaterialRange label="Reflection" property="reflection" min={0} max={100} step={1} value={prefs.material.values.reflection * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'reflection', value / 100)} />
            <MaterialRange label="Shadow" property="shadow" min={0} max={100} step={1} value={prefs.material.values.shadow * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'shadow', value / 100)} />
            <MaterialRange label="Elevation" property="elevation" min={0} max={100} step={1} value={prefs.material.values.elevation * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'elevation', value / 100)} />
            <MaterialRange label="Material depth" property="depth" min={0} max={100} step={1} value={prefs.material.values.depth * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'depth', value / 100)} />
            <MaterialRange label="Ambient illumination" property="ambient" min={0} max={100} step={1} value={prefs.material.values.ambient * 100} unit="%" onChange={(value) => updateMaterialValue(prefs.material, setPref, 'ambient', value / 100)} />
            <label className="settings-toggle-row"><span className="settings-toggle-info"><span className="settings-toggle-title">Performance tier</span><span className="settings-toggle-desc">Full and balanced can blur. Lightweight and solid avoid backdrop sampling.</span></span><select className="ds-select" value={prefs.material.values.tier} onChange={(event) => setPref('material', { ...prefs.material, values: { ...prefs.material.values, tier: event.target.value as MaterialConfig['values']['tier'] } })}><option value="full">Full optical</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid fallback</option></select></label>
          </details>
        </div>
        <div className="settings-material-surfaces">
          <div className="settings-toggle-row">
            <label className="settings-toggle-info" htmlFor="material-surface"><span className="settings-toggle-title">Application surface</span><span className="settings-toggle-desc">Each surface inherits its material role unless a property is overridden.</span></label>
            <select id="material-surface" className="ds-select" value={materialSurface} onChange={(event) => setMaterialSurface(event.target.value as MaterialSurface)}>
              {MATERIAL_ACTIVE_SURFACES.map((id) => { const [role, label] = MATERIAL_SURFACES[id]; return <option key={id} value={id}>{label} - {role}</option> })}
            </select>
          </div>
          <MaterialRange label="Surface opacity" property="opacity" min={35} max={100} step={1} value={selectedMaterial.requested.opacity * 100} unit="%" inherited={selectedMaterial.inheritance.opacity === 'surface' ? false : selectedMaterial.inheritance.opacity} onChange={(value) => updateSurfaceValue(prefs.material, setPref, materialSurface, 'opacity', value / 100)} onReset={() => resetSurfaceProperty(prefs.material, setPref, materialSurface, 'opacity')} />
          <MaterialRange label="Surface blur" property="blur" min={0} max={32} step={1} value={selectedMaterial.requested.blur} unit="px" inherited={selectedMaterial.inheritance.blur === 'surface' ? false : selectedMaterial.inheritance.blur} onChange={(value) => updateSurfaceValue(prefs.material, setPref, materialSurface, 'blur', value)} onReset={() => resetSurfaceProperty(prefs.material, setPref, materialSurface, 'blur')} />
          <p className="settings-appearance-value">Requested opacity {Math.round(selectedMaterial.requested.opacity * 100)}% ({Math.round((1 - selectedMaterial.requested.opacity) * 100)}% transparent); effective opacity {Math.round(selectedMaterial.effective.opacity * 100)}% ({Math.round((1 - selectedMaterial.effective.opacity) * 100)}% transparent). Requested blur {selectedMaterial.requested.blur.toFixed(1)}px; effective blur {selectedMaterial.effective.blur.toFixed(1)}px. {selectedMaterial.inheritance.opacity === 'surface' ? 'Opacity comes from this surface override.' : `Opacity inherits ${selectedMaterial.inheritance.opacity}.`}</p>
          {selectedMaterial.constraints.length > 0 && <ul className="settings-appearance-value" aria-label="Material constraints">{selectedMaterial.constraints.map((constraint) => <li key={constraint}>{constraint}</li>)}</ul>}
          <p className="settings-appearance-value">Backdrop filter: {selectedMaterial.renderingCapabilities.backdropFilter ? 'supported' : 'unsupported'}; sampling: {selectedMaterial.renderingCapabilities.backdropSampling ? 'active' : 'off'}. {selectedMaterial.unsupportedProperties.length > 0 && `Not currently rendered: ${selectedMaterial.unsupportedProperties.join(', ')}.`}</p>
          <details className="settings-material-advanced"><summary>Override other material properties</summary>
            {(['saturation', 'tint', 'edge', 'highlight', 'reflection', 'shadow', 'elevation', 'depth', 'ambient'] as MaterialProperty[]).map((property) => {
              const value = selectedMaterial.requested[property]
              const [min, max] = property === 'saturation' ? [75, 130] : [0, 100]
              return <MaterialRange key={property} label={property[0]!.toUpperCase() + property.slice(1)} property={property} min={min} max={max} step={1} value={value * 100} unit="%" inherited={selectedMaterial.inheritance[property] === 'surface' ? false : selectedMaterial.inheritance[property]} onChange={(next) => updateSurfaceValue(prefs.material, setPref, materialSurface, property, next / 100)} onReset={() => resetSurfaceProperty(prefs.material, setPref, materialSurface, property)} />
            })}
          </details>
          <div className="settings-material-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setPref('material', { ...prefs.material, surfaces: { ...prefs.material.surfaces, [materialSurface]: {} } })}>Inherit role defaults</button>
            <button type="button" className="btn btn-secondary" onClick={() => { const surfaces = { ...prefs.material.surfaces }; delete surfaces[materialSurface]; setPref('material', { ...prefs.material, surfaces }) }}>Reset surface</button>
            <button type="button" className="btn btn-secondary" onClick={() => setPref('material', defaultSpatialMaterial)}>Reset all materials</button>
            <button type="button" className="btn btn-secondary" onClick={() => setPref('material', { ...prefs.material, surfaces: {} })}>Clear all overrides</button>
          </div>
          <div className="settings-material-previews" aria-label="Material previews on contrasting backdrops">
            {(['bright', 'dark', 'complex'] as const).map((scene) => <div className={`material-preview-backdrop ${scene}`} key={scene}>
              <span>{scene === 'bright' ? 'Bright artwork' : scene === 'dark' ? 'Dark artwork' : 'Detailed scene'}</span>
              <div className="material-surface material-preview-sample" data-material-surface={materialSurface}>
                <strong>{MATERIAL_SURFACES[materialSurface][1]}</strong>
                <span>Illustrative film · 2026</span>
                <div className="material-preview-controls"><Button size="small" variant="primary">Play</Button><Button size="small" variant="secondary">Details</Button></div>
              </div>
            </div>)}
          </div>
        </div>
      </details>

      {/* Layout */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-layout-mode">
        <h3 className="settings-card-title">Layout</h3>
        <div className="settings-layout-cards-grid" role="radiogroup" aria-label="Layout mode">
          <button
            type="button"
            className={`settings-layout-option-card ${prefs.layoutMode === 'standard' ? 'is-active' : ''}`}
            onClick={() => { setPref('layoutMode', 'standard'); setPref('viewMode', 'desktop') }}
            role="radio"
            aria-checked={prefs.layoutMode === 'standard'}
          >
            {prefs.layoutMode === 'standard' && (
              <span className="settings-layout-badge"><Icon name="check" size={10} /></span>
            )}
            <Icon name="layoutSidebar" size={22} />
            <span className="settings-layout-title">Standard</span>
            <span className="settings-layout-sub">Sidebar + Content</span>
          </button>

          <button
            type="button"
            className={`settings-layout-option-card ${prefs.layoutMode === 'compact' ? 'is-active' : ''}`}
            onClick={() => { setPref('layoutMode', 'compact'); setPref('viewMode', 'desktop') }}
            role="radio"
            aria-checked={prefs.layoutMode === 'compact'}
          >
            {prefs.layoutMode === 'compact' && (
              <span className="settings-layout-badge"><Icon name="check" size={10} /></span>
            )}
            <Icon name="layoutCompact" size={22} />
            <span className="settings-layout-title">Compact</span>
            <span className="settings-layout-sub">More content</span>
          </button>

          <button
            type="button"
            className={`settings-layout-option-card ${prefs.layoutMode === 'wide' ? 'is-active' : ''}`}
            onClick={() => { setPref('layoutMode', 'wide'); setPref('viewMode', 'desktop') }}
            role="radio"
            aria-checked={prefs.layoutMode === 'wide'}
          >
            {prefs.layoutMode === 'wide' && (
              <span className="settings-layout-badge"><Icon name="check" size={10} /></span>
            )}
            <Icon name="layoutWide" size={22} />
            <span className="settings-layout-title">Wide</span>
            <span className="settings-layout-sub">Expanded content</span>
          </button>

          <button
            type="button"
            className={`settings-layout-option-card ${prefs.layoutMode === 'tv' ? 'is-active' : ''}`}
            onClick={() => { setPref('layoutMode', 'tv'); setPref('viewMode', 'tv') }}
            role="radio"
            aria-checked={prefs.layoutMode === 'tv'}
          >
            {prefs.layoutMode === 'tv' && (
              <span className="settings-layout-badge"><Icon name="check" size={10} /></span>
            )}
            <Icon name="desktop" size={22} />
            <span className="settings-layout-title">TV Mode</span>
            <span className="settings-layout-sub">10ft / Remote style</span>
          </button>
        </div>
      </div>

      {/* Display Options */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-display-options">
        <h3 className="settings-card-title">Display Options</h3>
        <div className="settings-toggles-list">
          <div className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="desktop" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Show artwork backgrounds on pages</p>
                <p className="settings-toggle-desc">Display cinematic backgrounds where available</p>
              </div>
            </div>
            <label className="settings-switch-control">
              <input
                type="checkbox"
                aria-label="Show artwork backgrounds on pages"
                checked={prefs.showArtworkBackgrounds}
                onChange={(e) => setPref('showArtworkBackgrounds', e.target.checked)}
              />
              <span className="settings-switch-slider" />
            </label>
          </div>

          <div className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="playOutline" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Animated transitions</p>
                <p className="settings-toggle-desc">Smooth page and element animations</p>
              </div>
            </div>
            <label className="settings-switch-control">
              <input
                type="checkbox"
                aria-label="Animated transitions"
                checked={prefs.animatedTransitions}
                onChange={(e) => setPref('animatedTransitions', e.target.checked)}
              />
              <span className="settings-switch-slider" />
            </label>
          </div>

          <div className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="activity" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Reduce motion</p>
                <p className="settings-toggle-desc">Minimise animations and effects</p>
              </div>
            </div>
            <label className="settings-switch-control">
              <input
                type="checkbox"
                aria-label="Reduce motion"
                checked={prefs.reduceMotion}
                onChange={(e) => setPref('reduceMotion', e.target.checked)}
              />
              <span className="settings-switch-slider" />
            </label>
          </div>

          <div className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="layers" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Reduce transparency</p>
                <p className="settings-toggle-desc">Use solid surfaces and less background blur</p>
              </div>
            </div>
            <label className="settings-switch-control">
              <input
                type="checkbox"
                aria-label="Reduce transparency"
                checked={prefs.reduceTransparency}
                onChange={(e) => setPref('reduceTransparency', e.target.checked)}
              />
              <span className="settings-switch-slider" />
            </label>
          </div>

          <div className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="star" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Show media ratings</p>
                <p className="settings-toggle-desc">Display IMDb, TMDb and other ratings</p>
              </div>
            </div>
            <label className="settings-switch-control">
              <input
                type="checkbox"
                aria-label="Show media ratings"
                checked={prefs.showMediaRatings}
                onChange={(e) => setPref('showMediaRatings', e.target.checked)}
              />
              <span className="settings-switch-slider" />
            </label>
          </div>
        </div>
      </div>

      {/* Visual Presets, Typography, Density and Live Preview */}
      <div className="settings-appearance-addons">
        <SettingsAsidePanel activeSection="appearance" />
      </div>
        </div>
      </details>
    </>
  )
}



function SubtitlesSection({
  prefs,
  setPref,
  toggle,
}: {
  prefs: Prefs
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void
  toggle: (key: BoolPref, title: string, hint?: string, pending?: boolean) => ReactNode
}) {
  const toast = useToast()
  const [subColor, setSubColor] = useState(() => {
    try { return localStorage.getItem('kinora.sub_color.v1') ?? '#ffffff' } catch { return '#ffffff' }
  })
  const [subBgOpacity, setSubBgOpacity] = useState(() => {
    try { return localStorage.getItem('kinora.sub_bg_opacity.v1') ?? '0.75' } catch { return '0.75' }
  })

  const updateSubColor = (c: string) => {
    try {
      localStorage.setItem('kinora.sub_color.v1', c)
      setSubColor(c)
    } catch {
      toast('Could not save subtitle appearance')
    }
  }

  const updateSubOpacity = (op: string) => {
    try {
      localStorage.setItem('kinora.sub_bg_opacity.v1', op)
      setSubBgOpacity(op)
    } catch {
      toast('Could not save subtitle appearance')
    }
  }

  return (
    <>
      <Group title="Subtitle Preferences">
        {toggle('subtitles', 'Show subtitles by default')}
        <Row title="Language" hint="Used when a stream offers subtitles." htmlFor="sub-lang">
          <select id="sub-lang" className="select" value={prefs.subtitleLanguage} onChange={(e) => setPref('subtitleLanguage', e.target.value)}>
            {['English', 'English (SDH)', 'French', 'Spanish', 'German'].map((l) => <option key={l}>{l}</option>)}
          </select>
        </Row>
      </Group>

      <Group title="Subtitle Styling Studio">
        <Row title="Size">
          <Segmented label="Subtitle size" value={prefs.subtitleSize} onChange={(v) => setPref('subtitleSize', v)} options={[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }]} />
        </Row>
        <Row title="Style">
          <Segmented label="Subtitle style" value={prefs.subtitleStyle} onChange={(v) => setPref('subtitleStyle', v)} options={[{ value: 'shadow', label: 'Shadow' }, { value: 'outline', label: 'Outline' }, { value: 'boxed', label: 'Boxed' }]} />
        </Row>
        <Row title="Font Color" hint="Select color for subtitle caption text">
          <div style={{ display: 'flex', gap: 8 }}>
            {[
              { label: 'White', color: '#ffffff' },
              { label: 'Yellow', color: '#fde047' },
              { label: 'Cyan', color: '#67e8f9' },
              { label: 'Green', color: '#86efac' },
            ].map((sw) => (
              <button
                key={sw.color}
                type="button"
                className={`chip ${subColor === sw.color ? 'is-active' : ''}`}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                onClick={() => updateSubColor(sw.color)}
              >
                <span style={{ width: 12, height: 12, borderRadius: '50%', background: sw.color, display: 'inline-block', border: '1px solid rgba(0,0,0,0.3)' }} />
                <span>{sw.label}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row title="Background Box Opacity" hint="Opacity of background box behind caption text">
          <Segmented
            label="Background Box Opacity"
            value={subBgOpacity}
            onChange={updateSubOpacity}
            options={[
              { value: '0', label: 'None (0%)' },
              { value: '0.4', label: 'Soft (40%)' },
              { value: '0.75', label: 'Standard (75%)' },
              { value: '1', label: 'Opaque (100%)' },
            ]}
          />
        </Row>
      </Group>

      <Group title="Live Subtitle Studio Preview">
        <div className="sub-preview subtitle-preview-box" aria-label="Subtitle preview" style={{ position: 'relative', overflow: 'hidden', borderRadius: 'var(--r-m)' }}>
          <img src="/art/kingsmoor-2.jpg" alt="" style={{ width: '100%', display: 'block' }} />
          <div style={{ position: 'absolute', bottom: 18, left: 16, right: 16, textAlign: 'center' }}>
            <span
              className={`sub-line sub-${prefs.subtitleSize} sub-${prefs.subtitleStyle}`}
              style={{
                color: subColor,
                backgroundColor: prefs.subtitleStyle === 'boxed' ? `rgba(0, 0, 0, ${subBgOpacity})` : undefined,
                padding: '4px 12px',
                borderRadius: 4,
              }}
            >
              A letter, addressed to me. Dated forty years ago.
            </span>
          </div>
        </div>
      </Group>
    </>
  )
}

function NotificationsSection() {
  const store = useStore()
  const { prefs, setPref } = store
  const remindersCount = store.library.reminders?.length ?? 0
  const [permission, setPermission] = useState<string>(() => {
    return typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  })

  const requestPermission = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const perm = await Notification.requestPermission()
        setPermission(perm)
      } catch {}
    }
  }

  return (
    <>
      <Group title="Programme Reminders">
        <Row title="Upcoming Programme Alerts" hint="Show on-screen alerts 5 minutes before scheduled programmes begin airing.">
          <Switch
            label="Upcoming programme alerts"
            checked={prefs.reminderAlerts}
            onChange={(v) => setPref('reminderAlerts', v)}
          />
        </Row>
        <Row title="Active Reminders" hint="Number of upcoming programmes scheduled for reminder notification.">
          <span className="muted">{remindersCount === 1 ? '1 programme' : `${remindersCount} programmes`}</span>
        </Row>
      </Group>

      <Group title="DVR & Recording Notifications">
        <Row title="Recording Alerts" hint="Notify when a scheduled DVR recording begins capturing or completes.">
          <Switch
            label="Recording alerts"
            checked={prefs.recordingAlerts}
            onChange={(v) => setPref('recordingAlerts', v)}
          />
        </Row>
      </Group>

      <Group title="System & Source Notices">
        <Row title="Background Refresh Alerts" hint="Notify when playlist sources or XMLTV guides finish refreshing.">
          <Switch
            label="Background refresh alerts"
            checked={prefs.refreshAlerts}
            onChange={(v) => setPref('refreshAlerts', v)}
          />
        </Row>
        <Row title="Desktop Alerts" hint="Deliver native desktop notifications when programmes air or recordings start.">
          {permission === 'granted' ? (
            <span className="muted">Enabled</span>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={requestPermission}
            >
              Enable Desktop Alerts
            </button>
          )}
        </Row>
      </Group>
    </>
  )
}

function ShortcutsSection() {
  return (
    <>
      <InputControllerSettings />

      <Group title="Playback & Navigation Shortcuts">
        <Row title="Play / Pause" hint="Toggle active playback.">
          <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>Space</kbd>
        </Row>
        <Row title="Fullscreen" hint="Enter or exit fullscreen video mode.">
          <span style={{ display: 'flex', gap: 6 }}>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>F</kbd>
            <span className="faint">or</span>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>Esc</kbd>
          </span>
        </Row>
        <Row title="Mute Volume" hint="Toggle audio output muting.">
          <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>M</kbd>
        </Row>
        <Row title="Seek -10s / +10s" hint="Jump backward or forward by 10 seconds.">
          <span style={{ display: 'flex', gap: 6 }}>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>←</kbd>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>→</kbd>
          </span>
        </Row>
        <Row title="Volume Level" hint="Increase or decrease audio volume.">
          <span style={{ display: 'flex', gap: 6 }}>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>↑</kbd>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>↓</kbd>
          </span>
        </Row>
        <Row title="Subtitles" hint="Toggle primary subtitle track.">
          <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>C</kbd>
        </Row>
      </Group>

      <Group title="Channel & 10-Foot Remote Navigation">
        <Row title="Direct Channel Keypad" hint="Type numbers (0-9) on remote or keyboard to tune directly.">
          <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>0 - 9</kbd>
        </Row>
        <Row title="Next / Previous Channel" hint="Tune up or down through the current channel list.">
          <span style={{ display: 'flex', gap: 6 }}>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>Page Up</kbd>
            <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>Page Down</kbd>
          </span>
        </Row>
        <Row title="Directional Remote" hint="Navigate menus and guides in 10-foot TV mode.">
          <span className="muted">D-Pad / Arrow Keys + OK / Enter</span>
        </Row>
        <Row title="Back / Return" hint="Return to previous screen or close sheet.">
          <kbd className="kbd" style={{ padding: '2px 8px', borderRadius: 4, background: 'var(--surface-3)', border: '1px solid var(--line)' }}>Esc</kbd>
        </Row>
      </Group>

      <Group title="TV Remote Dedicated Color Buttons">
        <Row title="Red Button (F1)" hint="Instant jump to Library and Favourites.">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#ef4444' }} aria-hidden="true" />
            <span className="muted">Library / Favourites</span>
          </span>
        </Row>
        <Row title="Green Button (F2)" hint="Instant jump to Live TV Programme Guide.">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#10b981' }} aria-hidden="true" />
            <span className="muted">Live TV Guide</span>
          </span>
        </Row>
        <Row title="Yellow Button (F3)" hint="Open Universal Command Palette and Search.">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#f59e0b' }} aria-hidden="true" />
            <span className="muted">Command Palette</span>
          </span>
        </Row>
        <Row title="Blue Button (F4)" hint="Instant jump to Sources and Catalogue Discovery.">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#3b82f6' }} aria-hidden="true" />
            <span className="muted">Sources & Discovery</span>
          </span>
        </Row>
      </Group>
    </>
  )
}

function PrivacySection() {
  return (
    <>
      <Group title="Security & Network Boundaries">
        <Row title="Strict Guarded Resolver" hint="All network connections strictly bypass system proxies and refuse private, loopback, or LAN destinations.">
          <span className="muted" style={{ color: 'var(--success, #22c55e)' }}>Active (Rust Enforced)</span>
        </Row>
        <Row title="Stream Address Obfuscation" hint="Upstream stream addresses and private tokens are rewritten into opaque 128-bit handles and never exposed to the DOM or logs.">
          <span className="muted" style={{ color: 'var(--success, #22c55e)' }}>Active (kstream://)</span>
        </Row>
        <Row title="Encrypted Credential Vault" hint="Provider credentials and parental PINs are stored in an encrypted local vault with strict filesystem permissions (0700/0600).">
          <span className="muted" style={{ color: 'var(--success, #22c55e)' }}>AES-256-GCM Vault</span>
        </Row>
      </Group>

      <Group title="Telemetry & Data Collection">
        <Row title="Application Telemetry" hint="Kinora collects zero tracking data, analytics, or behavioral telemetry. No analytics SDKs exist in the binary.">
          <span className="muted">Zero Telemetry (Strict)</span>
        </Row>
        <Row title="Crash Reports" hint="Crash dumps remain strictly local and are never transmitted over the network without explicit user consent.">
          <span className="muted">Local Only</span>
        </Row>
      </Group>
    </>
  )
}

function Section({ id }: { id: string }) {
  const store = useStore()
  const profileId = store.activeProfile?.id ?? 'default'
  const [bingeSettings, setBingeSettings] = useState(() => loadBingeSettings(profileId))
  const [params] = useSearchParams()
  const highlight = params.get('highlight')

  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => {
      const el = document.getElementById(highlight)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.classList.add('is-settings-highlighted')
        setTimeout(() => el.classList.remove('is-settings-highlighted'), 3000)
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [highlight])

  const { prefs, setPref } = store
  const toggle = (key: BoolPref, title: string, hint?: string, pending?: boolean) => (
    <Row title={title} hint={hint} pending={pending}>
      <Switch checked={prefs[key]} onChange={(v) => setPref(key, v)} label={title} />
    </Row>
  )

  switch (id) {
    case 'appearance':
      return <AppearanceSection prefs={prefs} applyPrefs={store.importPrefs} profileId={store.activeProfile.id} />
    case 'playback':
      return (
        <>
          <Group title="Picture">
            <Row title="Streaming quality" hint="Auto picks the best your connection can hold. A lower choice caps it, for streams that offer several qualities." htmlFor="quality">
              <DropdownSelect
                id="quality"
                align="right"
                value={prefs.quality}
                onChange={(val) => setPref('quality', val as Prefs['quality'])}
                ariaLabel="Streaming quality"
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: '2160p', label: '4K (2160p)' },
                  { value: '1080p', label: '1080p' },
                  { value: '720p', label: '720p' },
                  { value: '480p', label: '480p, saves data' },
                ]}
              />
            </Row>
          </Group>
          <SystemVideo />
          <Group title="Watching & Binge Mode">
            <Row title="When reopening a title" hint="What happens when you play something you have started.">
              <Segmented label="Resume behaviour" value={prefs.resume} onChange={(v) => setPref('resume', v)} options={[{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }, { value: 'start', label: 'Start over' }]} />
            </Row>
            {toggle('autoplayNext', 'Play next episode automatically', 'Starts the next episode after a short countdown.')}
            <Row title="Binge countdown timer" hint="Seconds to wait before automatically starting the next episode.">
              <Segmented
                label="Countdown duration"
                value={bingeSettings.countdownSeconds}
                onChange={(v) => {
                  const updated = { ...bingeSettings, countdownSeconds: v }
                  setBingeSettings(updated)
                  saveBingeSettings(updated, profileId)
                }}
                options={[
                  { value: 5, label: '5s' },
                  { value: 10, label: '10s' },
                  { value: 15, label: '15s' },
                ]}
              />
            </Row>
            <Row title="Skip intro marker" hint="Quick skip duration when intro sequence is detected.">
              <Segmented
                label="Skip intro duration"
                value={bingeSettings.skipIntroSeconds}
                onChange={(v) => {
                  const updated = { ...bingeSettings, skipIntroSeconds: v }
                  setBingeSettings(updated)
                  saveBingeSettings(updated, profileId)
                }}
                options={[
                  { value: 0, label: 'Off' },
                  { value: 60, label: '60s' },
                  { value: 85, label: '85s' },
                ]}
              />
            </Row>
          </Group>
          <Group title="Stream Headers & Identity">
            <Row title="User-Agent profile" hint="Select a client identity profile or enter a custom one for compatibility with strict stream hosts.">
              <select
                className="select"
                value={
                  !prefs.customUserAgent
                    ? 'default'
                    : prefs.customUserAgent === 'VLC/3.0.18 LibVLC/3.0.18'
                    ? 'vlc'
                    : prefs.customUserAgent === 'Kodi/20.2 (Linux; Android 11)'
                    ? 'kodi'
                    : prefs.customUserAgent.startsWith('AppleCoreMedia')
                    ? 'appletv'
                    : 'custom'
                }
                onChange={(e) => {
                  const val = e.target.value
                  if (val === 'default') setPref('customUserAgent', '')
                  else if (val === 'vlc') setPref('customUserAgent', 'VLC/3.0.18 LibVLC/3.0.18')
                  else if (val === 'kodi') setPref('customUserAgent', 'Kodi/20.2 (Linux; Android 11)')
                  else if (val === 'appletv') setPref('customUserAgent', 'AppleCoreMedia/1.0.0.20K71 (Apple TV; U; CPU OS 16_1 like Mac OS X; en_us)')
                  else if (val === 'custom' && !prefs.customUserAgent) setPref('customUserAgent', 'Mozilla/5.0')
                }}
              >
                <option value="default">Default (Kinora Native)</option>
                <option value="vlc">VLC Media Player</option>
                <option value="kodi">Kodi Media Center</option>
                <option value="appletv">Apple TV / AVPlayer</option>
                <option value="custom">Custom User-Agent</option>
              </select>
            </Row>
            {Boolean(prefs.customUserAgent) && (
              <Row title="Custom User-Agent" hint="The exact User-Agent header string sent with stream and playlist requests.">
                <input
                  type="text"
                  className="input"
                  value={prefs.customUserAgent}
                  placeholder="e.g. VLC/3.0.18"
                  onChange={(e) => setPref('customUserAgent', e.target.value)}
                  style={{ width: '100%', maxWidth: 360 }}
                />
              </Row>
            )}
            <Row title="HTTP Referrer override" hint="Optional Referer header sent when stream providers require specific origin domains.">
              <input
                type="text"
                className="input"
                value={prefs.customReferrer}
                placeholder="e.g. https://portal.example/ (Leave empty for none)"
                onChange={(e) => setPref('customReferrer', e.target.value)}
                style={{ width: '100%', maxWidth: 360 }}
              />
            </Row>
          </Group>
        </>
      )
    case 'casting':
      return <CastingSettings />
    case 'audio':
      return (
        <Group title="Sound">
          <Row title="Preferred language" hint="Chosen when a stream offers more than one." htmlFor="audio-lang">
            <select id="audio-lang" className="select" value={prefs.audioLanguage} onChange={(e) => setPref('audioLanguage', e.target.value)}>
              {['English', 'French', 'German', 'Spanish', 'Welsh', 'Original language'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </Row>
        </Group>
      )
    case 'subtitles':
      return <SubtitlesSection prefs={prefs} setPref={setPref} toggle={toggle} />
    case 'library':
      return (
        <>
          <Group title="Browsing">
            <Row title="Film layout" hint="Also switchable from the Films page.">
              <Segmented label="Film layout" value={prefs.movieLayout} onChange={(v) => setPref('movieLayout', v)} options={[{ value: 'poster', label: 'Posters', icon: 'grid' }, { value: 'landscape', label: 'Wide', icon: 'rows' }]} />
            </Row>
            {toggle('hideWatched', 'Hide watched films', 'Keeps finished films out of the Films page.')}
          </Group>
          <Group title="History">
            {toggle('keepHistory', 'Keep viewing history', 'Powers Recently watched. Turning it off stops recording but keeps what is there.')}
          </Group>
        </>
      )
    case 'epg':
      return (
        <Group title="Live TV guide">
          <Row title="Time format">
            <Segmented label="Time format" value={prefs.timeFormat} onChange={(v) => setPref('timeFormat', v)} options={[{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }]} />
          </Row>
          <Row title="Hours visible" hint="How much of the timeline fits across the guide.">
            <Segmented label="Hours visible" value={prefs.guideZoom} onChange={(v) => setPref('guideZoom', v)} options={[{ value: 1, label: '1 hour' }, { value: 2, label: '2 hours' }, { value: 3, label: '3 hours' }, { value: 4, label: '4 hours' }]} />
          </Row>
          <Row title="Channel column width" hint="Sets the channel name and identity area in the guide. Narrow screens adapt this width to the available space.">
            <Segmented label="Channel column width" value={prefs.guideColumnWidth} onChange={(v) => setPref('guideColumnWidth', v)} options={[{ value: 'narrow', label: 'Narrow' }, { value: 'standard', label: 'Standard' }, { value: 'wide', label: 'Wide' }]} />
          </Row>
          <Row title="Open the guide at">
            <Segmented label="Open the guide at" value={prefs.guideStart} onChange={(v) => setPref('guideStart', v)} options={[{ value: 'now', label: 'Now' }, { value: 'day', label: 'Start of day' }]} />
          </Row>
          <Row title="Prime time jump" hint="Sets the hour used by the guide's Prime Time shortcuts.">
            <DropdownSelect
              value={String(prefs.guidePrimeTimeHour)}
              onChange={(value) => setPref('guidePrimeTimeHour', Number(value))}
              ariaLabel="Prime time jump hour"
              options={Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }))}
            />
          </Row>
          {toggle('guideShowOverview', 'Show full-day navigator', 'Show the day overview and draggable viewing-window control above the guide.')}
          {toggle('guideShowMetadata', 'Show channel metadata', 'Show source quality, country, catch-up, and stream options in the guide channel list.')}
          {toggle('guideArt', 'Show programme artwork', 'Display programme artwork inside the Live TV details sheet when available.')}
          <Row title="Category & Bouquet Manager" hint="Organise, reorder, or hide channel categories, and curate custom channel bouquets.">
            <Link to="/live" className="text-link">Manage in Live TV</Link>
          </Row>
          <Row title="Programme guides" hint="XMLTV guides are added and matched to playlist channels in Sources, by guide id or by hand.">
            <Link to="/sources" className="text-link">{store.guides.length === 1 ? '1 guide' : `${store.guides.length} guides`}</Link>
          </Row>
          <Row title="Time zone" hint="Guide times follow this device, including clock changes.">
            <span className="muted">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </Row>
        </Group>
      )
    case 'sources':
      return (
        <Group title="Importing and refreshing">
          <Row title="Automatic refresh schedule" hint="Kinora updates remote playlists and XMLTV guides in the background on this schedule.">
            <select
              className="select"
              value={prefs.refreshSchedule}
              onChange={(e) => setPref('refreshSchedule', e.target.value as Prefs['refreshSchedule'])}
              aria-label="Automatic refresh schedule"
            >
              <option value="4h">Every 4 hours</option>
              <option value="8h">Every 8 hours</option>
              <option value="12h">Every 12 hours (recommended)</option>
              <option value="24h">Every 24 hours</option>
              <option value="manual">Manual only</option>
            </select>
          </Row>
          <Row title="Last refresh" hint="When sources and guide data were last refreshed.">
            <span className="muted">{store.lastRefreshedAt ? new Date(store.lastRefreshedAt).toLocaleString() : 'Never'}</span>
          </Row>
          <Row title="Stream health & failures" hint="Kinora marks channels that fail playback with an offline status badge and provides retry buttons. Streams are never probed in the background.">
            <span className="muted">Monitored during playback</span>
          </Row>
          <Row title="Keeping sources" hint="Imported playlists and guides are saved on this device, including their addresses, which can contain private tokens. Guide programmes are kept there too, so they show offline. Stream addresses are never saved, so restored channels play again once their source refreshes.">
            <span className="muted">On this device</span>
          </Row>
          <Row title="Xtream provider failover & mirrors" hint="Configure backup server addresses, DNS failovers, and latency health checks for your managed IPTV providers.">
            <Link to="/sources" className="text-link">Manage in Sources</Link>
          </Row>
        </Group>
      )
    case 'dvr':
      return <DvrSection />
    case 'storage':
      return <StorageSettingsSection />
    case 'metadata':
      return <MetadataSection />
    case 'genres':
      return <GenreArtworkSettings />
    case 'notifications':
      return <NotificationsSection />
    case 'shortcuts':
      return <ShortcutsSection />
    case 'privacy':
      return <PrivacySection />
    case 'profiles':
      return <ProfilesSection />
    case 'data':
      return <DataSection />
    case 'labs':
      return <LabsSection />
    default:
      return <About />
  }
}

/** What this system's media stack reports. WebKit decodes through GStreamer, so this varies by machine. */
function SystemVideo() {
  const c = codecSupport()
  const rows: [string, boolean | undefined, string][] = [
    ['H.264 video', c?.h264, 'Used by almost every stream. Without it most channels cannot play.'],
    ['AAC audio', c?.aac, 'Used by almost every stream.'],
    ['HEVC video', c?.hevc, 'Used by some 4K streams.'],
    ['AV1 video', c?.av1, 'Used by a few newer streams.'],
    ['VP9 video', c?.vp9, 'Open video format supported across web and broadcast sources.'],
    ['MP3 audio', c?.mp3, 'Supported across radio, podcast, and audio streams.'],
  ]
  return (
    <Group title="What this system can play">
      {!c && <Row title="Video" hint="This window cannot report video support."><span className="muted">Unknown</span></Row>}
      {c && rows.map(([title, yes, hint]) => <Row key={title} title={title} hint={hint}><span className={yes ? 'muted' : 'pending-tag'}>{yes ? 'Available' : 'Not available'}</span></Row>)}
      {c && !c.h264 && (
        <div className="codec-warning-box" role="alert" style={{ marginTop: '12px' }}>
          <p className="field-error" style={{ marginBottom: '8px' }}>{CODEC_HELP}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8125rem', color: 'var(--text-2)' }}>
            <div><strong>Fedora:</strong> <code>sudo dnf install -y gstreamer1-plugin-openh264 gstreamer1-plugins-good</code></div>
            <div><strong>Debian / Ubuntu:</strong> <code>sudo apt-get install -y gstreamer1.0-libav gstreamer1.0-plugins-good</code></div>
          </div>
        </div>
      )}
    </Group>
  )
}

function DvrSection() {
  const store = useStore()
  const toast = useToast()
  const cfg = store.dvrConfig ?? {
    storagePath: 'Unavailable (native desktop only)',
    maxStorageBytes: 100 * 1024 * 1024 * 1024,
    minFreeDiskSpaceBytes: 5 * 1024 * 1024 * 1024,
    defaultPaddingStartMins: 2,
    defaultPaddingEndMins: 5,
    retentionDays: 30,
    autoDeleteUnprotected: true,
    timeshiftBufferMins: 60,
  }
  const storage = store.dvrStorageInfo

  const update = async (patch: Partial<typeof cfg>) => {
    try {
      await store.updateDvrConfig({ ...cfg, ...patch })
      toast('DVR settings saved')
    } catch {
      toast('Could not update DVR settings')
    }
  }

  const maxGb = Math.round(cfg.maxStorageBytes / (1024 * 1024 * 1024))
  const minFreeGb = Math.round(cfg.minFreeDiskSpaceBytes / (1024 * 1024 * 1024))

  return (
    <>
      <Group title="DVR & Recording">
        <Row title="Storage directory" hint="Local directory where HLS recordings (.m3u8 and .ts segments) are saved.">
          <code style={{ fontSize: '0.82rem' }}>{cfg.storagePath}</code>
        </Row>
        {storage && (
          <Row title="Disk usage" hint="Space currently used by recordings and available free disk capacity.">
            <span className="muted">
              {(storage.usedByRecordingsBytes / (1024 * 1024 * 1024)).toFixed(1)} GB used · {(storage.availableDiskBytes / (1024 * 1024 * 1024)).toFixed(1)} GB free
            </span>
          </Row>
        )}
        <Row title="Maximum storage allocation" hint="Total disk space DVR recordings are allowed to use before cleanup runs." htmlFor="dvr-max-storage">
          <select
            id="dvr-max-storage"
            className="select"
            value={String(maxGb)}
            onChange={(e) => update({ maxStorageBytes: Number(e.target.value) * 1024 * 1024 * 1024 })}
          >
            <option value="25">25 GB</option>
            <option value="50">50 GB</option>
            <option value="100">100 GB</option>
            <option value="250">250 GB</option>
            <option value="500">500 GB</option>
            <option value="0">Unlimited</option>
          </select>
        </Row>
        <Row title="Minimum free disk space threshold" hint="Warn and clean up unprotected recordings when free disk space drops below this threshold." htmlFor="dvr-min-free">
          <select
            id="dvr-min-free"
            className="select"
            value={String(minFreeGb)}
            onChange={(e) => update({ minFreeDiskSpaceBytes: Number(e.target.value) * 1024 * 1024 * 1024 })}
          >
            <option value="2">2 GB</option>
            <option value="5">5 GB</option>
            <option value="10">10 GB</option>
            <option value="25">25 GB</option>
          </select>
        </Row>
      </Group>

      <Group title="Scheduling, Padding & Retention">
        <Row title="Default start padding" hint="Start recording early to avoid missing the beginning of a broadcast." htmlFor="dvr-pad-start">
          <select
            id="dvr-pad-start"
            className="select"
            value={String(cfg.defaultPaddingStartMins)}
            onChange={(e) => update({ defaultPaddingStartMins: Number(e.target.value) })}
          >
            <option value="0">On time (0 min)</option>
            <option value="1">1 minute early</option>
            <option value="2">2 minutes early</option>
            <option value="5">5 minutes early</option>
            <option value="10">10 minutes early</option>
          </select>
        </Row>
        <Row title="Default end padding" hint="Continue recording after the scheduled end time in case a broadcast runs late." htmlFor="dvr-pad-end">
          <select
            id="dvr-pad-end"
            className="select"
            value={String(cfg.defaultPaddingEndMins)}
            onChange={(e) => update({ defaultPaddingEndMins: Number(e.target.value) })}
          >
            <option value="0">On time (0 min)</option>
            <option value="2">2 minutes late</option>
            <option value="5">5 minutes late</option>
            <option value="10">10 minutes late</option>
            <option value="15">15 minutes late</option>
          </select>
        </Row>
        <Row title="Recording retention" hint="How long unprotected recordings are kept before automatic cleanup." htmlFor="dvr-retention">
          <select
            id="dvr-retention"
            className="select"
            value={String(cfg.retentionDays)}
            onChange={(e) => update({ retentionDays: Number(e.target.value) })}
          >
            <option value="7">7 days</option>
            <option value="14">14 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="0">Keep forever</option>
          </select>
        </Row>
        <Row title="Auto-cleanup unprotected recordings" hint="Automatically remove oldest unprotected recordings when storage limits are reached.">
          <Switch
            checked={cfg.autoDeleteUnprotected}
            onChange={(v) => update({ autoDeleteUnprotected: v })}
            label="Auto-cleanup unprotected recordings"
          />
        </Row>
      </Group>

      <Group title="Live TV Timeshift">
        <Row title="Timeshift buffer window" hint="Maximum rewind window when pausing or rewinding live television." htmlFor="dvr-timeshift">
          <select
            id="dvr-timeshift"
            className="select"
            value={String(cfg.timeshiftBufferMins)}
            onChange={(e) => update({ timeshiftBufferMins: Number(e.target.value) })}
          >
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">60 minutes</option>
            <option value="120">120 minutes</option>
          </select>
        </Row>
      </Group>
    </>
  )
}

function formatBytesHelper(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const val = bytes / Math.pow(1024, i)
  return `${val >= 10 || i === 0 ? val.toFixed(1) : val.toFixed(2)} ${units[i]}`
}

function StorageSettingsSection() {
  const { storageSummary, libraries, scanAllLibraries, scanning, refreshStorage } = useLocalMedia()
  const toast = useToast()
  const isScanningAny = Object.values(scanning).some(Boolean)
  const hasSummary = Boolean(storageSummary && storageSummary.totalDiskBytes > 0)
  const totalFree = hasSummary && storageSummary ? formatBytesHelper(storageSummary.availableDiskBytes) : null
  const totalDisk = hasSummary && storageSummary ? formatBytesHelper(storageSummary.totalDiskBytes) : null
  const pctUsed = hasSummary && storageSummary && Number.isFinite(storageSummary.percentUsed) ? storageSummary.percentUsed.toFixed(1) : null

  return (
    <>
      <Group title="Storage Capacity & Media Volumes">
        <Row title="Total Capacity" hint="Combined capacity of volumes used by configured media libraries.">
          <span className="muted">
            {hasSummary && totalFree && totalDisk && pctUsed
              ? `${totalFree} free of ${totalDisk} (${pctUsed}% used)`
              : !inNativeShell()
                ? 'Available in the desktop app'
                : libraries.length
                  ? 'Capacity is unavailable for the configured folders'
                  : 'Add a media folder to see its storage capacity'}
          </span>
        </Row>
        <Row title="Media Indexed by Kinora" hint="Total bytes of personal movies and episodes currently indexed.">
          <span className="muted">{storageSummary && storageSummary.mediaIndexedBytes > 0 ? `${formatBytesHelper(storageSummary.mediaIndexedBytes)} (${storageSummary.mediaItemCount} titles)` : 'No local files indexed yet'}</span>
        </Row>
        <Row title="Storage volumes" hint="Filesystems used by your configured media folders. Paths identify mount points, not individual folders.">
          {storageSummary?.volumes.length ? (
            <div className="settings-media-volumes">
              {storageSummary.volumes.map((vol) => (
                <div key={vol.id} className="settings-media-volume">
                  <div className="settings-media-volume-location">
                    <strong className="settings-media-volume-label">{vol.label}</strong>
                    <code className="settings-media-volume-path" title={vol.mountPoint}>{vol.mountPoint}</code>
                  </div>
                  <span className="muted">{formatBytesHelper(vol.availableBytes)} free of {formatBytesHelper(vol.totalBytes)}</span>
                  <button type="button" className="btn btn-secondary btn-sm" aria-label={`Open ${vol.mountPoint} in file manager`} onClick={async () => {
                    if (!await openLocalMediaFolder(vol.mountPoint)) toast('This storage location is no longer available.')
                  }}>Open in file manager</button>
                </div>
              ))}
              <button type="button" className="btn btn-secondary btn-sm settings-media-refresh" onClick={() => void refreshStorage()}>
                <Icon name="refresh" size={14} /> Refresh volumes
              </button>
            </div>
          ) : <span className="muted">{libraries.length ? 'No configured media folder is currently available.' : 'No media folders configured yet.'}</span>}
        </Row>
      </Group>

      <Group title="Personal Artwork Library">
        <Row title="Custom Artwork" hint="Manage user-assigned channel logos, movie posters, backdrops, and episode stills.">
          <Link to="/library?tab=artwork" className="btn btn-secondary btn-sm">
            <Icon name="palette" size={14} />
            Manage Artwork Library
          </Link>
        </Row>
      </Group>

      <Group title="Local Media Libraries">
        <Row title="Configured media folders" hint="Directories containing movies and series scanned into Kinora. These are separate from the volumes that contain them." id="set-local-folders">
          <div className="settings-local-folders">
            {libraries.length ? (
              <ul className="settings-local-folder-list" aria-label="Configured media folders">
                {libraries.flatMap((library) => library.folders.length
                  ? library.folders.map((folder, index) => (
                    <li key={`${library.id}:${index}`} className="settings-local-folder">
                      <strong>{library.name}</strong>
                      <code className="settings-local-folder-path" title={folder}>{folder}</code>
                    </li>
                  ))
                  : [<li key={library.id} className="settings-local-folder">
                    <strong>{library.name}</strong>
                    <span className="muted">No folder configured</span>
                  </li>])}
              </ul>
            ) : (
              <p className="muted settings-local-folders-empty">No media folders configured yet.</p>
            )}
            <div className="settings-local-folder-actions">
              <Link to="/library?tab=local&addFolder=1" className="btn btn-secondary btn-sm">
                <Icon name="folder" size={14} /> Add folder
              </Link>
              <Link to="/library?tab=local" className="btn btn-ghost btn-sm">
                Manage folders ({libraries.length})
              </Link>
            </div>
          </div>
        </Row>
        <Row title="Scan Library" hint="Recursively rescan all connected folders for newly added or renamed files.">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void scanAllLibraries()}
            disabled={isScanningAny || libraries.length === 0}
          >
            <Icon name={isScanningAny ? 'refresh' : 'search'} size={14} className={isScanningAny ? 'spin' : ''} />
            {isScanningAny ? 'Scanning Folders...' : 'Rescan All Folders'}
          </button>
        </Row>
      </Group>
    </>
  )
}

function MetadataSection() {
  const store = useStore()
  const { catalogue: localCatalogue } = useLocalMedia()
  const toast = useToast()
  const [config, setConfig] = useState<MetadataConfig>(() => loadMetadataConfig())
  const [credentialSaveStatus, setCredentialSaveStatus] = useState<MetadataCredentialSaveStatus>(() => getMetadataCredentialSaveStatus())
  const credentialSaveRequest = useRef(0)
  const [showKey, setShowKey] = useState(false)
  const [showTvdbKey, setShowTvdbKey] = useState(false)
  const [showOpenSubsKey, setShowOpenSubsKey] = useState(false)
  const [tmdbTestState, setTmdbTestState] = useState<{ testing: boolean; result?: { ok: boolean; message: string } }>({ testing: false })
  const [tvmazeTestState, setTvmazeTestState] = useState<{ testing: boolean; result?: { ok: boolean; message: string } }>({ testing: false })
  const [tvdbTestState, setTvdbTestState] = useState<{ testing: boolean; result?: { ok: boolean; message: string } }>({ testing: false })
  const [progress, setProgress] = useState<EnrichmentProgress>({
    isRunning: false,
    isPaused: false,
    totalEligible: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    ambiguous: 0,
    currentStage: 'Idle',
  })
  const [cacheStats, setCacheStats] = useState<ArtworkCacheStats | null>(null)

  const refreshCacheStats = () => {
    void getArtworkCacheStats().then((s) => setCacheStats(s))
  }

  useEffect(() => {
    refreshCacheStats()
    const onCfgChange = () => setConfig(loadMetadataConfig())
    const onCredentialStatusChange = () => setCredentialSaveStatus(getMetadataCredentialSaveStatus())
    window.addEventListener('kinora:metadata-config-changed', onCfgChange)
    window.addEventListener('kinora:metadata-credential-status-changed', onCredentialStatusChange)
    const unsub = artworkEngine.subscribe((nextProgress) => {
      setProgress({ ...nextProgress })
      if (!nextProgress.isRunning) refreshCacheStats()
    })
    return () => {
      window.removeEventListener('kinora:metadata-config-changed', onCfgChange)
      window.removeEventListener('kinora:metadata-credential-status-changed', onCredentialStatusChange)
      unsub()
    }
  }, [])

  const updateConfig = (patch: Partial<MetadataConfig>) => {
    const next = { ...config, ...patch }
    const credentialChanged = ['tmdbApiKey', 'tvdbApiKey', 'tvdbPin', 'opensubtitlesApiKey'].some((key) => Object.hasOwn(patch, key))
    const request = credentialChanged ? ++credentialSaveRequest.current : null
    setConfig(next)
    void saveMetadataConfig(next).then((status) => {
      if (request !== null && request === credentialSaveRequest.current) setCredentialSaveStatus(status)
    })
  }

  const handleTestTmdb = async () => {
    setTmdbTestState({ testing: true })
    const res = await testProviderConnection('tmdb', config.tmdbApiKey)
    setTmdbTestState({ testing: false, result: res })
  }

  const handleTestTvmaze = async () => {
    setTvmazeTestState({ testing: true })
    const res = await testProviderConnection('tvmaze')
    setTvmazeTestState({ testing: false, result: res })
  }

  const handleTestTvdb = async () => {
    setTvdbTestState({ testing: true })
    const res = await testProviderConnection('tvdb', config.tvdbApiKey, config.tvdbPin)
    setTvdbTestState({ testing: false, result: res })
  }

  const handleClearCredentials = async () => {
    try {
      await clearMetadataCredentials()
      setConfig(loadMetadataConfig())
      setCredentialSaveStatus(getMetadataCredentialSaveStatus())
      setTmdbTestState({ testing: false, result: { ok: true, message: 'Saved metadata credentials revoked and cleared.' } })
      setTvdbTestState({ testing: false })
      toast('Revoked saved metadata API credentials.')
    } catch {
      setTmdbTestState({ testing: false, result: { ok: false, message: 'Could not clear saved metadata credentials.' } })
      toast('Could not clear saved metadata credentials.')
    }
  }

  const handleRunEnrichment = () => {
    const candidates: EnrichmentCandidate[] = []
    for (const m of store.xtreamCatalogue.movies.slice(0, 200)) {
      candidates.push({ id: `movie:xt:${m.sourceId}:${m.id}`, title: m.name, year: m.year ?? undefined, type: 'movie' })
    }
    for (const s of store.xtreamCatalogue.series.slice(0, 200)) {
      candidates.push({ id: `series:xt:${s.sourceId}:${s.id}`, title: s.name, year: s.year ?? undefined, type: 'series' })
    }
    for (const m of localCatalogue.movies) {
      candidates.push({ id: `local-movie:${m.id}`, title: m.title, year: m.year ?? undefined, type: 'movie' })
    }
    for (const s of localCatalogue.series) {
      candidates.push({ id: `local-series:${s.id}`, title: s.title, year: s.year ?? undefined, type: 'series' })
    }
    for (const m of OPEN_MOVIES) {
      candidates.push({ id: `movie:${m.id}`, title: m.title, year: m.year, imdbId: m.imdbId, type: 'movie' })
    }
    for (const s of OPEN_SERIES) {
      const y = Number.parseInt(String(s.years || '').slice(0, 4), 10) || undefined
      candidates.push({ id: `series:${s.id}`, title: s.title, year: y, imdbId: s.imdbId, type: 'series' })
    }
    void artworkEngine.runEnrichment(undefined, candidates)
  }

  const handleClearCache = async () => {
    const freed = await clearArtworkCache()
    refreshCacheStats()
    toast(freed === null
      ? 'Could not clear the offline artwork cache. In-memory artwork entries were cleared.'
      : `Cleared artwork disk cache (${(freed / (1024 * 1024)).toFixed(1)} MB freed).`)
  }

  const handleRetryFailed = async () => {
    artworkEngine.retryFailed()
    const retried = await retryFailedArtwork()
    refreshCacheStats()
    toast(retried
      ? 'Failed artwork records reset. Next view or refresh will retry.'
      : 'In-memory retry state was reset, but offline failure records could not be cleared.')
  }

  const tmdbHealth = getProviderHealth('tmdb')
  const tvmazeHealth = getProviderHealth('tvmaze')
  const tvdbHealth = getProviderHealth('tvdb')

  const providerStatusBadge = (enabled: boolean, needsKey: boolean, hasKey: boolean, testOk?: boolean) => {
    if (!enabled) return { text: 'Disabled', color: 'var(--text-3)' }
    if (needsKey && !hasKey) return { text: 'Needs Credentials', color: '#f59e0b' }
    if (testOk === true) return { text: 'Verified', color: '#4ade80' }
    if (testOk === false) return { text: 'Error', color: '#f87171' }
    return { text: needsKey ? 'Configured (Untested)' : 'Ready (No Key Required)', color: 'var(--text-2)' }
  }

  const tmdbStatus = providerStatusBadge(config.tmdbEnabled, true, Boolean(config.tmdbApiKey.trim()), tmdbTestState.result?.ok ?? tmdbHealth.lastOk)
  const tvmazeStatus = providerStatusBadge(config.tvmazeEnabled, false, true, tvmazeTestState.result?.ok ?? tvmazeHealth.lastOk)
  const tvdbStatus = providerStatusBadge(Boolean(config.tvdbEnabled), true, Boolean(config.tvdbApiKey?.trim()), tvdbTestState.result?.ok ?? tvdbHealth.lastOk)

  return (
    <>
      <div className="set-group" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 'var(--r-m)', padding: '14px 18px', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Icon name="info" size={16} />
          <strong style={{ fontSize: '0.9rem', color: 'var(--text)' }}>Privacy, Credentials & Provider Architecture</strong>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: '0.82rem', lineHeight: 1.45 }}>
          By default, Kinora uses local media sidecars, connected IPTV/Xtream artwork, and built-in channel logos with zero outbound metadata requests. Enabling external metadata providers lets Kinora match normalised titles and public IMDb/TVDB IDs for high-resolution posters, landscape backdrops, season art, and episode stills. API keys are stored encrypted in Kinora's local vault and are never written to logs or sent alongside stream URLs.
        </p>
      </div>

      <Group title="Provider Availability Overview">
        {METADATA_PROVIDERS_REGISTRY.map((p) => {
          const badge = p.id === 'tmdb' ? tmdbStatus : p.id === 'tvmaze' ? tvmazeStatus : tvdbStatus
          return (
            <Row
              key={p.id}
              title={p.name}
              hint={`${p.capabilities.licensingSummary} Supports: ${[p.capabilities.movies && 'Movies', p.capabilities.series && 'TV Series', p.capabilities.backdrops && 'Backdrops', p.capabilities.episodeStills && 'Episode Stills'].filter(Boolean).join(', ')}.`}
            >
              <span style={{ fontSize: '0.82rem', fontWeight: 600, color: badge.color }}>
                {badge.text}
              </span>
            </Row>
          )
        })}
      </Group>

      <Group title="The Movie Database (TMDB)">
        <Row title="Enable TMDB Metadata" hint="Primary provider for theatrical movie posters, landscape backdrops, title logos, cast, and television metadata. Free registration API key required.">
          <Switch
            checked={config.tmdbEnabled}
            onChange={(v) => updateConfig({ tmdbEnabled: v })}
            label="Enable TMDB"
          />
        </Row>
        <Row
          title="TMDB API Key or Bearer Token"
          hint="Stored in Kinora's encrypted native vault. In browser use, it stays in memory for this session. Obtain a free personal key from themoviedb.org."
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%', maxWidth: 360 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type={showKey ? 'text' : 'password'}
                className="text-input"
                style={{ flex: 1, padding: '6px 10px', fontSize: '0.85rem' }}
                placeholder="Enter TMDB API Key / Bearer Token"
                value={config.tmdbApiKey}
                onChange={(e) => updateConfig({ tmdbApiKey: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setShowKey(!showKey)}
                aria-label={showKey ? 'Hide API Key' : 'Show API Key'}
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
        </Row>
        <Row title="Connection & Credentials" hint="Verify API key validity against TMDB configuration endpoint, or revoke saved credentials.">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={tmdbTestState.testing}
              onClick={handleTestTmdb}
            >
              {tmdbTestState.testing ? 'Testing...' : 'Test Connection'}
            </button>
            {(config.tmdbApiKey || config.tvdbApiKey || config.opensubtitlesApiKey) && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={handleClearCredentials}
                style={{ color: 'var(--accent-light, #f87171)' }}
              >
                Revoke Keys
              </button>
            )}
          </div>
        </Row>
        {credentialSaveStatus !== 'unknown' && (
          <Row title="Credential storage">
            <span role={credentialSaveStatus === 'failed' ? 'alert' : 'status'}>
              {credentialSaveStatus === 'encrypted'
                ? 'Credentials saved in the encrypted native vault.'
                : credentialSaveStatus === 'session-only'
                  ? 'Credentials are available in memory for this session only.'
                  : 'Could not save credentials to the encrypted vault. They remain available until Kinora closes.'}
            </span>
          </Row>
        )}
        {(tmdbTestState.result || tmdbHealth.lastError) && (
          <Row title="TMDB Status">
            <span style={{ fontSize: '0.84rem', color: tmdbTestState.result?.ok ? '#4ade80' : '#f87171' }}>
              {tmdbTestState.result?.message || tmdbHealth.lastError}
            </span>
          </Row>
        )}
        <Row title="Attribution & Licensing">
          <p className="faint" style={{ margin: 0, fontSize: '0.8rem' }}>
            {METADATA_ATTRIBUTIONS.tmdb.attributionText}
          </p>
        </Row>
      </Group>

      <Group title="TVmaze (Free Public Television Provider)">
        <Row title="Enable TVmaze Metadata" hint="Works immediately without an API key. Provides TV series posters, landscape backgrounds, season artwork, episode stills, and broadcast schedules.">
          <Switch
            checked={config.tvmazeEnabled}
            onChange={(v) => updateConfig({ tvmazeEnabled: v })}
            label="Enable TVmaze"
          />
        </Row>
        <Row title="TVmaze API Connection" hint="Test live connectivity to api.tvmaze.com through Kinora's guarded network boundary.">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={tvmazeTestState.testing}
            onClick={handleTestTvmaze}
          >
            {tvmazeTestState.testing ? 'Testing...' : 'Test Connection'}
          </button>
        </Row>
        {(tvmazeTestState.result || tvmazeHealth.lastError) && (
          <Row title="TVmaze Status">
            <span style={{ fontSize: '0.84rem', color: tvmazeTestState.result?.ok ? '#4ade80' : '#f87171' }}>
              {tvmazeTestState.result?.message || tvmazeHealth.lastError}
            </span>
          </Row>
        )}
        <Row title="Attribution & Licensing">
          <p className="faint" style={{ margin: 0, fontSize: '0.8rem' }}>
            {METADATA_ATTRIBUTIONS.tvmaze.attributionText}
          </p>
        </Row>
      </Group>

      <Group title="TheTVDB v4 (Optional Registered Provider)">
        <Row title="Enable TheTVDB v4" hint="Optional specialist television provider. Requires a registered v4 API key (and subscriber PIN for user-supported plans).">
          <Switch
            checked={Boolean(config.tvdbEnabled)}
            onChange={(v) => updateConfig({ tvdbEnabled: v })}
            label="Enable TheTVDB"
          />
        </Row>
        <Row title="TheTVDB v4 API Key" hint="Stored encrypted in Kinora's local vault.">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', maxWidth: 360 }}>
            <input
              type={showTvdbKey ? 'text' : 'password'}
              className="text-input"
              style={{ flex: 1, padding: '6px 10px', fontSize: '0.85rem' }}
              placeholder="Enter TheTVDB v4 API Key"
              value={config.tvdbApiKey || ''}
              onChange={(e) => updateConfig({ tvdbApiKey: e.target.value })}
            />
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setShowTvdbKey(!showTvdbKey)}
            >
              {showTvdbKey ? 'Hide' : 'Show'}
            </button>
          </div>
        </Row>
        <Row title="Subscriber PIN (Optional)" hint="Required only if your TheTVDB v4 key uses a user-supported PIN plan.">
          <input
            type={showTvdbKey ? 'text' : 'password'}
            className="text-input"
            style={{ width: '100%', maxWidth: 240, padding: '6px 10px', fontSize: '0.85rem' }}
            placeholder="Optional Subscriber PIN"
            value={config.tvdbPin || ''}
            onChange={(e) => updateConfig({ tvdbPin: e.target.value })}
          />
        </Row>
        <Row title="TheTVDB Connection" hint="Verify API key and PIN against api4.thetvdb.com/v4/login.">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={tvdbTestState.testing}
            onClick={handleTestTvdb}
          >
            {tvdbTestState.testing ? 'Testing...' : 'Test Connection'}
          </button>
        </Row>
        {(tvdbTestState.result || tvdbHealth.lastError) && (
          <Row title="TheTVDB Status">
            <span style={{ fontSize: '0.84rem', color: tvdbTestState.result?.ok ? '#4ade80' : '#f87171' }}>
              {tvdbTestState.result?.message || tvdbHealth.lastError}
            </span>
          </Row>
        )}
      </Group>

      <Group title="OpenSubtitles (Subtitle Search Provider)">
        <Row title="OpenSubtitles API Key" hint="Required by api.opensubtitles.com for in-player subtitle search and downloads. Stored encrypted in Kinora's local vault.">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', maxWidth: 360 }}>
            <input
              type={showOpenSubsKey ? 'text' : 'password'}
              className="text-input"
              style={{ flex: 1, padding: '6px 10px', fontSize: '0.85rem' }}
              placeholder="Enter OpenSubtitles API Key"
              value={config.opensubtitlesApiKey || ''}
              onChange={(e) => updateConfig({ opensubtitlesApiKey: e.target.value })}
            />
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setShowOpenSubsKey(!showOpenSubsKey)}
            >
              {showOpenSubsKey ? 'Hide' : 'Show'}
            </button>
          </div>
        </Row>
      </Group>

      <Group title="Priority, Fallback & Language Preferences">
        <Row title="Artwork Source Preference" hint="Controls precedence between local media artwork, enriched metadata (TMDB/TVmaze/TVDB), and IPTV/Xtream source artwork. User custom artwork always takes top priority.">
          <select
            className="text-input"
            style={{ padding: '6px 10px', fontSize: '0.85rem' }}
            value={config.artworkSourcePreference || 'local-first'}
            onChange={(e) => updateConfig({ artworkSourcePreference: e.target.value as ArtworkSourcePreference })}
          >
            <option value="local-first">Local artwork first, then metadata, then provider</option>
            <option value="metadata-first">Enriched metadata first (TMDB/TVmaze), then local/provider</option>
            <option value="provider-first">Connected provider artwork first, metadata fallback</option>
          </select>
        </Row>
        <Row title="TV Series Provider Priority" hint="Order in which enabled television metadata providers are queried with automatic fallback.">
          <select
            className="text-input"
            style={{ padding: '6px 10px', fontSize: '0.85rem' }}
            value={(config.seriesProviderPriority || ['tmdb', 'tvmaze', 'tvdb']).join(',')}
            onChange={(e) => updateConfig({ seriesProviderPriority: e.target.value.split(',') as Array<'tmdb' | 'tvmaze' | 'tvdb'> })}
          >
            <option value="tmdb,tvmaze,tvdb">TMDB then TVmaze then TheTVDB</option>
            <option value="tvmaze,tmdb,tvdb">TVmaze then TMDB then TheTVDB</option>
            <option value="tvdb,tmdb,tvmaze">TheTVDB then TMDB then TVmaze</option>
          </select>
        </Row>
        <Row title="Metadata Language" hint="Preferred language for titles, descriptions, and localised posters where supported.">
          <select
            className="text-input"
            style={{ padding: '6px 10px', fontSize: '0.85rem' }}
            value={config.language || 'en-US'}
            onChange={(e) => updateConfig({ language: e.target.value })}
          >
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
            <option value="fr-FR">French</option>
            <option value="de-DE">German</option>
            <option value="es-ES">Spanish</option>
            <option value="it-IT">Italian</option>
            <option value="ja-JP">Japanese</option>
            <option value="ko-KR">Korean</option>
          </select>
        </Row>
        <Row title="Auto-enrich missing EPG artwork" hint="Automatically search enabled metadata providers for programmes that have no broadcaster icon.">
          <Switch
            checked={config.autoEnrichEpg}
            onChange={(v) => updateConfig({ autoEnrichEpg: v })}
            label="Auto-enrich EPG artwork"
          />
        </Row>
        <Row title="Prefer high-resolution artwork" hint="Use high-resolution posters (w500) and HD landscape backdrops (w1280) when available.">
          <Switch
            checked={config.preferHighResPosters}
            onChange={(v) => updateConfig({ preferHighResPosters: v })}
            label="Prefer high-resolution artwork"
          />
        </Row>
      </Group>

      <Group title="Background Enrichment & Offline Disk Cache">
        <Row title="Catalogue Enrichment" hint="Enriches movies, series, local libraries, and open archives in the background. Automatically yields to active playback and live TV.">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-small"
              disabled={progress.isRunning}
              onClick={handleRunEnrichment}
            >
              {progress.isRunning ? 'Enriching...' : 'Refresh Metadata & Art'}
            </button>
            {progress.isRunning && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => artworkEngine.pauseEnrichment()}
              >
                Pause
              </button>
            )}
            {progress.isPaused && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => void artworkEngine.resumeEnrichment()}
              >
                Resume
              </button>
            )}
            {(progress.isRunning || progress.isPaused) && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => artworkEngine.cancelEnrichment()}
              >
                Cancel
              </button>
            )}
          </div>
        </Row>
        <Row title="Enrichment Status">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
            <span className="faint" style={{ fontSize: '0.82rem' }}>{progress.currentStage}</span>
            {progress.totalEligible > 0 && (
              <span className="faint tnum" style={{ fontSize: '0.78rem' }}>
                {progress.processed} / {progress.totalEligible} processed ({progress.succeeded} matched, {progress.failed} failed)
              </span>
            )}
          </div>
        </Row>
        <Row
          title="Offline Artwork Cache"
          hint={
            cacheStats
              ? `${cacheStats.fileCount} cached images (${(cacheStats.totalBytes / (1024 * 1024)).toFixed(1)} MB of ${(cacheStats.maxBytes / (1024 * 1024)).toFixed(0)} MB limit). ${cacheStats.failedCount} failed URLs in cooldown.`
              : 'Validated raster images are cached locally in the native app data folder for instant offline display.'
          }
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => void handleRetryFailed()}>
              Retry Failed
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => void handleClearCache()}>
              Clear Cache
            </button>
          </div>
        </Row>
      </Group>
    </>
  )
}

function ProfilesSection() {
  const { profiles, activeProfile, switchProfile, switchProfileWithPin, addProfile, updateProfile, deleteProfile, parentalPin, setParentalPin, verifyParentalPin } = useProfiles()
  const toast = useToast()
  const [newOpen, setNewOpen] = useState(false)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [pinSwitchTarget, setPinSwitchTarget] = useState<{ id: string; name: string } | null>(null)
  const [pinSwitchInput, setPinSwitchInput] = useState('')
  const [pinSwitchError, setPinSwitchError] = useState('')
  const [name, setName] = useState('')
  const [isKids, setIsKids] = useState(false)
  const [color, setColor] = useState('#3b82f6')
  const [icon, setIcon] = useState<IconName>('user')
  const [curfewEnabled, setCurfewEnabled] = useState<boolean>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('kinora.kids_curfew.v1') || '{}')
      return Boolean(saved.enabled)
    } catch { return false }
  })
  const [bedtimeHour, setBedtimeHour] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('kinora.kids_curfew.v1') || '{}')
      return typeof saved.bedtimeHour === 'number' ? saved.bedtimeHour : 20
    } catch { return 20 }
  })
  const [dailyLimitMins, setDailyLimitMins] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('kinora.kids_curfew.v1') || '{}')
      return typeof saved.dailyLimitMinutes === 'number' ? saved.dailyLimitMinutes : 60
    } catch { return 60 }
  })

  const saveCurfew = (next: { enabled: boolean; bedtimeHour: number; dailyLimitMinutes: number }) => {
    try {
      localStorage.setItem('kinora.kids_curfew.v1', JSON.stringify(next))
      setCurfewEnabled(next.enabled)
      setBedtimeHour(next.bedtimeHour)
      setDailyLimitMins(next.dailyLimitMinutes)
    } catch {
      toast('Could not save the household viewing limit')
    }
  }

  // Parental PIN management state
  const [pinDialogOpen, setPinDialogOpen] = useState(false)
  const [pinMode, setPinMode] = useState<'set' | 'change' | 'remove'>('set')
  const [currentPinInput, setCurrentPinInput] = useState('')
  const [newPinInput, setNewPinInput] = useState('')
  const [confirmPinInput, setConfirmPinInput] = useState('')
  const [pinError, setPinError] = useState('')
  const [lockoutSecs, setLockoutSecs] = useState(() => getPinLockoutRemainingSeconds())

  useEffect(() => {
    if (!pinDialogOpen) return
    setLockoutSecs(getPinLockoutRemainingSeconds())
    const timer = window.setInterval(() => {
      const rem = getPinLockoutRemainingSeconds()
      setLockoutSecs(rem)
    }, 1000)
    return () => clearInterval(timer)
  }, [pinDialogOpen])

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    if (editingProfileId) {
      updateProfile(editingProfileId, { name: name.trim(), isKids, avatarColor: color, avatarIcon: icon })
      toast(`Updated profile “${name.trim()}”`)
      setEditingProfileId(null)
    } else {
      addProfile(name.trim(), isKids, color, icon)
      toast(`Created profile “${name.trim()}”`)
    }
    setName('')
    setIsKids(false)
    setNewOpen(false)
  }

  const handleRequestSwitch = (target: { id: string; name: string; isKids: boolean }) => {
    if (activeProfile.isKids && !target.isKids && parentalPin) {
      setPinSwitchTarget({ id: target.id, name: target.name })
      setPinSwitchInput('')
      setPinSwitchError('')
      return
    }
    switchProfile(target.id)
    toast(`Switched to profile “${target.name}”`)
  }

  const handlePinSwitchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!pinSwitchTarget) return
    const result = switchProfileWithPin(pinSwitchTarget.id, pinSwitchInput)
    if (!result.success) {
      setPinSwitchError(result.error ?? 'Incorrect parental PIN.')
      return
    }
    toast(`Switched to profile “${pinSwitchTarget.name}”`)
    setPinSwitchTarget(null)
    setPinSwitchInput('')
    setPinSwitchError('')
  }

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setPinError('')

    if (pinMode === 'remove') {
      if (!verifyParentalPin(currentPinInput)) {
        setPinError('Incorrect PIN entered.')
        return
      }
      const result = setParentalPin(null)
      if (!result.success) {
        setPinError(result.error ?? 'Could not remove the parental PIN.')
        return
      }
      toast('Parental PIN removed')
      setPinDialogOpen(false)
      setCurrentPinInput('')
      return
    }

    if (pinMode === 'change') {
      if (!verifyParentalPin(currentPinInput)) {
        setPinError('Current PIN is incorrect.')
        return
      }
    }

    if (!/^\d{4}$/.test(newPinInput)) {
      setPinError('PIN must be exactly 4 digits.')
      return
    }

    if (pinMode === 'set' && newPinInput !== confirmPinInput) {
      setPinError('PIN confirmation does not match.')
      return
    }

    const result = setParentalPin(newPinInput)
    if (!result.success) {
      setPinError(result.error ?? 'Could not save the parental PIN.')
      return
    }
    toast(pinMode === 'set' ? 'Parental PIN activated' : 'Parental PIN updated')
    setPinDialogOpen(false)
    setCurrentPinInput('')
    setNewPinInput('')
    setConfirmPinInput('')
  }

  const colors = ['#e50914', '#3b82f6', '#10b981', '#f59e0b', '#06b6d4', '#ec4899']
  const icons: IconName[] = ['user', 'heart', 'star', 'sparkles', 'tv', 'film', 'gaming', 'music']

  return (
    <>
      <Group title="Household profiles">
        {profiles.map((p) => {
          const isActive = p.id === activeProfile.id
          return (
            <Row
              key={p.id}
              title={p.name}
              hint={p.isKids ? 'Kids profile (family-friendly content only)' : isActive ? 'Active profile' : 'Household profile'}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: p.avatarColor,
                    display: 'grid',
                    placeItems: 'center',
                    color: '#fff',
                  }}
                >
                  <Icon name={p.avatarIcon} size={16} />
                </span>
                {p.isKids && (
                  <span className="pill pill-subtle" style={{ color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.3)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Icon name="shield" size={12} />Kids
                  </span>
                )}
                {!isActive ? (
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => handleRequestSwitch(p)}>
                    Switch
                  </button>
                ) : (
                  <span className="pill pill-healthy">Active</span>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Edit profile ${p.name}`}
                  title={`Edit ${p.name}`}
                  onClick={() => {
                    setEditingProfileId(p.id)
                    setName(p.name)
                    setIsKids(p.isKids)
                    setColor(p.avatarColor)
                    setIcon(p.avatarIcon)
                    setNewOpen(true)
                  }}
                >
                  <Icon name="edit" size={16} />
                </button>
                {profiles.length > 1 && !isActive && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Delete profile ${p.name}`}
                    onClick={() => setDeleteTarget({ id: p.id, name: p.name })}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </div>
            </Row>
          )
        })}
        <Row title="Add household profile" hint="Create an independent profile with separate watchlist and ratings.">
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => {
              setEditingProfileId(null)
              setName('')
              setIsKids(false)
              setColor('#3b82f6')
              setIcon('user')
              setNewOpen(true)
            }}
          >
            <Icon name="plus" size={16} />New profile
          </button>
        </Row>
      </Group>

      <Group title="Kids screen time & bedtime curfew">
        <Row title="Enable Kids bedtime curfew" hint="Restrict playback in Kids profiles during overnight hours (until 06:00).">
          <Switch
            checked={curfewEnabled}
            onChange={(v) => saveCurfew({ enabled: v, bedtimeHour, dailyLimitMinutes: dailyLimitMins })}
            label="Enable Kids bedtime curfew"
          />
        </Row>
        {curfewEnabled && (
          <>
            <Row title="Bedtime starts at" hint="Hour of the evening when Kids Mode curfew begins.">
              <select
                className="select select-inline"
                value={String(bedtimeHour)}
                onChange={(e) => saveCurfew({ enabled: curfewEnabled, bedtimeHour: Number(e.target.value), dailyLimitMinutes: dailyLimitMins })}
                aria-label="Bedtime curfew start hour"
              >
                {[18, 19, 20, 21, 22, 23].map((h) => (
                  <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
                ))}
              </select>
            </Row>
            <Row title="Daily screen-time allowance" hint="Maximum watch minutes per day in Kids Mode (0 = unlimited).">
              <select
                className="select select-inline"
                value={String(dailyLimitMins)}
                onChange={(e) => saveCurfew({ enabled: curfewEnabled, bedtimeHour, dailyLimitMinutes: Number(e.target.value) })}
                aria-label="Daily screen-time allowance"
              >
                <option value="0">Unlimited</option>
                <option value="30">30 minutes</option>
                <option value="60">60 minutes</option>
                <option value="90">90 minutes</option>
                <option value="120">2 hours</option>
              </select>
            </Row>
          </>
        )}
      </Group>

      <Group title="Parental controls & PIN protection">
        <Row
          title="Parental Lock PIN"
          hint={parentalPin ? 'A 4-digit PIN is active. It is required to switch away from Kids profiles or access mature titles.' : 'No PIN configured. Anyone can switch profiles or access all content freely.'}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {parentalPin ? (
              <>
                <span className="pill pill-healthy" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Icon name="lock" size={12} />Active
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    setPinMode('change')
                    setPinError('')
                    setCurrentPinInput('')
                    setNewPinInput('')
                    setConfirmPinInput('')
                    setPinDialogOpen(true)
                  }}
                >
                  Change PIN
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    setPinMode('remove')
                    setPinError('')
                    setCurrentPinInput('')
                    setPinDialogOpen(true)
                  }}
                >
                  Remove
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  setPinMode('set')
                  setPinError('')
                  setNewPinInput('')
                  setConfirmPinInput('')
                  setPinDialogOpen(true)
                }}
              >
                <Icon name="lock" size={14} />Set 4-digit PIN
              </button>
            )}
          </div>
        </Row>
      </Group>

      <Dialog
        open={pinDialogOpen}
        onClose={() => setPinDialogOpen(false)}
        title={pinMode === 'set' ? 'Set Parental PIN' : pinMode === 'change' ? 'Change Parental PIN' : 'Remove Parental PIN'}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPinDialogOpen(false)}>Cancel</button>
            <button type="submit" form="parental-pin-form" className="btn btn-primary" disabled={lockoutSecs > 0}>
              {pinMode === 'set' ? 'Activate PIN' : pinMode === 'change' ? 'Update PIN' : 'Remove PIN'}
            </button>
          </>
        }
      >
        {lockoutSecs > 0 && (
          <div className="pill pill-pending" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', marginBottom: 12 }}>
            <Icon name="lock" size={14} />
            <span>Locked: Try again in {lockoutSecs}s</span>
          </div>
        )}
        <form id="parental-pin-form" onSubmit={handlePinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {pinMode !== 'set' && (
            <Input
              type="password"
              label="Current 4-digit PIN"
              maxLength={4}
              inputMode="numeric"
              value={currentPinInput}
              onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              required
              autoFocus
              disabled={lockoutSecs > 0}
              startIcon="lock"
            />
          )}

          {pinMode !== 'remove' && (
            <>
              <Input
                type="password"
                label={pinMode === 'change' ? 'New 4-digit PIN' : '4-digit PIN'}
                maxLength={4}
                inputMode="numeric"
                value={newPinInput}
                onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                required
                autoFocus={pinMode === 'set'}
                startIcon="lock"
              />

              {pinMode === 'set' && (
                <Input
                  type="password"
                  label="Confirm PIN"
                  maxLength={4}
                  inputMode="numeric"
                  value={confirmPinInput}
                  onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  required
                  startIcon="lock"
                />
              )}
            </>
          )}

          {pinError && (
            <p className="field-error" role="alert" style={{ color: '#ef4444', fontSize: 13, margin: 0, fontWeight: 500 }}>
              {pinError}
            </p>
          )}
          <p className="faint" style={{ fontSize: 13, margin: 0 }}>
            {pinMode === 'remove'
              ? 'Removing the PIN disables lock protection when switching out of Kids profiles.'
              : 'This PIN will be requested whenever exiting a Kids profile to keep family viewing protected.'}
          </p>
        </form>
      </Dialog>

      <Dialog
        open={newOpen}
        onClose={() => { setNewOpen(false); setEditingProfileId(null) }}
        title={editingProfileId ? 'Edit household profile' : 'Add household profile'}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setNewOpen(false); setEditingProfileId(null) }}>Cancel</button>
            <button type="submit" form="new-profile-form" className="btn btn-primary">
              {editingProfileId ? 'Save changes' : 'Create profile'}
            </button>
          </>
        }
      >
        <form id="new-profile-form" onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <label className="field">
            <span>Profile name</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex or Kids"
              maxLength={24}
              required
              autoFocus
            />
          </label>
          <div className="field">
            <span>Avatar icon</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {icons.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  className={`icon-btn ${icon === ic ? 'ringed' : ''}`}
                  onClick={() => setIcon(ic)}
                  style={{ border: icon === ic ? '2px solid var(--accent)' : '1px solid var(--line)' }}
                >
                  <Icon name={ic} size={18} />
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Avatar colour</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {colors.map((c) => (
                <button
                  key={c}
                  type="button"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: c,
                    border: color === c ? '2px solid #fff' : '2px solid transparent',
                    cursor: 'pointer',
                  }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={isKids}
              onChange={(e) => setIsKids(e.target.checked)}
            />
            <span>Kids mode (family-friendly content only)</span>
          </label>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete household profile?"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (!deleteTarget) return
                const target = deleteTarget
                setDeleteTarget(null)
                void deleteProfile(target.id).then((deleted) => {
                  toast(deleted
                    ? `Deleted profile “${target.name}”`
                    : `Could not delete profile “${target.name}” or its saved data`)
                })
              }}
            >
              Delete profile
            </button>
          </>
        }
      >
        <p className="muted" style={{ margin: 0 }}>
          Delete profile <strong>{deleteTarget?.name}</strong> and purge its saved watchlist, history, preferences, and ratings from this device?
        </p>
      </Dialog>

      <Dialog
        open={Boolean(pinSwitchTarget)}
        onClose={() => setPinSwitchTarget(null)}
        title={`Unlock to switch to ${pinSwitchTarget?.name ?? 'profile'}`}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPinSwitchTarget(null)}>Cancel</button>
            <button type="submit" form="pin-switch-form" className="btn btn-primary" disabled={pinSwitchInput.length !== 4}>Unlock & Switch</button>
          </>
        }
      >
        <form id="pin-switch-form" onSubmit={handlePinSwitchSubmit} style={{ display: 'grid', gap: 12 }}>
          <label className="field">
            <span>Enter 4-digit Parental PIN</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              className="input"
              value={pinSwitchInput}
              onChange={(e) => { setPinSwitchInput(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinSwitchError('') }}
              autoFocus
            />
          </label>
          {pinSwitchError && <p className="field-error" role="alert" style={{ margin: 0 }}>{pinSwitchError}</p>}
        </form>
      </Dialog>
    </>
  )
}

function DataSection() {
  const store = useStore()
  const navigate = useNavigate()
  const toast = useToast()
  const [confirm, setConfirm] = useState<null | { title: string; body: string; action: string; run: () => void | Promise<void> }>(null)
  const importFileInput = useRef<HTMLInputElement>(null)
  const [cacheStatus, setCacheStatus] = useState('Not measured')
  const [params] = useSearchParams()
  const restoreRequested = params.get('restore') === 'encrypted'
  const [encModalMode, setEncModalMode] = useState<'export' | 'restore' | null>(() => restoreRequested ? 'restore' : null)
  const [remoteModalOpen, setRemoteModalOpen] = useState(false)
  const [traktModalOpen, setTraktModalOpen] = useState(false)
  const [platformMode, setPlatformModeState] = useState<PlatformMode>('standalone')
  const clientSync = useClientSync()
  const [serverTargetUrl, setServerTargetUrl] = useState(clientSync.serverUrl || '')
  const [serverTargetPin, setServerTargetPin] = useState('')
  const [serverTargetFingerprint, setServerTargetFingerprint] = useState(clientSync.tlsFingerprint || '')
  const voiceControl = useVoiceAndAgentControl()
  const [testAgentCommand, setTestAgentCommand] = useState('')

  useEffect(() => {
    let active = true
    getPlatformMode().then((info) => {
      if (active && info) {
        setPlatformModeState(info.mode)
        if (info.serverUrl) setServerTargetUrl((prev) => prev || info.serverUrl || '')
      } else if (active) {
        const saved = localStorage.getItem('kinora.platform.mode.v1')
        if (saved === 'standalone' || saved === 'server' || saved === 'client') {
          setPlatformModeState(saved)
        }
      }
    })
    return () => {
      active = false
    }
  }, [])

  const exportData = () => {
    try {
      const backup = {
        app: 'Kinora',
        version: 1,
        exportedAt: new Date().toISOString(),
        prefs: store.prefs,
        library: store.library,
        userPreferences: store.userPreferences?.preferences,
        personalMedia: store.mediaLibrary.exportPersonalLibrary(),
      }
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `kinora-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      toast('Backup downloaded')
    } catch {
      toast('Could not download the backup')
    }
  }

  const exportDiagnostics = async () => {
    let appInfo = null
    try {
      appInfo = await getAppInfo()
    } catch {}
    try {
      const report = {
      generatedAt: new Date().toISOString(),
      app: {
        name: 'Kinora',
        version: appInfo?.version ?? APP_VERSION,
        buildProfile: appInfo?.profile ?? 'unknown',
        targetOs: appInfo?.os ?? 'unknown',
        targetArch: appInfo?.arch ?? 'unknown',
        commitHash: appInfo?.commitHash ?? 'dev',
        dataDir: appInfo?.dataDir ?? 'default',
        channel: getVersionChannel(appInfo?.version ?? APP_VERSION, appInfo?.profile),
        profileSchema: 2,
      },
      system: {
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
        screen: typeof window !== 'undefined' ? `${window.screen.width}x${window.screen.height}` : 'unknown',
        viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown',
        devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
        reducedMotion: typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false,
        colorScheme: typeof window !== 'undefined' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : 'dark',
      },
      sourcesSummary: {
        playlistsCount: store.playlists.length,
        channelsCount: store.channels.length,
        guidesCount: store.guides.length,
        manualMappingsCount: store.mappings ? store.mappings.length : 0,
      },
      librarySummary: {
        watchlistCount: store.library.watchlist.length,
        favouritesCount: store.library.favourites.length,
        historyCount: store.library.history.length,
        collectionsCount: store.library.collections.length,
      },
      }
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `kinora-diagnostics-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      toast('Diagnostic report downloaded')
    } catch {
      toast('Could not download the diagnostic report')
    }
  }

  const handleImportFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      let parsed: unknown
      try {
        const text = e.target?.result as string
        parsed = JSON.parse(text)
      } catch {
        toast('Invalid backup file: not valid JSON')
        return
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        toast('Invalid backup file: not valid JSON')
        return
      }

      const backup = parsed as Record<string, unknown>
      const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
      if (backup.userPreferences && (!isRecord(backup.userPreferences) || backup.userPreferences.version !== 1)) {
        toast('Invalid backup file: user preferences section')
        return
      }
      if ((backup.prefs != null && !isRecord(backup.prefs)) || (backup.library != null && !isRecord(backup.library)) || (backup.personalMedia != null && typeof backup.personalMedia !== 'string')) {
        toast('Invalid backup file: data section')
        return
      }

      const previous = {
        userPreferences: store.userPreferences.preferences,
        prefs: store.prefs,
        library: store.library,
      }
      const restored: ('userPreferences' | 'prefs' | 'library')[] = []
      let failure = ''
      try {
        if (backup.userPreferences) {
          if (!store.userPreferences.restorePreferences(backup.userPreferences)) throw new Error('Could not restore user preferences to this profile. Check storage and try again.')
          restored.push('userPreferences')
        }
        if (backup.prefs && isRecord(backup.prefs)) {
          if (!store.importPrefs(backup.prefs)) throw new Error('Could not restore settings to this profile. Check storage and try again.')
          restored.push('prefs')
        }
        if (backup.library && isRecord(backup.library)) {
          if (!store.importLibrary(backup.library as unknown as Library)) throw new Error('Could not restore the library to this profile. Check storage and try again.')
          restored.push('library')
        }
        if (backup.personalMedia) {
          const result = store.mediaLibrary.importPersonalLibrary(backup.personalMedia as string)
          if (!result.success) {
            throw new Error(result.error?.startsWith('Could not save')
              ? 'Could not save restored personal media data. Check storage and try again.'
              : 'Invalid backup file: personal media section')
          }
        }
        toast('Backup restored successfully.')
        return
      } catch (error) {
        failure = error instanceof Error ? error.message : 'Could not restore backup. Check storage and try again.'
      }

      let rollbackSucceeded = true
      for (const section of restored.reverse()) {
        try {
          const succeeded = section === 'userPreferences'
            ? store.userPreferences.restorePreferences(previous.userPreferences)
            : section === 'prefs'
              ? store.importPrefs(previous.prefs)
              : store.importLibrary(previous.library)
          if (!succeeded) rollbackSucceeded = false
        } catch {
          rollbackSucceeded = false
        }
      }
      toast(rollbackSucceeded ? failure : `${failure} Earlier data could not all be restored; retry from your backup.`)
    }
    reader.onerror = () => toast('Could not read the selected backup file. Try again.')
    reader.onabort = () => toast('Backup file reading was cancelled. Select the file and try again.')
    reader.readAsText(file)
  }

  const ask = (title: string, body: string, action: string, run: () => void | Promise<void>) => setConfirm({ title, body, action, run })

  return (
    <>
      <Group title="Your data">
        <Row title="Export a backup" hint="Preferences, library, user preferences, and personal media data as a JSON file. Playlist and guide sources are not included.">
          <button type="button" className="btn btn-ghost btn-small" onClick={exportData}><Icon name="download" size={16} />Export</button>
        </Row>
        <Row title="Restore from backup" hint="Import a previously saved Kinora JSON configuration and preferences backup.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => importFileInput.current?.click()}>
            <Icon name="upload" size={16} />Restore
          </button>
          <input
            ref={importFileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) handleImportFile(file)
            }}
          />
        </Row>
        <Row title="Encrypted Vault Backup" hint="Password-protected .kinorabackup container with AES-GCM 256-bit encryption. Includes preferences, playlists, bouquets, smart collections and history.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setEncModalMode('export')}>
            <Icon name="lock" size={16} />Export Encrypted
          </button>
        </Row>
        <Row title="Restore Encrypted Vault" hint="Restore complete configuration and library state from a password-protected .kinorabackup file.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setEncModalMode('restore')}>
            <Icon name="shield" size={16} />Restore Encrypted
          </button>
        </Row>
        <Row title="Clear viewing history" hint={`${store.library.history.length} items and all resume points.`}>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => ask('Clear viewing history?', 'Recently watched and resume points are removed. Favourites, watchlist and collections stay.', 'Clear history', () => store.clearHistory())}>Clear</button>
        </Row>
        <Row title="Diagnostic report" hint="Scrubbed technical diagnostics (OS, display, version, source counts, no credentials).">
          <button type="button" className="btn btn-ghost btn-small" onClick={exportDiagnostics}><Icon name="activity" size={16} />Export report</button>
        </Row>
      </Group>

      <Group title="Server, Companion & Sync Architecture">
        <Row title="Platform Operating Mode" hint="Configure whether Kinora operates independently, acts as a home server, or connects to an existing server.">
          <div style={{ display: 'flex', gap: '8px' }}>
            {(['standalone', 'server', 'client'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn ${platformMode === m ? 'btn-primary' : 'btn-ghost'} btn-small`}
                onClick={async () => {
                  const previousMode = platformMode
                  const updated = await setPlatformMode(m, m === 'client' ? (serverTargetUrl.trim() || undefined) : undefined)
                  if (!updated || updated.mode !== m) {
                    toast('Could not change platform mode. Try again.')
                    return
                  }
                  if (m === 'server') {
                    const started = await startRemoteServer()
                    if (!started?.running) {
                      const restored = await setPlatformMode(previousMode)
                      toast(restored?.mode === previousMode
                        ? 'Could not start Kinora Server. Previous mode restored.'
                        : 'Could not start Kinora Server. Check the current mode and try again.')
                      return
                    }
                    clientSync.disconnect()
                    toast(`Kinora Server active on ${started.serverUrl}`)
                  } else if (m === 'standalone') {
                    clientSync.disconnect()
                    toast('Switched to Standalone Mode')
                  } else {
                    toast('Switched to Client Mode')
                  }
                  setPlatformModeState(m)
                  try {
                    localStorage.setItem('kinora.platform.mode.v1', m)
                  } catch {}
                }}
                style={{ textTransform: 'capitalize' }}
              >
                {m}
              </button>
            ))}
          </div>
        </Row>
        <Row
          title={
            platformMode === 'server'
              ? 'Kinora Server Active'
              : platformMode === 'client'
              ? 'Kinora Network Client'
              : 'Standalone Media Center'
          }
          hint={
            platformMode === 'server'
              ? 'Serving media sources, streaming services, and remote control access to connected smart TVs, phones, tablets, and authorized AI agents.'
              : platformMode === 'client'
              ? 'Connected to an existing central Kinora Server over your local network for shared playlists, guides, and watch progress.'
              : 'Operating independently with local media sources, guide storage, and private playback calibration on this device.'
          }
        >
          <button type="button" className="btn btn-secondary btn-small" onClick={() => setRemoteModalOpen(true)}>
            <Icon name="remote" size={16} />Connected Devices Hub
          </button>
        </Row>
        {platformMode === 'client' && (
          <Row
            title="Server Connection"
            hint={
              clientSync.status === 'connected'
                ? `Connected to ${clientSync.serverUrl} (${clientSync.sources.length} sources, ${clientSync.channels.length} channels synced)`
                : 'Use HTTPS. Copy the SHA-256 fingerprint from the server screen and verify it before pairing.'
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', maxWidth: '440px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="text"
                  placeholder="https://192.168.1.50:5198"
                  value={serverTargetUrl}
                  onChange={(e) => {
                    setServerTargetUrl(e.target.value)
                    setServerTargetFingerprint('')
                  }}
                  className="input-text"
                  style={{ flex: 1, padding: '6px 10px', fontSize: '13px' }}
                />
                <input
                  type="text"
                  placeholder="PIN"
                  maxLength={6}
                  value={serverTargetPin}
                  onChange={(e) => setServerTargetPin(e.target.value)}
                  className="input-text"
                  style={{ width: '70px', padding: '6px 10px', fontSize: '13px', textAlign: 'center' }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={!serverTargetUrl || !serverTargetPin || !serverTargetFingerprint || clientSync.status === 'connecting'}
                  onClick={async () => {
                    const cleanUrl = serverTargetUrl.trim().replace(/\/+$/, '')
                    const ok = await clientSync.pairWithServer(cleanUrl, serverTargetPin, serverTargetFingerprint)
                    if (ok) {
                      await setPlatformMode('client', cleanUrl)
                      toast('Connected to Kinora Server')
                    } else {
                      toast(clientSync.error || 'Connection failed')
                    }
                  }}
                >
                  {clientSync.status === 'connecting' ? 'Connecting...' : 'Connect'}
                </button>
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--text-muted)', fontSize: '12px' }}>
                Server TLS SHA-256 fingerprint
                <input
                  type="text"
                  value={serverTargetFingerprint}
                  onChange={(e) => setServerTargetFingerprint(e.target.value)}
                  className="input-text"
                  placeholder="Copy from the Kinora Server screen"
                  style={{ width: '100%', padding: '6px 10px', fontSize: '13px' }}
                />
              </label>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={async () => {
                    toast('Scanning local network for Kinora servers...')
                    const found = await discoverKinoraServers(2)
                    if (found.length > 0 && found[0]) {
                      const srv = found[0]
                      setServerTargetUrl(`https://${srv.ip}:${srv.port}`)
                      setServerTargetFingerprint('')
                      toast(`Found ${srv.name} at ${srv.ip}:${srv.port}`)
                    } else {
                      toast('No Kinora servers detected on local network')
                    }
                  }}
                >
                  <Icon name="search" size={14} />Scan LAN
                </button>
                {(clientSync.status === 'connected' || clientSync.status === 'syncing') && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={clientSync.status === 'syncing'}
                    onClick={async () => {
                      toast('Synchronizing with Kinora Server...')
                      const synced = await clientSync.syncAll()
                      toast(synced
                        ? 'Synchronized with Kinora Server'
                        : 'Server sync was incomplete. Existing data remains available; try again.')
                    }}
                  >
                    <Icon name="refresh" size={14} />{clientSync.status === 'syncing' ? 'Syncing...' : 'Sync Now'}
                  </button>
                )}
                {clientSync.status === 'connected' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      clientSync.disconnect()
                      toast('Disconnected from Kinora Server')
                    }}
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </div>
          </Row>
        )}
        <Row
          title="AI & Voice Services"
          hint="Capability-scoped natural command engine and opt-in push-to-talk voice controls. Microphone hardware remains inactive unless you explicitly turn it on and press Push-to-Talk."
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '480px', width: '100%' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                type="text"
                placeholder="Try: 'what is on TV', 'open guide', or 'tune to 101'"
                value={testAgentCommand}
                onChange={(e) => setTestAgentCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && testAgentCommand.trim()) {
                    e.preventDefault()
                    voiceControl.processNaturalCommand(testAgentCommand.trim()).then((res) => {
                      toast(res.message)
                    })
                  }
                }}
                className="input-text"
                style={{ flex: 1, padding: '6px 10px', fontSize: '13px' }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={!testAgentCommand.trim()}
                onClick={() => {
                  voiceControl.processNaturalCommand(testAgentCommand.trim()).then((res) => {
                    toast(res.message)
                  })
                }}
              >
                Execute
              </button>
              {voiceControl.config.microphoneEnabled && (
                <button
                  type="button"
                  className={`btn btn-small ${voiceControl.isListening ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    if (voiceControl.isListening) {
                      voiceControl.stopPushToTalk()
                    } else {
                      void voiceControl.startPushToTalk()
                    }
                  }}
                  aria-pressed={voiceControl.isListening}
                >
                  {voiceControl.isListening ? 'Listening...' : 'Push-to-Talk'}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8125rem' }}>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: voiceControl.isSpeechSupported ? 'pointer' : 'not-allowed',
                  opacity: voiceControl.isSpeechSupported ? 1 : 0.65,
                }}
              >
                <input
                  type="checkbox"
                  disabled={!voiceControl.isSpeechSupported}
                  checked={voiceControl.isSpeechSupported && voiceControl.config.microphoneEnabled}
                  onChange={(e) => {
                    voiceControl.updateConfig({ microphoneEnabled: e.target.checked })
                    toast(e.target.checked ? 'Push-to-talk microphone enabled (manual trigger only)' : 'Microphone access disabled')
                  }}
                />
                <span>Opt-in Push-to-Talk Mic</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={voiceControl.config.spokenResponsesEnabled}
                  onChange={(e) => voiceControl.updateConfig({ spokenResponsesEnabled: e.target.checked })}
                />
                <span>Spoken Replies</span>
              </label>
            </div>
            {voiceControl.isOfflineSpeechSupported ? (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-2)', lineHeight: 1.45 }}>
                Offline English speech recognition is ready. Kinora captures up to five seconds only after you press Push-to-Talk; audio stays in memory and is not sent over the network.
              </div>
            ) : !voiceControl.isSpeechSupported && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-2)', lineHeight: 1.45 }}>
                Speech recognition is unavailable in this runtime. Microphone capture stays disabled. Typed natural-language commands above still work locally.
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                aria-label="External AI provider"
                className="select"
                value={voiceControl.config.providerKind}
                onChange={(e) => voiceControl.updateConfig({ providerKind: e.target.value as 'none' | 'local-ollama' | 'openai-compatible' | 'custom-agent' })}
                style={{ fontSize: '0.8125rem' }}
              >
                <option value="none">Built-in Local Intent Engine Only</option>
                <option value="local-ollama">Local Ollama Endpoint</option>
                <option value="openai-compatible">OpenAI-Compatible API</option>
                <option value="custom-agent">External Agent Bridge</option>
              </select>
              {voiceControl.config.providerKind !== 'none' && (
                <input
                  type="url"
                  placeholder="Endpoint URL (e.g. http://127.0.0.1:11434)"
                  value={voiceControl.config.providerEndpoint}
                  onChange={(e) => voiceControl.updateConfig({ providerEndpoint: e.target.value })}
                  className="input-text"
                  style={{ flex: 1, minWidth: '180px', padding: '5px 8px', fontSize: '0.8125rem' }}
                />
              )}
            </div>
            {voiceControl.lastResult && (
              <div style={{ fontSize: '0.75rem', color: voiceControl.lastResult.success ? 'var(--text-2)' : 'var(--red, #e55)' }}>
                Last result: {voiceControl.lastResult.message}
              </div>
            )}
            {voiceControl.lastError && (
              <div style={{ fontSize: '0.75rem', color: 'var(--red, #e55)' }}>
                {voiceControl.lastError}
              </div>
            )}
            <div style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>
              Provider: {voiceControl.providerName} ({voiceControl.isListening ? 'Microphone active' : 'Hardware idle'})
            </div>
          </div>
        </Row>
      </Group>

      <Group title="Trakt.tv Scrobbler & Sync">
        <Row title="Trakt Account Integration" hint="Automatically scrobble watched titles and synchronize your viewing history with Trakt.tv.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setTraktModalOpen(true)}>
            <Icon name="history" size={16} />Trakt Settings
          </button>
        </Row>
      </Group>

      <Group title="Cache and storage">
        <Row title="Artwork & image cache" hint={`In-memory and cached thumbnails (${cacheStatus}).`}>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={async () => {
              const freedBytes = await clearArtworkCache()
              if (freedBytes === null) {
                setCacheStatus('Offline artwork cache could not be cleared')
                toast('Could not clear the offline artwork cache. In-memory artwork entries were cleared.')
                return
              }
              const stats = await getArtworkCacheStats().catch(() => null)
              const remaining = stats ? `${Math.round(stats.totalBytes / 1024)} KB` : '0 KB'
              setCacheStatus(`${remaining} (cleared ${Math.round(freedBytes / 1024)} KB)`)
              toast(freedBytes > 0 ? `Cleared ${Math.round(freedBytes / 1024)} KB of cached artwork` : 'Artwork and session caches cleared')
            }}
          >
            Clear Cache
          </button>
        </Row>
      </Group>
      <Group title="Configuration Backup & Portability">
        <Row title="Export Settings (.json)" hint="Download your preferences, theme customizations, channel numbers, and player calibrations as a portable JSON file.">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              let streamOffsets = {}
              try {
                const raw = localStorage.getItem('kinora.stream_offsets.v1')
                if (raw) streamOffsets = JSON.parse(raw)
              } catch {}
              const userPrefs = store.userPreferences?.preferences
              const exportPayload = {
                version: 2,
                exportedAt: new Date().toISOString(),
                prefs: store.prefs,
                userPreferences: userPrefs ?? {},
                library: store.library,
                streamOffsets,
              }
              const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `kinora-settings-backup-${new Date().toISOString().slice(0, 10)}.json`
              a.click()
              URL.revokeObjectURL(url)
              toast('Settings and library exported successfully')
            }}
          >
            <Icon name="download" size={16} />Export Settings
          </button>
        </Row>
        <Row title="Import Settings" hint="Restore preferences, channel customizations and library data from a previously exported Kinora JSON backup.">
          <label className="btn btn-ghost btn-small" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="folder" size={16} />Import Settings
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (!file) return
                const reader = new FileReader()
                reader.onload = (ev) => {
                  try {
                    const parsed = JSON.parse(ev.target?.result as string)
                    if (!parsed || typeof parsed !== 'object') {
                      toast('Invalid settings backup: not a valid JSON document')
                      return
                    }
                    const doc = parsed as Record<string, any>
                    if (typeof doc.version === 'number' && doc.version > 2) {
                      toast(`Invalid settings backup: unsupported schema version ${doc.version}`)
                      return
                    }

                    const rawPrefs = doc.prefs ?? parsed
                    if (!rawPrefs || typeof rawPrefs !== 'object') {
                      toast('Invalid settings backup: missing preferences section')
                      return
                    }

                    const p = rawPrefs as Record<string, unknown>
                    const validThemes = ['dark', 'midnight', 'dim', 'slate', 'oled', 'light']
                    const validDensities = ['compact', 'comfortable', 'spacious']
                    const validTextSizes = ['standard', 'large']
                    const validTimeFormats = ['24h', '12h']

                    if (p.theme !== undefined && !validThemes.includes(p.theme as string)) {
                      toast('Invalid settings backup: unknown theme value')
                      return
                    }
                    if (p.density !== undefined && !validDensities.includes(p.density as string)) {
                      toast('Invalid settings backup: unknown density value')
                      return
                    }
                    if (p.textSize !== undefined && !validTextSizes.includes(p.textSize as string)) {
                      toast('Invalid settings backup: unknown text size value')
                      return
                    }
                    if (p.timeFormat !== undefined && !validTimeFormats.includes(p.timeFormat as string)) {
                      toast('Invalid settings backup: unknown time format value')
                      return
                    }

                    // Pre-validate library structure if present
                    if (doc.library !== undefined) {
                      if (!doc.library || typeof doc.library !== 'object') {
                        toast('Invalid settings backup: corrupted library section')
                        return
                      }
                      if (doc.library.favourites && !Array.isArray(doc.library.favourites)) {
                        toast('Invalid settings backup: malformed favourites in library')
                        return
                      }
                      if (doc.library.watchlist && !Array.isArray(doc.library.watchlist)) {
                        toast('Invalid settings backup: malformed watchlist in library')
                        return
                      }
                      if (doc.library.watched && !Array.isArray(doc.library.watched)) {
                        toast('Invalid settings backup: malformed watched items in library')
                        return
                      }
                      if (doc.library.history && !Array.isArray(doc.library.history)) {
                        toast('Invalid settings backup: malformed history in library')
                        return
                      }
                      if (doc.library.collections && !Array.isArray(doc.library.collections)) {
                        toast('Invalid settings backup: malformed collections in library')
                        return
                      }
                      if (doc.library.reminders && !Array.isArray(doc.library.reminders)) {
                        toast('Invalid settings backup: malformed reminders in library')
                        return
                      }
                    }

                    // Pre-validation succeeded: build preferences object for single atomic update
                    const knownKeys = Object.keys(defaultPrefs) as (keyof Prefs)[]
                    const nextPrefs: Partial<Prefs> = {}
                    let updatedCount = 0
                    for (const k of knownKeys) {
                      if (k in p && p[k] !== undefined && p[k] !== null) {
                        nextPrefs[k] = p[k] as any
                        updatedCount++
                      }
                    }

                    // Snapshot previous state for rollback if storage or application fails
                    const previousPrefs = { ...store.prefs }
                    const previousLib = { ...store.library }
                    let extraCount = 0

                    try {
                      if (updatedCount > 0) {
                        if (!store.importPrefs(nextPrefs)) throw new Error('Preference storage failed')
                      }
                      if (doc.library && typeof doc.library === 'object') {
                        if (!store.importLibrary(doc.library)) throw new Error('Library storage failed')
                        extraCount++
                      }
                      if (doc.userPreferences && typeof doc.userPreferences === 'object') {
                        const key = `kinora.userPreferences.v1.${store.activeProfile?.id ?? 'default'}`
                        localStorage.setItem(key, JSON.stringify(doc.userPreferences))
                        extraCount++
                      }
                      if (doc.streamOffsets && typeof doc.streamOffsets === 'object') {
                        localStorage.setItem('kinora.stream_offsets.v1', JSON.stringify(doc.streamOffsets))
                        extraCount++
                      }

                      if (updatedCount > 0 || extraCount > 0) {
                        toast(`Settings and library imported successfully (${updatedCount} preferences, ${extraCount} data sections restored)`)
                      } else {
                        toast('No valid Kinora preferences found in backup file')
                      }
                    } catch {
                      // Rollback atomically on unexpected error
                      store.importPrefs(previousPrefs)
                      store.importLibrary(previousLib)
                      toast('Restore failed and was rolled back safely')
                    }
                  } catch {
                    toast('Failed to parse settings backup file')
                  }
                }
                reader.readAsText(file)
                e.target.value = ''
              }}
            />
          </label>
        </Row>
      </Group>

      <Group title="Setup and samples">
        <Row title="Run setup again" hint="Choose channels and a guide step by step. Nothing you already have is removed.">
          <Link to="/setup" className="btn btn-ghost btn-small" onClick={() => store.restartSetup()}>Open setup</Link>
        </Row>
        {store.playlists.length === 0 && (
          <Row title="Sample mode" hint="Fills Kinora with fictional films, series and channels so you can look around. Nothing streams. Your real library is kept apart, and sample mode ends when you add a source.">
            <Switch checked={store.prefs.demoMode} onChange={(v) => store.setPref('demoMode', v)} label="Sample mode" />
          </Row>
        )}
        {store.channelMode === 'demo' && (
          <>
            <Row title="Restore sample library" hint="Puts the sample activity back.">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => { store.resetLibrary('demo'); toast('Sample library restored') }}>Restore</button>
            </Row>
            <Row title="Restore sample sources" hint="Resets the Sources screen to its sample list.">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => { store.resetSources(); toast('Sample sources restored') }}>Restore</button>
            </Row>
          </>
        )}
      </Group>
      <Group title="Reset">
        <Row title="Empty the library" hint="Removes favourites, watchlist, collections, progress and history from this device. Sources stay.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => ask('Empty the library?', 'Favourites, watchlist, collections, progress and history are all removed from this device.', 'Empty library', () => store.resetLibrary('empty'))}>Empty</button>
        </Row>
        <Row title="Reset all settings" hint="Every preference on this page goes back to its default.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => ask('Reset all settings?', 'Appearance, playback, subtitle and guide preferences return to their defaults. Your library is not touched.', 'Reset settings', () => store.resetPrefs())}>Reset</button>
        </Row>
        <Row title="Erase all data (Factory reset)" hint="Permanently deletes all playlists, guides, preferences, personal library, and cached credentials on this device. Restarts into first-run setup.">
          <button type="button" className="btn btn-ghost btn-small" style={{ color: 'var(--red, #f44)' }} onClick={() => ask('Erase all data on this device?', 'This will permanently remove all playlists, EPG guides, preferences, personal collections, watch history, and cached metadata. Kinora will return to its clean initial state.', 'Erase everything', async () => {
            await saveSources({ sources: [], guides: [], mappings: [] })
            if (typeof localStorage !== 'undefined') {
              const keys = Object.keys(localStorage).filter((k) => k.startsWith('kinora.'))
              keys.forEach((k) => localStorage.removeItem(k))
            }
            store.resetLibrary('empty')
            store.resetPrefs()
            store.restartSetup()
            navigate('/setup', { replace: true })
            toast('All Kinora data erased. Starting fresh setup.')
          })}>Erase all</button>
        </Row>
      </Group>
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.title ?? ''}
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={async () => {
            try {
              await confirm?.run()
              toast('Done')
              setConfirm(null)
            } catch {
              toast('Action failed. Check the current state and try again.')
            }
          }}>{confirm?.action}</button>
        </>}
      >
        <p className="muted">{confirm?.body}</p>
      </Dialog>
      <EncryptedBackupModal
        open={encModalMode !== null}
        onClose={() => {
          setEncModalMode(null)
          if (restoreRequested) navigate('/settings/data', { replace: true })
        }}
        mode={encModalMode ?? 'export'}
        onRestoreSuccess={() => {
          if (restoreRequested && store.setupStatus === 'paused') store.finishSetup()
          if (restoreRequested) navigate('/settings/data', { replace: true })
        }}
      />
      <RemoteControlModal
        open={remoteModalOpen}
        onClose={() => setRemoteModalOpen(false)}
      />
      <TraktSettingsModal
        open={traktModalOpen}
        onClose={() => setTraktModalOpen(false)}
      />
    </>
  )
}

/** Version and shell details from Rust via the `app_info` IPC command; browser-only runs say so. */
function BuildRow() {
  const [state, setState] = useState<{ info: AppInfo | null } | { error: string } | 'loading'>('loading')
  useEffect(() => {
    let live = true
    getAppInfo()
      .then((info) => { if (live) setState({ info }) })
      .catch((e: unknown) => { if (live) setState({ error: e instanceof Error ? e.message : 'Could not read app information.' }) })
    return () => { live = false }
  }, [])

  const appDisplayName = isStaging() ? 'Kinora Staging' : 'Kinora'
  const envLabel = isStaging() ? 'Staging' : isProduction() ? 'Production' : 'Development'

  if (state === 'loading') return <Row title={appDisplayName}><span className="muted">Reading build details…</span></Row>
  if ('error' in state) return <Row title={appDisplayName} hint={state.error}><span className="pending-tag">Unavailable</span></Row>
  if (!state.info) {
    const channelName = formatChannelName(getVersionChannel(APP_VERSION, 'preview'))
    return (
      <Row title={appDisplayName} hint={`Running in web browser (${envLabel}). Channel: ${channelName}.`}>
        <span className="muted tnum">v{APP_VERSION} ({envLabel} Preview)</span>
      </Row>
    )
  }
  const { name, version, profile, os, arch, tauriVersion, commitHash, dataDir } = state.info
  const effectiveName = name || appDisplayName
  const channelName = formatChannelName(getVersionChannel(version, profile))
  const devBuildNotice = profile === 'debug' ? ' [Source / Development Build]' : ''
  const commitText = commitHash ? ` Commit: ${commitHash.slice(0, 7)}.` : ''
  return (
    <>
      <Row title={effectiveName} hint={`Native shell: Tauri ${tauriVersion} on ${os} (${arch}). Channel: ${channelName}.${commitText} Environment: ${APP_ENV}.`}>
        <span className="muted tnum">v{version} ({profile}) [{envLabel}]{devBuildNotice}</span>
      </Row>
      {dataDir && (
        <Row title="Active data directory" hint="Storage location for sources, cached guides, and credentials.">
          <span className="muted tnum" style={{ fontSize: '0.8125rem', wordBreak: 'break-all' }}>{dataDir}</span>
        </Row>
      )}
    </>
  )
}

function formatLastChecked(iso: string | null): string {
  if (!iso) return 'Not checked yet'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Not checked yet'
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function UpdatesRow({ onOpenWhatsNew }: { onOpenWhatsNew?: () => void }) {
  const sharedUpdater = useOptionalUpdater()
  const [localUpd, setLocalUpd] = useState<UpdaterState>(() => createInitialUpdaterState(APP_VERSION))
  const clientSync = useClientSync()
  const toast = useToast()

  const upd = sharedUpdater ? sharedUpdater.state : localUpd
  const updatePercent = upd.percent === null ? null : normalizeProgressPercent(upd.percent)

  const serverCompat = clientSync.serverInfo
    ? evaluateServerCompatibility(APP_VERSION, clientSync.serverInfo)
    : null

  const onChannelChange = (channel: UpdateChannel) => {
    if (sharedUpdater) {
      sharedUpdater.setChannel(channel)
    } else {
      saveUpdateChannel(channel)
      setLocalUpd((prev) => ({ ...prev, channel }))
    }
    toast(`Release channel set to ${channel === 'prerelease' ? 'Pre-release (opt-in)' : 'Stable'}`)
  }

  const onAutoCheckChange = (enabled: boolean) => {
    if (sharedUpdater) {
      sharedUpdater.setAutoCheckEnabled(enabled)
    } else {
      saveAutoCheckEnabled(enabled)
      setLocalUpd((prev) => ({ ...prev, autoCheckEnabled: enabled }))
    }
    toast(enabled ? 'Automatic background update checks enabled' : 'Automatic background update checks disabled')
  }

  const onCheck = async () => {
    if (sharedUpdater) {
      await sharedUpdater.checkNow({ force: true, silent: false })
      return
    }
    setLocalUpd((prev) => ({
      ...prev,
      stage: 'checking',
      error: null,
      message: 'Checking official Kinora release channel...',
    }))
    try {
      const res = await checkForUpdates(null, upd.channel === 'prerelease', true)
      setLocalUpd((prev) => reduceUpdateCheckResult(prev, res))
      if (res?.status === 'available') {
        toast(`Update available: Kinora v${res.latestVersion}`)
      } else if (res?.status === 'upToDate') {
        toast(`Kinora is up to date (v${res.currentVersion})`)
      } else if (res?.status === 'unsupportedPlatform') {
        toast(`Update found for other platforms: ${res.error ?? 'Platform unsupported'}`)
      } else if (res?.error) {
        toast(`Update check failed: ${res.error}`)
      }
    } catch {
      setLocalUpd((prev) => ({
        ...prev,
        stage: 'failed',
        error: 'Could not reach update service.',
        message: 'Update check failed: could not reach release server.',
      }))
      toast('Could not check for updates')
    }
  }

  const onInstall = async () => {
    if (sharedUpdater) {
      await sharedUpdater.downloadAndInstall()
      return
    }
    if (!upd.hasSignature) {
      const err = 'Refused to install update: missing cryptographic Minisign signature.'
      toast(err)
      setLocalUpd((prev) => ({ ...prev, stage: 'failed', error: err, message: err }))
      return
    }
    setLocalUpd((prev) => ({
      ...prev,
      stage: 'downloading',
      percent: 0,
      error: null,
      message: 'Downloading signed update package...',
    }))
    try {
      const res = await installUpdate((progress) => {
        setLocalUpd((prev) => {
          if (progress.stage === 'downloading') {
            return {
              ...prev,
              stage: 'downloading',
              percent: progress.percent ?? prev.percent,
              downloadedBytes: progress.downloadedBytes ?? prev.downloadedBytes,
              totalBytes: progress.totalBytes ?? prev.totalBytes,
              message: progress.percent !== undefined ? `Downloading update (${progress.percent}%)...` : 'Downloading update...',
            }
          }
          if (progress.stage === 'downloaded') {
            return { ...prev, stage: 'downloaded', percent: 100, message: 'Download completed. Preparing verification...' }
          }
          if (progress.stage === 'verifying') {
            return { ...prev, stage: 'verifying', message: 'Verifying Minisign signature...' }
          }
          if (progress.stage === 'verified') {
            return { ...prev, stage: 'verified', signatureVerified: true, message: 'Signature verified. Ready to install.' }
          }
          if (progress.stage === 'installing') {
            return { ...prev, stage: 'installing', message: 'Installing verified update package...' }
          }
          if (progress.stage === 'restartRequired' || progress.stage === 'done') {
            return { ...prev, stage: 'restartRequired', signatureVerified: true, message: 'Update installed. Restart Kinora to complete the upgrade.' }
          }
          return prev
        })
      }, upd.manifestUrl)
      if (res.success) {
        recordUpdateHistory({
          fromVersion: upd.currentVersion,
          toVersion: res.installedVersion ?? upd.targetVersion ?? 'latest',
          stage: 'restartRequired',
          note: 'Verified and installed via Tauri updater; restart required.',
        })
        toast('Update verified and installed. Restart Kinora to apply.')
        setLocalUpd((prev) => ({
          ...prev,
          stage: 'restartRequired',
          signatureVerified: true,
          message: 'Update installed. Restart Kinora to apply the new version.',
        }))
      } else {
        const err = res.error ?? 'Unknown error'
        recordUpdateHistory({
          fromVersion: upd.currentVersion,
          toVersion: upd.targetVersion ?? 'unknown',
          stage: 'failed',
          note: err,
        })
        toast(`Update installation failed: ${err}`)
        setLocalUpd((prev) => ({
          ...prev,
          stage: 'failed',
          error: err,
          message: `Update failed (v${prev.currentVersion} remains intact): ${err}`,
        }))
      }
    } catch (e) {
      const err = e instanceof Error ? e.message : 'Unknown error'
      toast(`Update installation failed: ${err}`)
      setLocalUpd((prev) => ({
        ...prev,
        stage: 'failed',
        error: err,
        message: `Update failed (v${prev.currentVersion} remains intact): ${err}`,
      }))
    }
  }

  const onRestart = async () => {
    if (sharedUpdater) {
      await sharedUpdater.restartNow()
    } else {
      await restartApp()
    }
  }

  const isBusy = sharedUpdater
    ? sharedUpdater.isBusy
    : upd.stage === 'checking' ||
      upd.stage === 'downloading' ||
      upd.stage === 'verifying' ||
      upd.stage === 'installing'

  const canSelfInstall = upd.canSelfInstall !== false
  const externalUpdateUrl = upd.downloadUrl ?? upd.releaseUrl
  const sizeLabel = formatDownloadSize(upd.assetSizeBytes ?? upd.totalBytes)
  const releaseDateShort = upd.releaseDate ? upd.releaseDate.slice(0, 10) : null
  const lastCheckedText = formatLastChecked(upd.lastSuccessfulCheckAt ?? upd.lastCheckedAt)
  const availableDetails = [
    upd.targetVersion ? `Version v${upd.targetVersion}` : null,
    releaseDateShort ? `Released ${releaseDateShort}` : null,
    sizeLabel ? `Size ${sizeLabel}` : null,
    canSelfInstall
      ? upd.hasSignature
        ? 'Minisign signature present'
        : 'Missing signature (install blocked)'
      : upd.installHint ?? 'External package update',
    canSelfInstall ? 'Restart required after installation' : null,
  ].filter(Boolean).join(' | ')

  return (
    <>
      <Row
        title="Software updates"
        hint={`${describeUpdaterStage(upd.stage)}: ${upd.message} (Installed v${upd.currentVersion}. Last checked: ${lastCheckedText}.)`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <select
              aria-label="Update release channel"
              className="select"
              value={upd.channel}
              disabled={isBusy}
              onChange={(e) => onChannelChange(e.target.value as UpdateChannel)}
              style={{ fontSize: '0.8125rem' }}
            >
              <option value="stable">Stable Channel</option>
              <option value="prerelease">Pre-release Channel</option>
            </select>
            {upd.stage === 'restartRequired' && inNativeShell() && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => void onRestart()}
              >
                Restart Now to Apply
              </button>
            )}
            {upd.stage === 'available' && inNativeShell() && canSelfInstall && upd.hasSignature && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={isBusy}
                onClick={() => void onInstall()}
              >
                Download &amp; Install
              </button>
            )}
            {upd.stage === 'available' && externalUpdateUrl && (!inNativeShell() || !canSelfInstall) && (
              <a href={externalUpdateUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-small">
                {upd.installKind === 'android-apk'
                  ? 'Download APK'
                  : upd.installKind === 'linux-flatpak' || upd.installKind === 'linux-package'
                    ? 'View Release'
                    : 'Download update'}
              </a>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={isBusy}
              onClick={() => void onCheck()}
            >
              {upd.stage === 'checking' ? 'Checking...' : upd.stage === 'failed' ? 'Retry check' : 'Check for updates'}
            </button>
            {onOpenWhatsNew && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={onOpenWhatsNew}
              >
                What's New &amp; History
              </button>
            )}
          </div>
          {(upd.stage === 'downloading' || upd.stage === 'verifying' || upd.stage === 'installing') && updatePercent !== null && (
            <div style={{ width: '240px', height: '6px', borderRadius: '4px', background: 'var(--surface-3, rgba(255,255,255,0.1))', overflow: 'hidden' }} role="progressbar" aria-valuenow={Math.round(updatePercent)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${updatePercent}%`, height: '100%', background: 'var(--accent)' }} />
            </div>
          )}
        </div>
      </Row>
      {upd.stage === 'available' && upd.targetVersion && (
        <Row
          title={`Update available: v${upd.targetVersion}`}
          hint={availableDetails}
        >
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {onOpenWhatsNew && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={onOpenWhatsNew}
              >
                View Release Notes
              </button>
            )}
            {upd.releaseUrl && (
              <a
                href={upd.releaseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-link"
              >
                GitHub Release
              </a>
            )}
          </div>
        </Row>
      )}
      <Row
        title="Automatic update checks"
        hint="Check the official Kinora GitHub release manifest at startup and periodically in the background. Updates are never installed without your confirmation."
      >
        <Switch
          label="Automatic update checks"
          checked={upd.autoCheckEnabled}
          onChange={onAutoCheckChange}
        />
      </Row>
      {serverCompat && (
        <Row title="Kinora Server compatibility" hint={serverCompat.message}>
          <span className="muted tnum">
            {serverCompat.status === 'compatible'
              ? `Compatible (Server v${serverCompat.serverVersion})`
              : serverCompat.status === 'clientOutdated'
              ? 'Client update required'
              : serverCompat.status === 'serverOutdated'
              ? 'Server update recommended'
              : 'Unknown'}
          </span>
        </Row>
      )}
    </>
  )
}

function LabsSection() {
  const { flags, definitions, setFlag, resetFlags } = useAllFeatureFlags()
  const toast = useToast()

  const categories: { key: FlagCategory; title: string; hint: string }[] = [
    { key: 'playback', title: 'Playback & Audio DSP', hint: 'Core player capabilities and timeshift systems' },
    { key: 'integrations', title: 'Integrations & Protocols', hint: 'External servers, middleware, and casting targets' },
    { key: 'discovery', title: 'Discovery & Media Organisation', hint: 'Multi-screen grids, taxonomy, and directory browsing' },
    { key: 'system', title: 'System & Automation', hint: 'Screensavers, voice input, and health telemetry' },
  ]

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <p className="faint" style={{ margin: 0, fontSize: '0.875rem' }}>
          Enable or disable modular subsystems and experimental features. Changes take effect immediately.
        </p>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => {
            resetFlags()
            toast('Reset all feature flags to defaults')
          }}
        >
          <Icon name="refresh" size={14} />
          Reset All Defaults
        </button>
      </div>

      {categories.map((cat) => {
        const catFlags = definitions.filter((f) => f.category === cat.key)
        if (catFlags.length === 0) return null
        return (
          <Group key={cat.key} title={cat.title}>
            {catFlags.map((meta) => {
              const enabled = flags[meta.key] ?? meta.defaultValue
              return (
                <Row
                  key={meta.key}
                  id={`flag-${meta.key}`}
                  title={meta.name}
                  badge={
                    <span
                      className={`badge ${meta.stability === 'stable' ? 'badge-accent' : meta.stability === 'beta' ? 'badge-warn' : 'badge-bad'}`}
                      style={{ fontSize: '0.625rem', padding: '1px 6px', textTransform: 'uppercase' }}
                    >
                      {meta.stability}
                    </span>
                  }
                  hint={meta.description}
                >
                  <Switch
                    checked={enabled}
                    onChange={(v) => {
                      setFlag(meta.key, v)
                      toast(v ? `Enabled ${meta.name}` : `Disabled ${meta.name}`)
                    }}
                    label={meta.name}
                  />
                </Row>
              )
            })}
          </Group>
        )
      })}
    </>
  )
}

function About() {
  const store = useStore()
  const sharedUpdater = useOptionalUpdater()
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [appVersion, setAppVersion] = useState<string>(APP_VERSION)

  useEffect(() => {
    void getAppInfo().then((info) => {
      if (info) setAppVersion(info.version)
    })
  }, [])
  const shortcuts: [string, string][] = [
    ['/', 'Search from anywhere'],
    ['Page Up / Page Down', 'Change channel in Live TV'],
    ['Arrow keys', 'Move through the guide, tabs and search results'],
    ['Enter', 'Open the focused programme or result'],
    ['Escape', 'Close a dialog, clear search, leave the player'],
    ['Left / Right', 'Move the resume point 10 seconds in the player'],
    ['C', 'Subtitles on or off in the player'],
    ['F', 'Full screen in the player'],
    ['M', 'Mute in the player'],
  ]
  return (
    <>
      <div className="about-creator-card">
        <div className="about-creator-brand">
          <div className="about-creator-logo" aria-hidden="true">
            <KPlayMark size={28} idPrefix="about" />
          </div>
          <div>
            <h3 className="about-creator-product">{isStaging() ? 'Kinora Staging (KinoraTV)' : 'Kinora (KinoraTV)'}</h3>
            <p className="about-creator-by">
              Created by{' '}
              <a
                href="https://github.com/millsydotdev"
                target="_blank"
                rel="noopener noreferrer"
                className="about-creator-link"
              >
                millsydotdev
              </a>
            </p>
          </div>
        </div>
        <p className="about-creator-licence">
          Open-source software released under the MIT License. Contributions, bug reports, and pull requests are welcome.
        </p>
        <div className="about-creator-actions">
          <a
            href="https://github.com/millsydotdev/KinoraTV"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-small"
          >
            <Icon name="link" size={14} /> GitHub Repository
          </a>
          <a
            href="https://github.com/millsydotdev/KinoraTV/blob/main/CONTRIBUTING.md"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-small"
          >
            <Icon name="link" size={14} /> Contributing Guide
          </a>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setWhatsNewOpen(true)}
          >
            <Icon name="sparkles" size={14} /> What's New in v{appVersion}
          </button>
        </div>
      </div>

      <Group title="This build">
        <BuildRow />
        <UpdatesRow onOpenWhatsNew={() => setWhatsNewOpen(true)} />
        <Row title="Your content" hint="Kinora has no channels or films of its own. It plays the sources you add, and is not responsible for what they contain."><span className="muted">Your sources</span></Row>
        <Row title="Sample mode" hint="Optional. Its films, series, channels and schedules are fictional, and its artwork was generated by AI for this project."><span className="muted">{store.channelMode === 'demo' ? 'On' : 'Off'}</span></Row>
      </Group>
      <Group title="Typefaces">
        <Row title="Hanken Grotesk" hint="Interface text. SIL Open Font License 1.1."><span className="muted">OFL</span></Row>
        <Row title="Third-party notices" hint="Every package Kinora ships, with its licence text.">
          <a href="/THIRD-PARTY-NOTICES.txt" target="_self" className="text-link">Open</a>
        </Row>
      </Group>
      <Group title="Keyboard shortcuts">
        <dl className="shortcut-list">
          {shortcuts.map(([k, v]) => (
            <div key={k}><dt><span className="kbd">{k}</span></dt><dd>{v}</dd></div>
          ))}
        </dl>
      </Group>

      <WhatsNewModal
        open={whatsNewOpen}
        onClose={() => setWhatsNewOpen(false)}
        profileId={store.activeProfile.id}
        onlineReleaseNotice={
          sharedUpdater?.state.stage === 'available' && sharedUpdater.state.targetVersion
            ? {
                version: sharedUpdater.state.targetVersion,
                releaseDate: sharedUpdater.state.releaseDate,
                notes: sharedUpdater.state.releaseNotes,
              }
            : null
        }
      />
    </>
  )
}
