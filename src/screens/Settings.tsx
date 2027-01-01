import { subtitleCueBackground, subtitleCueEdges } from '../lib/subtitles'
import { extraSettingLinks } from './settings/SettingsSearchCatalog'
import { FEATURE_FLAGS, useFeatureFlag } from '../lib/featureFlags'
import { formatStorageBytes as formatBytesHelper } from '../lib/storageBytes'
import { interfaceSoundCategories, isSoundFeedbackAvailable } from '../lib/soundEffects'
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom'
import type { InputAction, InputSourceKind } from '../lib/inputManager'
import { getTopOverlay } from '../lib/overlayFocus'
import { focusAndReveal } from '../lib/remoteNav'
import { getPinLockoutRemainingSeconds } from '../lib/crypto'
import { Dialog } from '../components/Dialog'
import { ContextualTip } from '../components/ContextualTip'
import { Icon, type IconName } from '../components/Icon'
import { SidebarCustomizationSettings } from './settings/SidebarCustomizationSettings'
import { useToast } from '../components/Toast'
import { NotificationContext } from '../components/Notifications'
import { PageHeader } from '../components/PageHeader'
import { Segmented, Switch } from '../components/ui'
import { getAppInfo, inNativeShell, getArtworkCacheStats, clearArtworkCache, APP_VERSION, getPlatformMode, setPlatformMode, startRemoteServer, discoverKinoraServers, type PlatformMode, saveSources, openLocalMediaFolder } from '../lib/native'
import { useClientSync } from '../lib/clientSync'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { externalAgentTransportIssue, useVoiceAndAgentControl } from '../lib/voiceAndAgent'
import { CODEC_HELP, codecSupport } from '../lib/playback'
import { ACCENTS, ACCENT_ROLE_LABELS, ACCENT_ROLES, SPATIAL_ENVIRONMENTS, THEME_PRESETS, defaultAccentRoleValue, resolveAppearance, safeHex, type AccentName, type AccentRole } from '../lib/theme'
import { applyInlineAppearanceTokens } from '../lib/appearanceInlineTokens'
import { MATERIAL_ACTIVE_SURFACES, MATERIAL_PRESETS, MATERIAL_SURFACES, classicMaterial, defaultSpatialMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial, type MaterialConfig, type MaterialProperty, type MaterialSurface } from '../lib/material'
import { defaultPrefs, useStore, type Prefs } from '../state/store'
import { parseSubtitleAppearanceDocument, readSubtitleAppearance } from '../lib/subtitleAppearance'
import { parseCalibrationDocument, readCalibration } from '../lib/playerCalibration'
import { mergeLibraryBackup, readPortableLibraryBackup } from '../lib/backupLibraryRestore'
import { guardedFactoryLibraryErase, isLocalOnlyFactoryResetSupported, NATIVE_FACTORY_RESET_UNAVAILABLE } from '../state/factoryLibraryErase'
import { GEOMETRY_ROLE_MAX, defaultGeometry, resolveGeometry, selectGeometryPreset, resetGeometryRole } from '../lib/geometry'
import { defaultTypography, resolveTypography } from '../lib/typography'
import { defaultMotion, resolveMotion } from '../lib/motion'
import { appearanceLookSettings, loadAppearanceLooks, parseAppearanceLooks, saveAppearanceLooks, type AppearanceLook, type AppearanceLookSettings } from '../lib/appearanceLooks'
import { useLocalMedia } from '../state/localMedia'
import { ProfilePermissionError, useProfiles } from '../state/profiles'
import { useSubtitleAppearance } from '../state/useSubtitleAppearance'
import { Input } from '../components/design-system/Input'
import { DropdownSelect } from '../components/design-system/DropdownSelect'
import { EncryptedBackupModal } from '../components/EncryptedBackupModal'
import { RemoteControlModal } from '../components/RemoteControlModal'
import { TraktSettingsModal } from '../components/TraktSettingsModal'
import { DEFAULT_BINGE_SETTINGS, loadBingeSettings, saveBingeSettings } from '../lib/bingeMode'
import { GenreArtworkSettings } from '../components/GenreArtworkSettings'
import { Group, Row } from './settings/SettingsPrimitives'
import { SettingsThemeChoices } from './settings/SettingsThemeChoices'
import { CastingSettings } from './settings/SettingsCastingSection'
import { About, LabsSection, NotificationsSection, PrivacySection, ShortcutsSection } from './settings/SettingsSystemSections'
import './Settings.css'

function StudioScenePicker({ value, onChange }: {
  value: 'cinema' | 'warm' | 'detail'
  onChange: (scene: 'cinema' | 'warm' | 'detail') => void
}) {
  return (
    <div className="appearance-stage-scenes" role="group" aria-label="Preview backdrop scene" aria-describedby="appearance-stage-description">
      {([
        ['cinema', 'Cinema Dark'],
        ['warm', 'Warm Room'],
        ['detail', 'High Detail'],
      ] as const).map(([scene, label]) => (
        <button type="button" key={scene} className="appearance-scene-button" aria-pressed={value === scene} onClick={() => onChange(scene)}>
          {label}
        </button>
      ))}
    </div>
  )
}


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
  { id: 'storage', label: 'Local Media Library', icon: 'library', blurb: 'Add personal media folders, refresh your library and check disk space.' },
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
  { label: 'Personal', ids: ['appearance', 'profiles', 'privacy', 'shortcuts', 'notifications'] },
  { label: 'Media', ids: ['playback', 'audio', 'subtitles', 'epg', 'dvr', 'library', 'storage', 'metadata', 'genres'] },
  { label: 'Connected', ids: ['sources', 'casting'] },
  { label: 'System', ids: ['data', 'labs', 'about'] },
] as const

type BoolPref = { [K in keyof Prefs]-?: Prefs[K] extends boolean ? K : never }[keyof Prefs]

type MaterialSetter = <K extends keyof Prefs>(key: K, value: Prefs[K]) => void

function updateMaterialValue(prefs: MaterialConfig, setPref: MaterialSetter, property: MaterialProperty, value: number) {
  setPref('material', { ...prefs, values: { ...prefs.values, [property]: value } })
}

function updateSurfaceValue(prefs: MaterialConfig, setPref: MaterialSetter, surface: MaterialSurface, property: MaterialProperty, value: number) {
  setPref('material', { ...prefs, surfaces: { ...prefs.surfaces, [surface]: { ...prefs.surfaces[surface], [property]: value } } })
}

function resetSurfaceProperty(prefs: MaterialConfig, setPref: MaterialSetter, surface: MaterialSurface, property: MaterialProperty | 'tier') {
  const surfaces = { ...prefs.surfaces }
  const override = surfaces[surface]
  if (!override || override[property] === undefined) return
  const nextOverride = { ...override }
  delete nextOverride[property]
  if (Object.keys(nextOverride).length) surfaces[surface] = nextOverride
  else delete surfaces[surface]
  setPref('material', { ...prefs, surfaces })
}

function MaterialRange({ label, property, min, max, step, value, unit, inherited, onChange, onReset }: {
  label: string; property: MaterialProperty; min: number; max: number; step: number; value: number; unit: string
  inherited?: false | 'global' | 'role'; onChange: (value: number) => void; onReset?: () => void
}) {
  const id = `material-${property}-${useId().replace(/:/g, '')}`
  const inputRef = useRef<HTMLInputElement>(null)
  return <div id={`material-${onReset ? 'surface' : 'global'}-${property}`} className="settings-material-range" data-material-property={property}>
    <label htmlFor={id}>{label}{inherited && <small>Inherits {inherited}</small>}</label>
    <input ref={inputRef} id={id} type="range" data-native-range-keys="true" min={min} max={max} step={step} value={Math.round(value)} aria-valuetext={`${Math.round(value)} ${unit === '%' ? 'percent' : unit === 'px' ? 'pixels' : unit}`} onChange={(event) => onChange(Number(event.target.value))} />
    <output htmlFor={id}>{Math.round(value)}{unit}</output>
    {onReset && !inherited && <button type="button" className="btn btn-secondary" onClick={() => {
      // The button disappears once inheritance is restored. Keep focus on
      // the still-present control for the same property.
      onReset()
      inputRef.current?.focus()
    }} aria-label={`Reset ${label} to inherited`}>Reset</button>}
  </div>
}

const SUBTITLE_OPACITY_DEFAULT = '0.75'
const SUBTITLE_OPACITY_CHOICES = [
  { value: '0', label: 'None (0%)' },
  { value: '0.4', label: 'Soft (40%)' },
  { value: SUBTITLE_OPACITY_DEFAULT, label: 'Standard (75%)' },
  { value: '1', label: 'Opaque (100%)' },
]
const SUBTITLE_STYLE_CHOICES = [
  { value: 'shadow', label: 'Shadow' },
  { value: 'outline', label: 'Outline' },
  { value: 'boxed', label: 'Boxed' },
] as const
const SUBTITLE_OPACITY_DEPENDENCY = 'Only applies to the Boxed subtitle style.'
const SUBTITLE_LANGUAGE_DEPENDENCY = 'Used when a stream offers subtitles in this language.'
const AUDIO_LANGUAGE_DEPENDENCY = 'Chosen when a stream offers more than one.'
const INTERFACE_LEVEL_DEPENDENCY = 'Requires Interface sounds to be on and browser audio to be available.'
const INTERFACE_LEVEL_UNAVAILABLE = 'Interface sounds are unavailable in this session.'

type SettingDirectLink = {
  label: string; section: string; rowId: string; keywords: string
  description?: string; defaultValue?: string; dependency?: string; nativeOnly?: boolean; fallbackRowId?: string
}
const settingDescription = ({ description, defaultValue, dependency, nativeOnly }: SettingDirectLink) =>
  [description, defaultValue ? `Default: ${defaultValue}.` : undefined, dependency, nativeOnly && !inNativeShell() ? 'Unavailable in this browser preview.' : undefined].filter(Boolean).join(' ') || undefined
const MEDIA_TOGGLE_SEARCH_IDS: Partial<Record<BoolPref, string>> = {
  autoplayNext: 'set-auto-next-episode',
  soundFeedback: 'set-interface-sounds',
  subtitles: 'set-show-subtitles-by-default',
}
export const SETTING_DIRECT_LINKS: readonly SettingDirectLink[] = [
  { label: 'Play next episode automatically', section: 'playback', rowId: 'set-auto-next-episode', keywords: 'auto-next autoplay next episode binge countdown', defaultValue: defaultPrefs.autoplayNext ? 'On' : 'Off', dependency: 'Requires an available next episode and Smart Binge to be enabled.' },
  { label: 'User-Agent profile', section: 'playback', rowId: 'set-user-agent-profile', keywords: 'user agent user-agent stream header playback compatibility', defaultValue: 'Default (Kinora Native)', dependency: 'Only affects compatible stream requests. A source-specific User-Agent takes precedence.' },
  { label: 'Interface sounds', section: 'audio', rowId: 'set-interface-sounds', keywords: 'interface sounds chimes user interface focus channel navigation cues feedback', defaultValue: defaultPrefs.soundFeedback ? 'On' : 'Off', dependency: 'Sound cues require browser audio. This does not control programme or music volume.' },
  { label: 'Show subtitles by default', section: 'subtitles', rowId: 'set-show-subtitles-by-default', keywords: 'show automatically enable subtitles by default captions accessibility', defaultValue: defaultPrefs.subtitles ? 'On' : 'Off', dependency: 'Only affects compatible playback with an available subtitle track.' },
  { label: 'Hide watched films', section: 'library', rowId: 'set-hide-watched-films', keywords: 'movies watched finished completed filter films catalogue', defaultValue: defaultPrefs.hideWatched ? 'On' : 'Off', description: 'Hide films marked watched from Films. Does not clear viewing history.' },
  { label: 'Recording alerts', section: 'notifications', rowId: 'set-recording-alerts', keywords: 'dvr recording alert starts completes capture', description: 'Show alerts when a scheduled recording starts or completes.', defaultValue: defaultPrefs.recordingAlerts ? 'On' : 'Off', dependency: 'Applies to scheduled DVR recordings.' },
  { label: 'Background refresh alerts', section: 'notifications', rowId: 'set-background-refresh-alerts', keywords: 'notification alert playlist xmltv guide background source refresh', description: 'Show alerts when a playlist or guide refresh finishes.', defaultValue: defaultPrefs.refreshAlerts ? 'On' : 'Off' },
  { label: 'Desktop Alerts', section: 'notifications', rowId: 'set-desktop-alerts', keywords: 'desktop notifications permission system enable reminder recording', description: 'Find the desktop notification permission control.', dependency: 'Requires notification support and permission in this environment.' },
  { label: 'Enable Kids bedtime curfew', section: 'profiles', rowId: 'set-enable-kids-bedtime-curfew', keywords: 'kids child household bedtime curfew screen time', defaultValue: 'Off' },
  { label: 'Sample mode', section: 'data', rowId: 'set-sample-mode', keywords: 'sample mode demo fictional films playlists television onboarding', defaultValue: defaultPrefs.demoMode ? 'On' : 'Off', dependency: 'Available without playlists, Xtream sources or XMLTV guides.' },
  { label: 'Theme presets', section: 'appearance', rowId: 'set-curated-visual-presets', keywords: 'theme appearance studio style dark light midnight dim slate oled spatial glass classic look', description: 'Choose a coordinated theme and accent in the Appearance Studio.', defaultValue: defaultPrefs.themeMode, dependency: 'Preview the look before applying it to the active profile.' },
  { label: 'Glass material controls', section: 'appearance', rowId: 'material-preset', keywords: 'material glass spatial blur translucency opacity surface refraction tint reflection elevation depth', description: 'Choose a material preset, then fine-tune the surface controls below.' },
  { label: 'Material performance tier', section: 'appearance', rowId: 'material-performance-tier', keywords: 'performance rendering quality tier full optical balanced lightweight solid fallback backdrop sampling', description: 'Choose which backdrop effects this appearance requests.' },
  { label: 'Live material preview', section: 'appearance', rowId: 'appearance-studio-stage-title', keywords: 'live spatial studio stage preview backdrop scene cinema dark warm room high detail', description: 'Compare visual material roles over artwork without opening media.' },
  { label: 'Saved appearance looks', section: 'appearance', rowId: 'set-save-this-preview', keywords: 'my looks preset export import duplicate preview apply revert', description: 'Save a reusable profile-specific appearance look without library or source data.', dependency: 'Requires an appearance preview and a name for the saved look.' },
  { label: 'Text size and motion', section: 'appearance', rowId: 'set-text-scale', keywords: 'appearance foundations geometry corner radius typography font text scale line height density motion reduced', description: 'Configure geometry, typography and motion together in Appearance foundations.', defaultValue: String(defaultPrefs.typography.textScale) + '% text scale', dependency: 'System accessibility preferences can reduce motion.' },
  { label: 'Geometry preset', section: 'appearance', rowId: 'appearance-geometry-preset', keywords: 'corners radius refined soft rounded compact rounded rectangle', description: 'Choose a coordinated set of surface corners.', defaultValue: 'Refined' },
  { label: 'Individual corner roles', section: 'appearance', rowId: 'appearance-individual-corner-roles', keywords: 'geometry corner radius structural surfaces floating controls artwork navigation player custom override', description: 'Open role-specific corner controls rather than changing all surfaces at once.', defaultValue: 'Use the current geometry preset for each role' },
  { label: 'Typography details', section: 'appearance', rowId: 'appearance-typography-details', keywords: 'type heading supporting text scale font weight line height density', description: 'Open heading, supporting text and spacing controls.', defaultValue: '100% heading and supporting scale, 1.45 line height, standard weight and density' },
  { label: 'Motion intensity', section: 'appearance', rowId: 'appearance-motion-intensity', keywords: 'animations movement system reduce motion full refined minimal reduced', description: 'Choose how much motion Kinora uses.', defaultValue: 'Refined', dependency: 'The system reduced-motion preference takes priority.' },
  { label: 'Accent colour', section: 'appearance', rowId: 'set-accent-colour', keywords: 'accent color colour environment red blue green teal custom secondary', description: 'Choose the primary interface accent.', defaultValue: defaultPrefs.accent, dependency: 'Appearance changes are previewed until applied.' },
  { label: 'Layout mode', section: 'appearance', rowId: 'set-layout-mode', keywords: 'layout compact wide tv mode 10ft sidebar', description: 'Select the desktop layout or TV-oriented layout.', defaultValue: defaultPrefs.layoutMode, dependency: 'Available space and active view mode affect the layout.' },
  { label: 'Navigation', section: 'appearance', rowId: 'set-navigation-customization', keywords: 'sidebar navigation order reorder favourite favorite hide show density compact comfortable destinations', description: 'Arrange supported navigation destinations and density.', dependency: 'Only destinations enabled for this profile can be shown.' },
  { label: 'Display options', section: 'appearance', rowId: 'set-display-options', keywords: 'glow border artwork animations badges ratings transparency', description: 'Control artwork backgrounds, transitions, ratings and accessibility display options.', dependency: 'Individual options depend on artwork, available ratings and system accessibility.' },
  { label: 'Streaming quality', section: 'playback', rowId: 'set-streaming-quality', keywords: 'quality video resolution 4k 1080p stream buffer', defaultValue: defaultPrefs.quality === 'auto' ? 'Auto' : defaultPrefs.quality, dependency: 'Only limits streams that offer multiple qualities.' },
  { label: 'When reopening a title', section: 'playback', rowId: 'set-when-reopening-a-title', keywords: 'resume behaviour behavior continue restart ask start over watched progress', defaultValue: defaultPrefs.resume === 'resume' ? 'Resume' : defaultPrefs.resume === 'ask' ? 'Ask' : 'Start over' },
  { label: 'Binge countdown timer', section: 'playback', rowId: 'set-binge-countdown-timer', keywords: 'binge countdown next episode autoplay duration seconds wait delay', defaultValue: `${DEFAULT_BINGE_SETTINGS.countdownSeconds} seconds`, dependency: 'Used when an eligible next episode is available and Smart Binge is enabled.' },
  { label: 'Skip intro marker', section: 'playback', rowId: 'set-skip-intro-marker', keywords: 'skip intro duration marker sequence opening chapters', defaultValue: DEFAULT_BINGE_SETTINGS.skipIntroSeconds === 0 ? 'Off' : `${DEFAULT_BINGE_SETTINGS.skipIntroSeconds} seconds`, description: 'Choose the quick-skip duration when an intro is detected.' },
  { label: 'HTTP Referrer override', section: 'playback', rowId: 'set-http-referrer-override', keywords: 'referer referrer origin request headers stream compatibility source advanced', description: 'Open the advanced stream header setting.', defaultValue: 'None', dependency: 'Applies to compatible playback requests. A Referrer set by the source takes precedence.' },
  { label: 'Preferred audio language', section: 'audio', rowId: 'set-preferred-language', keywords: 'audio sound language speech track decoding volume', defaultValue: defaultPrefs.audioLanguage, dependency: AUDIO_LANGUAGE_DEPENDENCY },
  { label: 'Interface sound level', section: 'audio', rowId: 'set-interface-sound-level', keywords: 'ui cues navigation chime channel tune favourites feedback volume', description: 'Set interface cue volume independently of the media player.', defaultValue: String(defaultPrefs.interfaceSoundLevel) + '%', dependency: INTERFACE_LEVEL_DEPENDENCY },
  ...interfaceSoundCategories.map(({ id, title }) => ({
    label: `${title} sound level`,
    section: 'audio',
    rowId: `set-interface-sound-${id}`,
    keywords: `${title} interface cue sound level volume individual feedback`,
    defaultValue: `${defaultPrefs.interfaceSoundCategories[id]}%`,
    dependency: INTERFACE_LEVEL_DEPENDENCY,
  })),
  { label: 'Subtitle size', section: 'subtitles', rowId: 'set-size', keywords: 'subtitle caption font size language', defaultValue: defaultPrefs.subtitleSize },
  { label: 'Subtitle colour', section: 'subtitles', rowId: 'set-font-color', keywords: 'subtitle caption font text color colour white yellow cyan green', description: 'Choose the colour of subtitle caption text.', defaultValue: 'White', dependency: 'Requires an available subtitle track and a writable subtitle appearance.' },
  { label: 'Preferred subtitle language', section: 'subtitles', rowId: 'set-subtitle-language', keywords: 'subtitle caption language tracks sdh', defaultValue: defaultPrefs.subtitleLanguage, dependency: SUBTITLE_LANGUAGE_DEPENDENCY },
  { label: 'Subtitle style', section: 'subtitles', rowId: 'set-subtitle-style', keywords: 'caption treatment shadow outline boxed subtitle', defaultValue: SUBTITLE_STYLE_CHOICES.find((choice) => choice.value === defaultPrefs.subtitleStyle)?.label },
  { label: 'Subtitle background opacity', section: 'subtitles', rowId: 'set-background-box-opacity', keywords: 'caption box boxed backdrop opacity transparency subtitle', defaultValue: SUBTITLE_OPACITY_CHOICES.find((choice) => choice.value === SUBTITLE_OPACITY_DEFAULT)?.label, dependency: SUBTITLE_OPACITY_DEPENDENCY },
  { label: 'DLNA discovery', section: 'casting', rowId: 'set-dlna-upnp-av', keywords: 'cast chromecast dlna upnp airplay tv receiver display', description: 'Review DLNA/UPnP receiver discovery capability.', dependency: 'Requires enabled casting, a compatible environment and a reachable receiver.' },
  { label: 'Broadcast Hub layout', section: 'epg', rowId: 'set-broadcast-hub-layout', keywords: 'player mini guide now next overlay panel size width position alignment details compact density banner timeout dismiss', description: 'Choose the maximum width of the expanded Broadcast Hub.', defaultValue: defaultPrefs.broadcastHubSize, dependency: 'The overlay adapts to smaller screens.' },
  { label: 'Show full-day navigator', section: 'epg', rowId: 'set-show-full-day-navigator', keywords: 'epg guide overview map navigator draggable viewing window', description: 'Show the day overview and viewing-window control above the Guide.', defaultValue: defaultPrefs.guideShowOverview ? 'On' : 'Off' },
  { label: 'Show channel metadata', section: 'epg', rowId: 'set-show-channel-metadata', keywords: 'channel quality country catch-up stream options guide list', description: 'Show available source metadata in the Guide channel list.', defaultValue: defaultPrefs.guideShowMetadata ? 'On' : 'Off', dependency: 'The source must provide the relevant channel metadata.' },
  { label: 'Show programme artwork', section: 'epg', rowId: 'set-show-programme-artwork', keywords: 'epg guide programme art poster image details sheet', description: 'Display artwork in the Live TV details sheet.', defaultValue: defaultPrefs.guideArt ? 'On' : 'Off', dependency: 'Programme artwork appears only when it is available.' },
  { label: 'Show extra programme information', section: 'epg', rowId: 'set-show-extra-programme-information', keywords: 'broadcast hub programme artwork summaries channel badges extras', description: 'Show artwork, summaries and channel badges in the Broadcast Hub.', defaultValue: defaultPrefs.broadcastHubShowExtras ? 'On' : 'Off' },
  { label: 'Prime time jump', section: 'epg', rowId: 'set-prime-time-jump', keywords: 'guide prime hour time jump shortcut evening', description: 'Choose the hour used by the Guide’s Prime Time shortcuts.', defaultValue: String(defaultPrefs.guidePrimeTimeHour).padStart(2, '0') + ':00' },
  { label: 'TV Guide time format', section: 'epg', rowId: 'set-time-format', keywords: 'epg tv guide xmltv 24h 12h clock time format', defaultValue: defaultPrefs.timeFormat === '24h' ? '24-hour' : '12-hour' },
  { label: 'Hours visible', section: 'epg', rowId: 'set-hours-visible', keywords: 'epg guide zoom timeline hours duration horizontal width', defaultValue: `${defaultPrefs.guideZoom} hours`, description: 'Choose how much of the timeline fits across the Guide.' },
  { label: 'Channel column width', section: 'epg', rowId: 'set-channel-column-width', keywords: 'guide epg channel list identity column width narrow standard wide size', defaultValue: defaultPrefs.guideColumnWidth, dependency: 'Narrow screens adapt the width to available space.' },
  { label: 'Open the guide at', section: 'epg', rowId: 'set-open-the-guide-at', keywords: 'guide epg scroll start now day opening position', defaultValue: defaultPrefs.guideStart === 'now' ? 'Now' : 'Start of day' },
  { label: 'Category & Bouquet Manager', section: 'epg', rowId: 'set-category-bouquet-manager', keywords: 'guide channel category bouquet reorder hide curate custom channels', description: 'Find the link to manage categories and bouquets in Live TV.' },
  { label: 'Programme guides', section: 'epg', rowId: 'set-programme-guides', keywords: 'guide epg XMLTV programme schedule source matching', description: 'Find the link to manage XMLTV guides and channel matching in Sources.' },
  { label: 'Time zone', section: 'epg', rowId: 'set-time-zone', keywords: 'guide timezone clock daylight saving system region', dependency: 'The Guide follows this device’s time zone and clock changes.' },
  { label: 'Broadcast Hub position', section: 'epg', rowId: 'set-broadcast-hub-position', keywords: 'broadcast hub player overlay align left right centre center position', defaultValue: defaultPrefs.broadcastHubPosition === 'center' ? 'Centre' : defaultPrefs.broadcastHubPosition, dependency: 'Narrow screens keep the overlay centred.' },
  { label: 'Broadcast Hub spacing', section: 'epg', rowId: 'set-broadcast-hub-spacing', keywords: 'broadcast hub player overlay density spacing compact roomy listings', defaultValue: defaultPrefs.broadcastHubDensity === 'comfortable' ? 'Roomy' : defaultPrefs.broadcastHubDensity },
  { label: 'Channel banner timeout', section: 'epg', rowId: 'set-channel-banner-timeout', keywords: 'channel banner compact overlay dismiss delay timeout seconds pinned', defaultValue: defaultPrefs.broadcastHubDismissMs === 0 ? 'Never' : `${defaultPrefs.broadcastHubDismissMs / 1000} sec`, dependency: 'Only applies to the compact channel banner, not the expanded Hub or a pinned banner.' },
  { label: 'Recording storage and retention', section: 'dvr', rowId: 'set-storage-directory', keywords: 'dvr record schedule recording storage retention disk directory', description: 'Review the local directory used for recorded HLS media.', nativeOnly: true, dependency: 'The installed desktop app reports the configured recording directory.' },
  { label: 'Default start padding', section: 'dvr', rowId: 'set-default-start-padding', keywords: 'dvr recording early beginning pre-roll minutes', description: 'Start a scheduled recording before the programme starts.', defaultValue: '2 minutes', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Default end padding', section: 'dvr', rowId: 'set-default-end-padding', keywords: 'dvr recording after late overtime overrun minutes', description: 'Keep recording after the programme is scheduled to end.', defaultValue: '5 minutes', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Maximum storage allocation', section: 'dvr', rowId: 'set-maximum-storage-allocation', keywords: 'dvr disk quota recording cap maximum space', description: 'DVR disk quota before cleanup runs.', defaultValue: '100 GB', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Minimum free disk space threshold', section: 'dvr', rowId: 'set-minimum-free-disk-space-threshold', keywords: 'dvr low disk reserve minimum storage cleanup', description: 'Free-space threshold for DVR warnings and cleanup.', defaultValue: '5 GB', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Recording retention', section: 'dvr', rowId: 'set-recording-retention', keywords: 'dvr retention recording expiry days cleanup keep forever storage', defaultValue: '30 days', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Auto-cleanup unprotected recordings', section: 'dvr', rowId: 'set-auto-cleanup-unprotected-recordings', keywords: 'dvr auto delete oldest unprotected storage cleanup', description: 'Automatically remove older unprotected recordings at storage limits.', defaultValue: 'On', dependency: 'DVR configuration requires the Kinora desktop app.' },
  { label: 'Timeshift buffer window', section: 'dvr', rowId: 'set-timeshift-buffer-window', keywords: 'dvr live tv time shift rewind catch-up hls back buffer', description: 'Set the rewind limit for compatible live sources.', defaultValue: '60 minutes', dependency: 'DVR configuration requires the Kinora desktop app and a compatible live source.' },
  { label: 'Automatic refresh schedule', section: 'sources', rowId: 'set-refresh-sources', keywords: 'source playlist m3u xtream stalker jellyfin emby plex opds refresh schedule automatic', description: 'Choose the background update interval for remote playlists and XMLTV guides.', defaultValue: defaultPrefs.refreshSchedule === '12h' ? 'Every 12 hours' : defaultPrefs.refreshSchedule, dependency: 'Requires configured sources that can be refreshed.' },
  { label: 'Source discovery', section: 'sources', rowId: 'set-source-discovery', keywords: 'sources directory discovery browse public catalogues discover playlist indexes', description: 'Open the Sources directory when enabled. Importing a source index requires the desktop app.' },
  { label: 'Film layout', section: 'library', rowId: 'set-film-layout', keywords: 'film layout poster wide thumbnails', description: 'Choose the card layout in Films.', defaultValue: defaultPrefs.movieLayout },
  { label: 'Keep viewing history', section: 'library', rowId: 'set-keep-viewing-history', keywords: 'watch viewing history recently watched recording consent', defaultValue: defaultPrefs.keepHistory ? 'On' : 'Off', description: 'Controls whether new viewing activity is recorded; turning this off keeps existing history.' },
  { label: 'Personal artwork library', section: 'storage', rowId: 'set-personal-artwork-library', keywords: 'custom artwork poster backdrop logo thumbnail still upload replace manage', description: 'Find the link to artwork you assigned to your library. Looking up this setting does not upload or change an image.' },
  { label: 'Local media folders', section: 'storage', rowId: 'set-local-folders', keywords: 'local media folder disk volume storage index scan', description: 'Find the configured folders used for local movie and series indexing.', dependency: 'Scanning and folder management require compatible desktop filesystem access.' },
  { label: 'Metadata provider', section: 'metadata', rowId: 'set-enable-tmdb-metadata', keywords: 'tmdb tvmaze metadata artwork posters cache enrichment movie database subtitles credentials api key providers', description: 'Open the Sources manager for metadata, subtitle providers and artwork enrichment.', defaultValue: 'External metadata providers off', dependency: 'Provider availability and credentials differ; metadata does not provide playable media.' },
  { label: 'Genre taxonomy', section: 'genres', rowId: 'set-genre-taxonomy', keywords: 'genre taxonomy category mapping discovery art provenance', description: 'Inspect canonical genres, artwork and source-category mappings.', dependency: 'Custom mappings and artwork require the relevant source or artwork configuration.' },
  { label: 'Notifications', section: 'notifications', rowId: 'set-notifications', keywords: 'upcoming programme alerts notification reminder recording episode toast', defaultValue: defaultPrefs.reminderAlerts ? 'On' : 'Off', description: 'Show on-screen alerts before scheduled programmes begin.' },
  { label: 'Background task detail', section: 'notifications', rowId: 'set-task-feedback-detail', keywords: 'feedback operation progress status essential detailed technical notification', description: 'Choose how much detail to show in Background Tasks.', defaultValue: defaultPrefs.taskFeedbackDetail },
  { label: 'Input mode and shortcuts', section: 'shortcuts', rowId: 'set-input-profile', keywords: 'remote gamepad controller xbox playstation switch firestick keyboard shortcut keybind voice microphone', description: 'Choose the button labels shown in the on-screen hint bar.' },
  { label: 'Add household profile', section: 'profiles', rowId: 'set-add-household-profile', keywords: 'household family members new create independent user children kids profile avatar watchlist ratings', description: 'Create an independent household profile with a separate watchlist and ratings. Search does not create it.' },
  { label: 'Enable Gamepad & Controller Input', section: 'shortcuts', rowId: 'input-gamepad-toggle', keywords: 'enable gamepad controller input xbox playstation switch bluetooth usb navigation', defaultValue: 'On', description: 'Allow a connected controller to navigate Kinora and control playback.' },
  { label: 'Swap Confirm & Back Buttons', section: 'shortcuts', rowId: 'input-swap-toggle', keywords: 'swap confirm back buttons east south nintendo a b playstation cross circle controller', defaultValue: 'Off', dependency: 'Applies to gamepad buttons when controller input is enabled.' },
  { label: 'Backspace Acts as Remote Back', section: 'shortcuts', rowId: 'input-backspace-toggle', keywords: 'backspace remote back firestick airmouse mce keyboard', defaultValue: 'On', dependency: 'Ignored while typing into a text box.' },
  { label: 'Show On-Screen Button Hints for Controllers', section: 'shortcuts', rowId: 'input-hints-toggle', keywords: 'on-screen button hints controller prompts xbox playstation switch remotes', defaultValue: 'On', dependency: 'Shows matching prompts when a controller is active.' },
  { label: 'Analog Stick Deadzone', section: 'shortcuts', rowId: 'input-deadzone-select', keywords: 'analog stick deadzone drift thumbstick controller sensitivity', defaultValue: 'Standard (40%)', dependency: 'Applies to controller stick directions.' },
  { label: 'Held Direction Repeat Speed', section: 'shortcuts', rowId: 'input-repeat-select', keywords: 'held direction repeat speed d-pad stick menu guide scroll controller', defaultValue: 'Normal', dependency: 'Applies while holding a direction on the D-pad or stick.' },
  { label: 'Privacy and security information', section: 'privacy', rowId: 'set-privacy', keywords: 'privacy security telemetry permissions policy pin encryption', description: 'Read about network protection, credential storage, and telemetry.' },
  { label: 'Connected Devices Hub', section: 'data', rowId: 'set-connected-devices-hub', keywords: 'remote companion pairing phone tablet device server local network', description: 'Review and manage explicitly authorized connected devices.' },
  { label: 'AI & Voice Services', section: 'data', rowId: 'set-ai-voice-services', keywords: 'voice microphone push-to-talk typed commands assistant provider', description: 'Review optional push-to-talk and typed commands.' },
  { label: 'Export a backup', section: 'data', rowId: 'set-export-a-backup', keywords: 'backup export data json portable', description: 'Export a JSON copy of settings and library data.' },
  { label: 'Restore from backup', section: 'data', rowId: 'set-restore-from-backup', keywords: 'backup import restore data json portable', description: 'Import settings and library data from a valid JSON backup.' },
  { label: 'Encrypted Vault Backup', section: 'data', rowId: 'set-encrypted-vault-backup', keywords: 'backup export encrypted vault password kinorabackup', description: 'Create a password-protected copy of your existing configuration.' },
  { label: 'Restore Encrypted Vault', section: 'data', rowId: 'set-restore-encrypted-vault', keywords: 'backup restore import encrypted vault password kinorabackup', description: 'Inspect a password-protected backup before restoring selected data.' },
  { label: 'Diagnostic report', section: 'data', rowId: 'set-diagnostic-report', keywords: 'diagnostics export support troubleshoot logs version source counts', description: 'Review technical information before downloading a local diagnostic report.' },
  { label: 'Feature flags', section: 'labs', rowId: 'set-feature-flags', keywords: 'labs feature flag beta experimental mosaic rollout', description: 'Review available experimental features and their individual defaults.', dependency: 'A flag does not bypass the feature’s actual runtime requirements.' },
  { label: 'Updates', section: 'about', rowId: 'set-updates', keywords: 'about version update channel updater staging release notes licence license docs help tour', description: 'Review the installed version and update status.', dependency: 'Installing an update requires the installed app and user confirmation.' },
  { label: 'Export Settings (.json)', section: 'data', rowId: 'set-export-settings-json', keywords: 'export portable configuration preferences theme calibrations channel numbers json', description: 'Find the portable settings export without downloading a file.' },
  { label: 'Import Settings', section: 'data', rowId: 'set-import-settings', keywords: 'import portable configuration preferences theme calibrations channel numbers json', description: 'Find the portable settings importer without opening the file picker.' },
  { label: 'Reset all settings', section: 'data', rowId: 'set-reset-all-settings', keywords: 'reset profile preferences to defaults appearance playback subtitles guide', description: 'Find the current profile’s preference reset. This does not clear the library or sources.' },
  ...extraSettingLinks,
  // Derive Labs links from the same definitions as the visible switches.
  ...FEATURE_FLAGS.map((flag) => ({
    label: `${flag.name} (Labs)`,
    section: 'labs',
    rowId: `flag-${flag.key}`,
    keywords: `${flag.name} ${flag.category} ${flag.stability} labs feature flag toggle`,
    description: flag.description,
    defaultValue: flag.defaultValue ? 'On' : 'Off',
    dependency: 'Changing a feature flag does not bypass any requirement for the underlying feature.',
  })),
]

function settingQueryWords(value: string): string[] {
  return value.toLowerCase().trim().split(/\s+/).filter(Boolean)
}

function settingTextMatches(text: string, words: readonly string[]): boolean {
  const searchable = text.toLowerCase()
  return words.every((word) => searchable.includes(word))
}

function settingMatchesQuery(item: SettingDirectLink, words: readonly string[]): boolean {
  const section = sections.find((candidate) => candidate.id === item.section)
  return settingTextMatches(`${item.label} ${settingDescription(item) ?? ''} ${item.keywords} ${section?.label ?? ''}`, words)
}

function revealSelectedSettingResult(popup: HTMLDivElement) {
  const selected = popup.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!selected || selected === selected.parentElement?.firstElementChild) {
    popup.scrollTop = 0
    return
  }
  const result = selected.getBoundingClientRect()
  const viewport = popup.getBoundingClientRect()
  const top = viewport.top + popup.clientTop
  const bottom = top + popup.clientHeight
  if (result.top < top) popup.scrollTop += result.top - top
  else if (result.bottom > bottom) popup.scrollTop += result.bottom - bottom
}

function SettingsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const navigate = useNavigate()
  const listId = useId()
  // Selection belongs to this search instance and its committed query.
  // Retire it during the query render, not from a later passive effect that
  // can erase a keyboard selection made against the already-visible list.
  const [selection, setSelection] = useState({ query: value, index: -1 })
  if (selection.query !== value) setSelection({ query: value, index: -1 })
  const activeIndex = selection.query === value ? selection.index : -1
  const selectIndex = (next: number | ((index: number) => number)) => {
    setSelection(previous => ({
      query: value,
      index: typeof next === 'function' ? next(previous.query === value ? previous.index : -1) : next,
    }))
  }
  const [popupOpen, setPopupOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const words = settingQueryWords(value)
  const matches = words.length ? SETTING_DIRECT_LINKS.filter((item) => settingMatchesQuery(item, words)).sort((a, b) => {
    // An exact label must win over an incidental match in another setting’s dependency.
    const query = words.join(' ')
    return Number(b.label.toLowerCase() === query) - Number(a.label.toLowerCase() === query)
  }) : []

  const showPopup = popupOpen && words.length > 0
  useLayoutEffect(() => {
    const popup = scrollRef.current
    const search = searchRef.current
    if (!showPopup || !popup || !search) return
    const visual = window.visualViewport
    const reposition = (event?: Event) => {
      if (event?.target instanceof Node && popup.contains(event.target)) return
      const input = search.getBoundingClientRect()
      const viewportTop = visual?.offsetTop ?? 0
      const viewportHeight = visual?.height ?? window.innerHeight
      const spaceBelow = viewportTop + viewportHeight - input.bottom - 16
      const headerBottom = search.closest('main')?.querySelector('.page-header')?.getBoundingClientRect().bottom ?? viewportTop
      const topInset = Math.max(viewportTop, headerBottom)
      const spaceAbove = input.top - topInset - 16
      const contentHeight = popup.firstElementChild?.scrollHeight ?? popup.scrollHeight
      const desiredHeight = Math.min(320, viewportHeight * 0.45, contentHeight + 12)
      const showAbove = spaceBelow < desiredHeight && spaceAbove > spaceBelow
      popup.toggleAttribute('data-results-above', showAbove)
      popup.style.setProperty('--settings-results-max', `${Math.max(0, Math.floor(showAbove ? spaceAbove : spaceBelow))}px`)
      revealSelectedSettingResult(popup)
    }
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, { capture: true, passive: true })
    visual?.addEventListener('resize', reposition)
    visual?.addEventListener('scroll', reposition)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
      visual?.removeEventListener('resize', reposition)
      visual?.removeEventListener('scroll', reposition)
    }
  }, [showPopup, value])
  useLayoutEffect(() => {
    const popup = scrollRef.current
    if (popup) revealSelectedSettingResult(popup)
  }, [activeIndex, showPopup, value])

  const openMatch = (index: number) => {
    const match = matches[index]
    if (!match) return
    setPopupOpen(false)
    onChange('')
    navigate(`/settings/${match.section}?highlight=${encodeURIComponent(match.rowId)}`)
  }

  return (
    <div className="settings-search">
      <input
        ref={searchRef}
        type="search"
        className="input"
        value={value}
        onFocus={() => setPopupOpen(true)}
        onBlur={() => setPopupOpen(false)}
        onChange={(event) => { onChange(event.target.value); setPopupOpen(true) }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && matches.length) {
            event.preventDefault()
            selectIndex((index) => index < matches.length - 1 ? index + 1 : 0)
          } else if (event.key === 'ArrowUp' && matches.length) {
            event.preventDefault()
            selectIndex((index) => index > 0 ? index - 1 : matches.length - 1)
          } else if (event.key === 'Enter' && matches.length) {
            event.preventDefault()
            openMatch(activeIndex >= 0 ? activeIndex : 0)
          } else if (event.key === 'Escape' && value) {
            event.preventDefault()
            onChange('')
            setPopupOpen(false)
          }
        }}
        placeholder="Find a setting..."
        data-preserve-route-focus
        aria-label="Find a setting"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showPopup}
        aria-controls={showPopup ? listId : undefined}
        aria-activedescendant={showPopup && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined}
      />
      {showPopup && (
        <div id={listId} ref={scrollRef} className="settings-search-results">
          {matches.length ? (
            <div id={`${listId}-listbox`} role="listbox" aria-label="Matching settings">
              {matches.map((match, index) => {
                const section = sections.find((candidate) => candidate.id === match.section)
                return (
                  <button
                    key={match.rowId}
                    id={`${listId}-${index}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === activeIndex}
                    className="settings-search-result"
                    aria-label={match.label}
                    aria-description={settingDescription(match)}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => selectIndex(index)}
                    onClick={() => openMatch(index)}
                  >
                    <span className="settings-search-result-body">
                      <span>{match.label}</span>
                      {settingDescription(match) && <small className="settings-search-result-summary">{settingDescription(match)}</small>}
                    </span>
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
  const location = useLocation()
  const navigationType = useNavigationType()
  const contentRef = useRef<HTMLDivElement>(null)
  const focusContent = navigationType === 'PUSH' && location.state?.focusSettingsContent === true
  const highlight = params.get('highlight')
  const requested = params.get('requested')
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

  useLayoutEffect(() => {
    if (focusContent && !highlight) contentRef.current?.focus()
  }, [focusContent, highlight, location.key])

  const [settingsSearch, setSettingsSearch] = useState('')
  const activeSectionMeta = sections.find((s) => s.id === activeSectionId)
  const requestedSetting = requested && SETTING_DIRECT_LINKS.find((item) => item.section === activeSectionId && item.rowId === requested && item.fallbackRowId === highlight)
  const activeGroupLabel = sectionGroups.find((group) => (group.ids as readonly string[]).includes(activeSectionId))?.label ?? 'Settings'
  const [unavailableShortcut, setUnavailableShortcut] = useState<string | null>(null)
  const [availableRequestedKey, setAvailableRequestedKey] = useState<string | null>(null)
  useLayoutEffect(() => {
    const owner = contentRef.current
    if (!requestedSetting || !owner) return
    const inspect = () => {
      const target = document.getElementById(requestedSetting.rowId)
      setAvailableRequestedKey(target && owner.contains(target) ? location.key : null)
    }
    inspect()
    const observer = new MutationObserver(inspect)
    observer.observe(owner, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [requestedSetting, location.key])
  useLayoutEffect(() => {
    if (!highlight || !activeSectionMeta) return
    const settingsContent = contentRef.current
    if (!settingsContent) return
    let frame = 0
    let observer: MutationObserver | null = null
    let deferredInteraction = false
    let listening = false
    const pendingOwner = () => [...settingsContent.querySelectorAll<HTMLElement>('[data-settings-awaiting]')]
      .find(node => node.dataset.settingsAwaiting?.split(' ').includes(highlight))
    // Pointer/keyboard/wheel/touch capture records actual interaction before
    // scroll/focus changes. A browser-generated focusin is trusted even when
    // focus() came from route restoration, not an input. Do not treat that
    // notification alone as deliberate cancellation of the pending request.
    // A trusted activation click can also come from accessibility input
    // without a preceding pointer or key event. HTMLElement.click() is not trusted.
    const intentEvents = ['pointerdown','keydown','wheel','touchstart','click'] as const
    const trackInteraction = (event: Event) => {
      if (event.isTrusted) deferredInteraction = true
    }
    const beginWait = () => {
      if (listening) return
      listening = true
      for (const type of intentEvents) document.addEventListener(type, trackInteraction, {capture:true,passive:true})
      const status = pendingOwner()
      // The initiating search's capture phase already finished before the
      // route layout commit. Give its exact pending status focus now so the
      // shell's automatic route restore cannot displace a real user intent.
      if (status) {
        status.focus({preventScroll:true})
        status.scrollIntoView({block:'center',behavior:'instant'})
      }
    }
    const retireWait = () => {
      observer?.disconnect()
      observer = null
      if (listening) for (const type of intentEvents) document.removeEventListener(type, trackInteraction, true)
      listening = false
    }
    const resolve = () => {
      let target = document.getElementById(highlight)
      const indexed = SETTING_DIRECT_LINKS.find((item) => item.section === activeSectionId && item.rowId === highlight)
      if ((!target || !settingsContent.contains(target)) && indexed?.fallbackRowId && pendingOwner()) {
        // A native owner explicitly reports that its real capability read
        // has not settled. Do not replace the requested URL with a guess.
        if (!observer) {
          observer = new MutationObserver(() => {
            const actual = document.getElementById(highlight)
            if (pendingOwner() && (!actual || !settingsContent.contains(actual))) return
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(resolve)
          })
          observer.observe(settingsContent, { childList: true, subtree: true })
          beginWait()
        }
        return
      }
      retireWait()
      if ((!target || !settingsContent.contains(target)) && indexed?.fallbackRowId && !deferredInteraction) {
        navigate(`/settings/${activeSectionId}?highlight=${encodeURIComponent(indexed.fallbackRowId)}&requested=${encodeURIComponent(highlight)}`, { replace: true })
        return
      }
      if (target && settingsContent.contains(target) && (deferredInteraction ||
          target.closest<HTMLElement>('[data-deferred-reveal-cancelled]')?.dataset.deferredRevealCancelled === highlight)) {
        // An intentional interruption is not a missing capability. Keep
        // the user's current position; the exact setting still exists.
        setUnavailableShortcut(null)
        return
      }
      if (!target || !settingsContent.contains(target) || target.closest('[inert]')) {
        setUnavailableShortcut(location.key)
        if (focusContent && !deferredInteraction) settingsContent.focus()
        return
      }
      setUnavailableShortcut(null)
      // Navigation, click or keyboard interaction while waiting must not
      // cause a late focus/scroll jump into an asynchronously mounted form.
      if (deferredInteraction) return
      if (target.matches(':disabled')) target = target.closest<HTMLElement>('.set-row,.settings-toggle-row,[data-disabled-setting-owner]') ?? target
      // Reveal only the native disclosures that contain the actual setting.
      // Some items sit inside both a workspace and a detailed control group.
      const closed: HTMLDetailsElement[] = []
      for (let node = target.parentElement; node && node !== settingsContent; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement && !node.open) closed.push(node)
      }
      for (const disclosure of closed.reverse()) disclosure.open = true
      if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1
      target.focus({ preventScroll: true })
      target.scrollIntoView({ behavior: 'instant', block: 'center' })
    }
    const initial = document.getElementById(highlight)
    if ((!initial || !settingsContent.contains(initial)) && pendingOwner()) beginWait()
    frame = requestAnimationFrame(resolve)
    return () => {
      cancelAnimationFrame(frame)
      retireWait()
    }
  }, [highlight, activeSectionMeta, activeSectionId, focusContent, location.key, navigate])

  const searchWords = settingQueryWords(settingsSearch)
  const filteredSections = searchWords.length
    ? sections.filter((section) => section.id === activeSectionId
      || settingTextMatches(`${section.label} ${section.blurb}`, searchWords)
      || SETTING_DIRECT_LINKS.some((item) => item.section === section.id && settingMatchesQuery(item, searchWords)))
    : sections

  return (
    <>
      <PageHeader title="Settings" />
      <div className="page settings-page">
        <div className="settings-columns-grid">
          <div className="settings-mobile-nav">
            <SettingsSearch value={settingsSearch} onChange={setSettingsSearch} />
            <label className="settings-mobile-group-label">
              <span>{activeGroupLabel}</span>
            <select
              className="input settings-mobile-section-select"
              value={activeSectionId}
              onChange={(e) => navigate(`/settings/${e.target.value}`)}
              aria-label="Settings category"
            >
              {!activeSectionMeta && <option value={activeSectionId} disabled>Section not found</option>}
              {sectionGroups.map((group) => {
                const options = group.ids.map((id) => sections.find((section) => section.id === id)!).filter((section) => section.id === activeSectionId || filteredSections.some((item) => item.id === section.id))
                return options.length ? <optgroup key={group.label} label={group.label}>{options.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}</optgroup> : null
              })}
            </select>
            </label>
          </div>
          {/* COLUMN 1: Category Sub-Navigation */}
          <nav className="settings-nav-col" aria-label="Settings sub navigation">
            <SettingsSearch value={settingsSearch} onChange={setSettingsSearch} />
            <div className="settings-nav-categories">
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
                        onClick={(event) => navigate(`/settings/${section.id}`, { state: event.detail === 0 ? { focusSettingsContent: true } : undefined })}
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
            </div>
          </nav>

          {/* COLUMN 2: Center Stage Configuration */}
          <div ref={contentRef} className="settings-center-col" role="region" aria-label={activeSectionMeta?.label ?? 'Settings options'} tabIndex={-1} data-preserve-route-focus>
            <div className="settings-header-banner">
              <div className="settings-header-icon-box">
                <Icon name={activeSectionMeta?.icon ?? 'cog'} size={24} />
              </div>
              <div>
                <span className="settings-section-eyebrow">{activeGroupLabel}</span>
                <h2 className="settings-header-title">{activeSectionMeta?.label ?? 'Settings section not found'}</h2>
                <p className="settings-header-desc">{activeSectionMeta?.blurb ?? 'Choose a Settings category or search for an option.'}</p>
              </div>
            </div>
            {requestedSetting && <p className="faint" role="status" data-settings-requested={requestedSetting.rowId}>
              {availableRequestedKey === location.key
                ? <>{requestedSetting.label} is now available. <button type="button" className="btn btn-secondary btn-small" onClick={() => navigate(`/settings/${activeSectionId}?highlight=${encodeURIComponent(requestedSetting.rowId)}`)}>Open setting</button></>
                : <>{requestedSetting.label} is not currently available. {requestedSetting.dependency} The prerequisite is shown here; no setting was changed.</>}
            </p>}
            {activeSectionMeta && highlight && unavailableShortcut === location.key && (
              <p className="faint" role="status">This setting shortcut is no longer available here.</p>
            )}
            {activeSectionMeta
              ? <Section id={activeSectionId} />
              : <Link to="/settings/appearance" className="btn btn-secondary">Open Appearance</Link>}
          </div>
        </div>
      </div>
    </>
  )
}

function SettingsAsidePanel({ preview }: { preview: Pick<AppearanceLookSettings, 'theme' | 'accent'> }) {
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
            id="appearance-live-preview" aria-label="Popout live preview"
            onClick={() => setPreviewPopoutOpen(true)}
          >
            <Icon name="externalLink" size={15} />
          </button>
        </div>
        <div className="settings-mini-preview-box" data-theme={preview.theme}>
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
        <div className="settings-preview-popout-content">
          <p className="faint" style={{ margin: 0 }}>
            Live preview of Kinora using theme: <strong>{preview.theme}</strong> and accent: <strong>{preview.accent}</strong>.
          </p>
          <div className="settings-mini-preview-box settings-preview-popout-mini" data-theme={preview.theme}>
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
        id="appearance-toggle-text-size" title="Toggle text size"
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
      <div id="appearance-interface-density" className="settings-aside-card">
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

const LAYOUT_OPTIONS = [
  { value: 'standard', icon: 'layoutSidebar', title: 'Standard', description: 'Sidebar + Content' },
  { value: 'compact', icon: 'layoutCompact', title: 'Compact', description: 'More content' },
  { value: 'wide', icon: 'layoutWide', title: 'Wide', description: 'Expanded content' },
  { value: 'tv', icon: 'desktop', title: 'TV Mode', description: '10ft / Remote style' },
] as const satisfies readonly { value: Prefs['layoutMode']; icon: IconName; title: string; description: string }[]

function SettingsLayoutChoices({ layout, view, apply }: {
  layout: Prefs['layoutMode']
  view: Prefs['viewMode']
  apply: (prefs: Partial<Prefs>) => boolean
}) {
  const group = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const selected = LAYOUT_OPTIONS.find((option) => option.value === layout)?.value ?? 'standard'
  const choose = useCallback((value: typeof selected) => {
    const viewMode = value === 'tv' ? 'tv' : 'desktop'
    if (selected === value && view === viewMode) return true
    if (apply({ layoutMode: value, viewMode })) return true
    toast('Could not save this layout. Check storage and try again.')
    return false
  }, [apply, selected, toast, view])

  const move = useCallback((direction: 'previous' | 'next' | 'first' | 'last', source?: 'remote' | 'gamepad') => {
    const controls = [...(group.current?.querySelectorAll<HTMLButtonElement>('button[role="radio"]') ?? [])]
    const index = controls.findIndex((button) => button === document.activeElement)
    if (index < 0) return false
    const next = direction === 'first' ? 0 : direction === 'last' ? controls.length - 1
      : (index + controls.length + (direction === 'next' ? 1 : -1)) % controls.length
    const option = LAYOUT_OPTIONS[next]
    const button = controls[next]
    if (!option || !button) return false
    if (choose(option.value)) {
      if (source) focusAndReveal(button, true, source)
      else button.focus()
    }
    return true
  }, [choose])

  useEffect(() => {
    const onInput = (event: Event) => {
      if (event.defaultPrevented || getTopOverlay()) return
      const detail = (event as CustomEvent<{ action: InputAction; source: InputSourceKind }>).detail
      if ((detail?.source === 'remote' || detail?.source === 'gamepad') && (detail.action === 'left' || detail.action === 'right')
        && move(detail.action === 'left' ? 'previous' : 'next', detail.source)) {
        event.preventDefault()
      }
    }
    window.addEventListener('kinora:input-action', onInput)
    return () => window.removeEventListener('kinora:input-action', onInput)
  }, [move])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const direction = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last'
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? 'previous'
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 'next' : null
    if (direction && move(direction)) event.preventDefault()
  }

  return (
    <div ref={group} className="settings-layout-cards-grid" role="radiogroup" aria-label="Layout mode" onKeyDown={onKeyDown}>
      {LAYOUT_OPTIONS.map(({ value, icon, title, description }) => {
        const active = value === selected
        return (
          <button
            key={value}
            type="button"
            className={`settings-layout-option-card ${active ? 'is-active' : ''}`}
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => { choose(value) }}
          >
            {active && <span className="settings-layout-badge"><Icon name="check" size={10} /></span>}
            <Icon name={icon} size={22} />
            <span className="settings-layout-title">{title}</span>
            <span className="settings-layout-sub">{description}</span>
          </button>
        )
      })}
    </div>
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
  const [draftState, setDraftState] = useState(() => ({ profileId, settings: appearanceLookSettings(savedPrefs) }))
  const draft = draftState.profileId === profileId ? draftState.settings : appearanceLookSettings(savedPrefs)
  const setDraft = useCallback((update: AppearanceLookSettings | ((current: AppearanceLookSettings) => AppearanceLookSettings)) => {
    setDraftState((previous) => {
      const current = previous.profileId === profileId ? previous.settings : appearanceLookSettings(savedPrefs)
      return { profileId, settings: typeof update === 'function' ? update(current) : update }
    })
  }, [profileId, savedPrefs])
  const [looksState, setLooksState] = useState(() => ({ profileId, ...loadAppearanceLooks(localStorage, profileId) }))
  const latestLooks = useRef(looksState)
  const lookReadEpoch = useRef(0)
  const [newLookName, setNewLookName] = useState('')
  const [editSettings, setEditSettings] = useState<{ profileId: string; lookId: string; previousDraft: AppearanceLookSettings } | null>(null)
  const [editingLook, setEditingLook] = useState<{ id: string; name: string } | null>(null)
  const [studioBackdrop, setStudioBackdrop] = useState<'cinema' | 'warm' | 'detail'>('cinema')
  const lookNameInput = useRef<HTMLInputElement>(null)
  const renameLookInput = useRef<HTMLInputElement>(null)
  const lookRenameButtons = useRef(new Map<string, HTMLButtonElement>())
  const lookPreviewButtons = useRef(new Map<string, HTMLButtonElement>())
  const editLookStatus = useRef<HTMLElement>(null)
  const appearanceDraftBar = useRef<HTMLDivElement>(null)
  const lookEditButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingLookFocus = useRef<{ profileId: string; kind: 'input' | 'rename' | 'preview' | 'edit-start' | 'edit-return'; lookId: string } | null>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const looks = looksState.profileId === profileId ? looksState.looks : loadAppearanceLooks(localStorage, profileId).looks
  const editingSettings = editSettings?.profileId === profileId ? editSettings : null
  const editedLook = editingSettings ? looks.find((item) => item.id === editingSettings.lookId) : undefined
  useLayoutEffect(() => {
    const request = pendingLookFocus.current
    pendingLookFocus.current = null
    if (!request || request.profileId !== profileId) return
    const target = request.kind === 'input' ? renameLookInput.current
      : request.kind === 'rename' ? lookRenameButtons.current.get(request.lookId)
        : request.kind === 'edit-start' ? editLookStatus.current
          : request.kind === 'edit-return' ? lookEditButtons.current.get(request.lookId)
            : lookPreviewButtons.current.get(request.lookId)
    const fallback = target ?? lookNameInput.current
    fallback?.focus()
    if (request.kind === 'input') renameLookInput.current?.select()
  }, [editingLook?.id, editingSettings?.lookId, looks, profileId])
  const looksError = looksState.profileId === profileId ? looksState.error : undefined
  const prefs: Prefs = { ...savedPrefs, ...draft }
  const applyDraftValue: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void = (key, value) => {
    if ((['theme', 'themeMode', 'accent', 'customAccent', 'appearance', 'material', 'geometry', 'typography', 'motion'] as const).includes(key as keyof AppearanceLookSettings)) {
      setDraft((previous) => ({ ...previous, [key]: value }) as AppearanceLookSettings)
    } else if (!editingSettings && !applyPrefs({ [key]: value } as Partial<Prefs>)) {
      toast('Could not save this preference. Check storage and try again.')
    }
  }
  const setPref = applyDraftValue
  const draftKey = JSON.stringify(draft)
  const savedAppearanceKey = JSON.stringify(appearanceLookSettings(savedPrefs))
  const restoreSavedPreview = useRef<(() => void) | null>(null)
  const dirty = draftKey !== (editedLook ? JSON.stringify(editedLook.settings) : savedAppearanceKey)
  useLayoutEffect(() => {
    const bar = appearanceDraftBar.current
    const owner = bar?.closest<HTMLElement>('.settings-center-col')
    if (!dirty || !bar || !owner) return
    const scroller = document.scrollingElement as HTMLElement | null
    if (!scroller) return
    const property = '--appearance-draft-scroll-padding'
    const previous = scroller.style.getPropertyValue(property)
    const previousPriority = scroller.style.getPropertyPriority(property)
    let published = ''
    const revealFocused = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement) || !owner.contains(target) || bar.contains(target) || target.closest('dialog')) return
      const sticky = bar.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      const inset = parseFloat(getComputedStyle(bar).top)
      // Native focus must not leave the receiver behind a stuck draft bar.
      // Do not move the page when the bar is in normal flow.
      if (Number.isFinite(inset) && sticky.height > 0 && sticky.top <= inset + 1 &&
          rect.width > 0 && rect.height > 0 && rect.bottom > 0 &&
          rect.left < sticky.right && rect.right > sticky.left && rect.top < sticky.bottom + 8) {
        target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })
      }
    }
    const measure = () => {
      if (!bar.isConnected) return
      const height = bar.getBoundingClientRect().height
      const inset = parseFloat(getComputedStyle(bar).top)
      if (height <= 0 || !Number.isFinite(inset)) return
      const value = Math.ceil(height + Math.max(0, inset) + 8) + 'px'
      if (published !== value) {
        scroller.style.setProperty(property, value)
        published = value
      }
      revealFocused(document.activeElement)
    }
    const onFocus = (event: FocusEvent) => revealFocused(event.target)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(bar)
    owner.addEventListener('focusin', onFocus)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer?.disconnect()
      owner.removeEventListener('focusin', onFocus)
      window.removeEventListener('resize', measure)
      if (published && scroller.style.getPropertyValue(property) === published) {
        if (previous) scroller.style.setProperty(property, previous, previousPriority)
        else scroller.style.removeProperty(property)
      }
    }
  }, [dirty])
  const { textSize, reduceMotion, animatedTransitions, reduceTransparency } = savedPrefs
  const chooseThemeMode = useCallback((themeMode: NonNullable<Prefs['themeMode']>) => {
    setDraft((previous) => previous.themeMode === themeMode && (themeMode === 'system' || previous.theme === themeMode)
      ? previous
      : { ...previous, themeMode, ...(themeMode === 'system' ? {} : { theme: themeMode }) })
  }, [setDraft])
  const [materialSurface, setMaterialSurface] = useState<MaterialSurface>('sidebar')
  const currentThemeMode = prefs.themeMode ?? (prefs.theme === 'light' ? 'light' : 'dark')
  const [systemTheme, setSystemTheme] = useState<'dark' | 'light'>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  const resolvedAppearance = resolveAppearance({ theme: prefs.theme, themeMode: currentThemeMode, systemTheme, accent: prefs.accent, customAccent: prefs.customAccent, appearance: prefs.appearance })
  // A transparent environment has no colour value for the native picker.
  const effectiveTint = safeHex(resolvedAppearance.tokens['--effective-environment-tint'] ?? '')
  const [systemMaterial, setSystemMaterial] = useState(() => readMaterialEnvironment())
  const materialEnvironment = { ...systemMaterial, reducedTransparency: prefs.reduceTransparency || systemMaterial.reducedTransparency }
  const resolvedMaterial = resolveMaterial(prefs.material, materialEnvironment)
  const resolvedGeometry = resolveGeometry(prefs.geometry)
  const intensityDescription = resolvedGeometry.canAdjustIntensity ? undefined : 'geometry-intensity-hint'
  const selectedMaterial = resolvedMaterial.surfaces[materialSurface]
  const presetTheme = currentThemeMode === 'system' ? systemTheme : currentThemeMode
  const inheritedPreset = THEME_PRESETS.find((preset) => preset.theme === presetTheme && preset.accent === prefs.accent && (preset.accent !== 'custom' || preset.accentHex.toLowerCase() === prefs.customAccent.toLowerCase()))
  useEffect(() => {
    setDraft(appearanceLookSettings(savedPrefs))
    setEditingLook(null)
    setEditSettings(null)
  }, [profileId])
  useLayoutEffect(() => {
    const current = { profileId, ...loadAppearanceLooks(localStorage, profileId) }
    latestLooks.current = current
    setLooksState(current)
    return () => { lookReadEpoch.current += 1 }
  }, [profileId])
  useLayoutEffect(() => {
    const root = document.documentElement
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    const readScheme = (): 'dark' | 'light' => scheme?.matches ? 'dark' : 'light'
    const apply = (config: AppearanceLookSettings) => {
      const appearance = resolveAppearance({ theme: config.theme, accent: config.accent, customAccent: config.customAccent,
        appearance: config.appearance, themeMode: config.themeMode, systemTheme: readScheme() })
      root.dataset.theme = appearance.theme
      const geometry = resolveGeometry(config.geometry)
      const typography = resolveTypography(config.typography, textSize)
      const systemReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const motion = resolveMotion(config.motion, { reduceMotion: reduceMotion, animatedTransitions: animatedTransitions, systemReducedMotion })
      const environment = readMaterialEnvironment(reduceTransparency)
      const material = resolveMaterial(config.material, environment)
      root.dataset.geometryPreset = geometry.config.preset
      root.dataset.typographyDensity = typography.config.density
      root.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
      root.dataset.motionSource = systemReducedMotion ? 'system' : reduceMotion || !animatedTransitions ? 'application' : 'preference'
      root.dataset.materialStyle = material.requested.blur > 0 && material.requested.tier !== 'solid' ? 'optical' : 'solid'
      root.dataset.materialTier = material.effective.tier
      root.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
      root.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
      applyInlineAppearanceTokens(root, { ...appearance.tokens, ...geometry.tokens, ...typography.tokens, ...motion.tokens, ...material.tokens })
    }
    // Track the newest committed saved appearance, but don't restore it between draft renders.
    restoreSavedPreview.current = () => apply(JSON.parse(savedAppearanceKey) as AppearanceLookSettings)
    const preview = JSON.parse(draftKey) as AppearanceLookSettings
    setSystemTheme(readScheme())
    apply(preview)
    const hasPreview = draftKey !== savedAppearanceKey
    const media = [
      '(forced-colors: active)', '(prefers-contrast: more)',
      '(prefers-reduced-transparency: reduce)', '(prefers-reduced-motion: reduce)',
    ].map((query) => window.matchMedia?.(query))
    let frame: number | null = null
    const restoreDraftForEnvironment = () => {
      if (frame !== null) cancelAnimationFrame(frame)
      // The shell updates the saved appearance in the same media event.
      frame = requestAnimationFrame(() => {
        frame = null
        apply(preview)
      })
    }
    const syncEnvironment = () => {
      // Root tokens change outside React. Keep the readouts and preset samples
      // in sync, leaving the saved appearance to the shell when no draft exists.
      setSystemMaterial(readMaterialEnvironment())
      if (hasPreview) restoreDraftForEnvironment()
    }
    const syncScheme = () => {
      // Refresh the controls even without a draft. A control rerender must
      // not cancel the preview frame that follows the shell's saved colours.
      setSystemTheme(readScheme())
      if (hasPreview) restoreDraftForEnvironment()
      else if (preview.themeMode === 'system') apply(preview)
    }
    scheme?.addEventListener?.('change', syncScheme)
    for (const query of media) query?.addEventListener?.('change', syncEnvironment)
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      scheme?.removeEventListener?.('change', syncScheme)
      for (const query of media) query?.removeEventListener?.('change', syncEnvironment)
    }
  }, [draftKey, savedAppearanceKey, textSize, reduceMotion, animatedTransitions, reduceTransparency, profileId])
  useLayoutEffect(() => () => {
    restoreSavedPreview.current?.()
    restoreSavedPreview.current = null
  }, [])
  const commitLooks = (update: (current: AppearanceLook[]) => AppearanceLook[]) => {
    if (latestLooks.current.profileId !== profileId) return false
    const next = update(latestLooks.current.looks)
    if (!saveAppearanceLooks(localStorage, profileId, next)) {
      toast('Could not save My Looks. Check storage and try again.')
      return false
    }
    const committed = { profileId, looks: next }
    latestLooks.current = committed
    setLooksState(committed)
    return true
  }
  const startEditLookSettings = (look: AppearanceLook) => {
    lookReadEpoch.current += 1
    pendingLookFocus.current = { profileId, kind: 'edit-start', lookId: look.id }
    setEditingLook(null)
    setEditSettings({ profileId, lookId: look.id, previousDraft: draft })
    setDraft(look.settings)
  }
  const finishEditLookSettings = () => {
    if (!editingSettings) return
    notifications?.dismissByKey('appearance-preview')
    pendingLookFocus.current = { profileId, kind: 'edit-return', lookId: editingSettings.lookId }
    setDraft(editingSettings.previousDraft)
    setEditSettings(null)
  }
  const updateExistingLook = () => {
    if (!editedLook || !dirty) return
    if (!commitLooks((current) => current.map((look) => look.id === editedLook.id
      ? { ...look, settings: draft, updatedAt: Date.now() } : look))) return
    finishEditLookSettings()
    toast(`Updated ${editedLook.name} in My Looks. Profile appearance unchanged.`)
  }
  const applyAppearanceDraft = () => {
    if (editingSettings) return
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
    if (commitLooks((current) => [...current, look])) {
      setNewLookName('')
      toast(`Saved ${name} to My Looks`)
    }
  }
  const startRenameLook = (look: AppearanceLook) => {
    pendingLookFocus.current = { profileId, kind: 'input', lookId: look.id }
    setEditingLook({ id: look.id, name: look.name })
  }
  const cancelRenameLook = (look: AppearanceLook) => {
    pendingLookFocus.current = { profileId, kind: 'rename', lookId: look.id }
    setEditingLook(null)
  }
  const deleteLook = (look: AppearanceLook) => {
    const previous = latestLooks.current.looks
    const index = previous.findIndex((item) => item.id === look.id)
    const nextLook = previous[index + 1] ?? previous[index - 1]
    if (commitLooks((current) => current.filter((item) => item.id !== look.id))) {
      pendingLookFocus.current = { profileId, kind: 'preview', lookId: nextLook?.id ?? '' }
      if (editingLook?.id === look.id) setEditingLook(null)
      toast(`Deleted ${look.name}`)
    }
  }
  const renameLook = (look: AppearanceLook) => {
    const name = editingLook?.name.trim() ?? ''
    if (!name || name.length > 48) return
    if (commitLooks((current) => current.map((item) => item.id === look.id ? { ...item, name, updatedAt: Date.now() } : item))) {
      pendingLookFocus.current = { profileId, kind: 'rename', lookId: look.id }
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
    if (commitLooks((current) => [...current, copy])) {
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
    toast(editingSettings ? 'Previewing defaults for this saved look. Choose Update saved look to save.'
      : 'Previewing Kinora default appearance. Choose Apply changes to save.', { dedupeKey: 'appearance-preview' })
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
    const epoch = lookReadEpoch.current
    const reader = new FileReader()
    reader.onload = (event) => {
      if (epoch !== lookReadEpoch.current) return
      try {
        const imported = parseAppearanceLooks(JSON.parse(String(event.target?.result ?? '')))
        if (!imported) {
          toast('This is not a valid Kinora My Looks file')
          return
        }
        const now = Date.now()
        const additions = imported.map((look) => ({ ...look, id: `look-${crypto.randomUUID()}`, createdAt: now, updatedAt: now }))
        if (commitLooks((current) => [...current, ...additions])) toast(`Imported ${additions.length} look${additions.length === 1 ? '' : 's'}`)
      } catch {
        toast('Could not read the My Looks file')
      }
    }
    reader.onerror = () => {
      if (epoch === lookReadEpoch.current) toast('Could not read the My Looks file')
    }
    reader.readAsText(file)
  }
  const withRequestedTier = (material: MaterialConfig, tier: MaterialConfig['values']['tier']): MaterialConfig => ({
    ...material, values: { ...material.values, tier },
  })
  const productMaterial = (profile: 'spatial' | 'classic', tier: MaterialConfig['values']['tier']) =>
    withRequestedTier(profile === 'spatial' ? defaultSpatialMaterial : classicMaterial, tier)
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
      material: productMaterial(profile, current.material.values.tier),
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
      JSON.stringify(prefs.material) === JSON.stringify(productMaterial(profile, prefs.material.values.tier)) && JSON.stringify(prefs.geometry) === JSON.stringify(defaultGeometry) && JSON.stringify(prefs.typography) === JSON.stringify(defaultTypography) && JSON.stringify(prefs.motion) === JSON.stringify(defaultMotion)
  }

  return (
    <>
      <div
        ref={appearanceDraftBar}
        className={`appearance-draft-bar${dirty ? ' material-surface is-dirty' : ''}`}
        data-material-surface={dirty ? 'header' : undefined}
        role="region"
        aria-label="Appearance Studio preview status"
      >
        <div className="appearance-draft-status">
          <span className={`appearance-draft-dot${dirty ? ' is-dirty' : ''}`} aria-hidden="true" />
          <div aria-live="polite">
            <strong ref={editLookStatus} tabIndex={editingSettings ? -1 : undefined}>
              {editedLook ? `Editing saved look: ${editedLook.name}` : dirty ? 'Preview has unapplied changes' : 'Current profile appearance'}
            </strong>
            <span>{editingSettings ? 'Updating changes only this saved look, not your active profile appearance.'
              : dirty ? 'Apply to save this look to your profile.' : 'Choose a look to preview it without saving.'}</span>
          </div>
        </div>
        <div className="appearance-draft-actions">
          {editingSettings ? <>
            <button type="button" className="btn btn-primary btn-small" disabled={!dirty || !editedLook} onClick={updateExistingLook}>Update saved look</button>
            <button type="button" className="btn btn-secondary btn-small" onClick={finishEditLookSettings}>Cancel editing</button>
          </> : <>
            <button type="button" className="btn btn-primary btn-small" disabled={!dirty} onClick={applyAppearanceDraft}>Apply changes</button>
            <button type="button" className="btn btn-secondary btn-small" disabled={!dirty} onClick={revertAppearanceDraft}>Discard preview</button>
          </>}
          <button type="button" className="btn btn-ghost btn-small" onClick={resetAppearanceToDefaults}>Reset to defaults</button>
        </div>
      </div>

      <section className="settings-section-card material-surface appearance-presets" data-material-surface="settings" aria-labelledby="appearance-presets-title">
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-presets-title">Choose your Kinora look</h3>
            <p>Try a coordinated look before applying it. Your accessibility preferences stay as they are.</p>
          </div>
        </div>
        <div className="appearance-product-presets" data-tour-protect="appearance-presets">
          {THEME_PRESETS.filter((item) => item.profile).map((item) => {
            const active = productPresetActive(item.profile!)
            const spatial = item.profile === 'spatial'
            const preview = resolveAppearance({
              theme: item.theme, accent: spatial && prefs.material.preset !== 'matte' ? prefs.accent : item.accent,
              customAccent: spatial && prefs.material.preset !== 'matte' ? prefs.customAccent : item.accentHex,
              appearance: spatial ? (prefs.material.preset !== 'matte' ? prefs.appearance : defaultPrefs.appearance) : { secondaryAccentMode: 'inherited' },
            })
            const material = resolveMaterial(spatial && prefs.material.preset !== 'matte' ? prefs.material : productMaterial(item.profile!, prefs.material.values.tier), materialEnvironment)
            return <button type="button" key={item.id} className={`appearance-product-preset ${spatial ? 'is-spatial' : 'is-classic'} ${active ? 'is-active' : ''}`} data-tour="appearance-product-preset" aria-pressed={active} onClick={() => applyAppearance(item.profile!)}>
              <span
                className="appearance-preview"
                data-material-style={spatial ? 'optical' : 'solid'}
                aria-hidden="true"
                ref={(node) => {
                  // React attaches this ref during commit, before paint. Batch the
                  // full resolver output rather than serializing the inline style
                  // attribute separately for every generated material variable.
                  if (node) applyInlineAppearanceTokens(node, { ...preview.tokens, ...material.tokens })
                }}
              >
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

      <section className="settings-section-card material-surface appearance-studio-stage-card" data-material-surface="settings" aria-labelledby="appearance-studio-stage-title">
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-studio-stage-title">Live Spatial Studio Stage</h3>
            <p id="appearance-stage-description">Compare the same controls across three artwork backgrounds. The example below does not open media.<span className="sr-only"> Navigation is more opaque in this preview to keep labels readable.</span></p>
          </div>
          <StudioScenePicker value={studioBackdrop} onChange={setStudioBackdrop} />
        </div>
        <div className={`appearance-studio-stage is-${studioBackdrop}`} aria-hidden="true">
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
                  <small>App sidebar · {resolvedMaterial.effective.tier} · {Math.round(resolvedMaterial.surfaces.sidebar.effective.opacity * 100)}% opacity · {Math.round(resolvedMaterial.surfaces.sidebar.effective.blur)}px blur</small>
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

      <Group title="My Looks">
        <Row title="Save this preview" hint="Looks save appearance settings for this profile. They do not include your library, sources, or other settings.">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input ref={lookNameInput} className="input" aria-label="Name this look" disabled={Boolean(editingSettings)} maxLength={48} value={newLookName} onChange={(event) => setNewLookName(event.target.value)} placeholder="Name this look" />
            <button type="button" className="btn btn-primary btn-small" disabled={!newLookName.trim() || Boolean(looksError || editingSettings)} onClick={saveCurrentLook}>Save look</button>
          </div>
        </Row>
        <Row title="Import or export looks" hint="Versioned JSON contains appearance values only and can be moved between profiles.">
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-small" disabled={Boolean(editingSettings)} onClick={() => importInput.current?.click()}>Import JSON</button>
            <button type="button" className="btn btn-secondary btn-small" onClick={exportLooks} disabled={looks.length === 0}>Export JSON</button>
            <input ref={importInput} type="file" accept=".json,application/json" disabled={Boolean(editingSettings)} hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) importLooks(file); event.target.value = '' }} />
          </div>
        </Row>
        {looksError && <p className="field-error" role="alert">{looksError} Import a valid My Looks file to recover this list.</p>}
        {looks.map((look) => (
          <Row key={look.id} recordKind="saved-look" title={look.name} hint={`Saved ${new Date(look.updatedAt).toLocaleDateString()}`}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="btn btn-secondary btn-small" aria-label={`Preview ${look.name}`} disabled={Boolean(editingSettings)}
                ref={(button) => { if (button) lookPreviewButtons.current.set(look.id, button); else lookPreviewButtons.current.delete(look.id) }}
                onClick={() => { setDraft(look.settings); toast(`Previewing ${look.name}`) }}>Preview</button>
              <button type="button" className="btn btn-ghost btn-small" aria-label={`Edit ${look.name}`} disabled={Boolean(editingSettings)}
                ref={(button) => { if (button) lookEditButtons.current.set(look.id, button); else lookEditButtons.current.delete(look.id) }}
                onClick={() => startEditLookSettings(look)}>Edit</button>
              <button type="button" className="btn btn-ghost btn-small" aria-label={`Duplicate ${look.name}`} disabled={Boolean(editingSettings)} onClick={() => duplicateLook(look)}>Duplicate</button>
              {editingLook?.id === look.id ? <>
                <input ref={renameLookInput} className="input" aria-label={`Rename ${look.name}`} maxLength={48}
                  value={editingLook.name} onChange={(event) => setEditingLook({ ...editingLook, name: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return
                    event.preventDefault()
                    event.stopPropagation()
                    if (event.key === 'Escape') cancelRenameLook(look)
                    else renameLook(look)
                  }}
                />
                <button type="button" className="btn btn-secondary btn-small" aria-label={`Save name for ${look.name}`} disabled={!editingLook.name.trim()} onClick={() => renameLook(look)}>Save name</button>
                <button type="button" className="btn btn-ghost btn-small" aria-label={`Cancel renaming ${look.name}`} onClick={() => cancelRenameLook(look)}>Cancel</button>
              </> : <button type="button" className="btn btn-ghost btn-small" aria-label={`Rename ${look.name}`} disabled={Boolean(editingSettings)}
                ref={(button) => { if (button) lookRenameButtons.current.set(look.id, button); else lookRenameButtons.current.delete(look.id) }}
                onClick={() => startRenameLook(look)}>Rename</button>}
              <button type="button" className="btn btn-ghost btn-small" aria-label={`Delete ${look.name}`} disabled={Boolean(editingSettings)} onClick={() => deleteLook(look)}>Delete</button>
            </div>
          </Row>
        ))}
        {looks.length === 0 && <p className="muted">No saved looks in this profile.</p>}
      </Group>
      <details className="appearance-customize">
        <summary data-tour="appearance-fine-tune">Fine-tune colours, surfaces, type, motion and layout</summary>
        <div className="appearance-customize-content">
      <section className="settings-section-card material-surface appearance-foundations" data-material-surface="settings" id="set-text-scale" tabIndex={-1} aria-labelledby="appearance-foundations-title" data-preserve-route-focus>
        <div className="appearance-foundations-heading">
          <div>
            <h3 className="settings-card-title" id="appearance-foundations-title">Geometry, type and motion</h3>
            <p>These settings update the live preview and save to this profile when you choose Apply changes.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            setPref('geometry', defaultPrefs.geometry)
            setPref('typography', defaultPrefs.typography)
            setPref('motion', defaultPrefs.motion)
          }} aria-label="Reset geometry, typography and motion">Reset</button>
        </div>
        <div className="appearance-foundations-grid">
          <div className="appearance-foundation-control" role="group" aria-label="Geometry preset and intensity"
            data-disabled-setting-owner="" aria-describedby={intensityDescription}>
            <label htmlFor="appearance-geometry-preset">Geometry preset</label>
            <select id="appearance-geometry-preset" value={prefs.geometry.preset} onChange={(event) => setPref('geometry', selectGeometryPreset(prefs.geometry, event.target.value as Prefs['geometry']['preset']))}>
              {(['refined', 'soft', 'rounded', 'compact', 'custom'] as const).map((preset) => <option key={preset} value={preset}>{preset.charAt(0).toUpperCase() + preset.slice(1)}</option>)}
            </select>
            <small>Intensity {prefs.geometry.intensity}%</small>
            <input id="appearance-geometry-intensity" aria-label="Geometry intensity" disabled={!resolvedGeometry.canAdjustIntensity}
              aria-describedby={intensityDescription} type="range" data-native-range-keys="true" min="0" max="100" step="5"
              value={prefs.geometry.intensity} onChange={(event) => setPref('geometry', { ...prefs.geometry, intensity: Number(event.target.value) })} />
            {intensityDescription && <small id={intensityDescription}>
              {prefs.geometry.preset === 'custom' ? 'Adjust individual roles in Custom. Choose Soft, Rounded or Compact to use intensity.'
                : prefs.geometry.preset === 'refined' ? 'Refined sets the starting radii. Choose Soft, Rounded or Compact to use intensity.'
                  : 'All corners are customized. Reset a role to its preset to use intensity.'}
            </small>}
          </div>
          <details className="appearance-foundation-advanced">
            <summary id="appearance-individual-corner-roles">Individual corner roles</summary>
            {prefs.geometry.preset === 'custom' && <p id="geometry-custom-inheritance" className="settings-appearance-value">Unmodified roles use the Refined values.</p>}
            <div className="appearance-foundation-subgrid">
              {([
                ['structural', 'Structural surfaces'], ['floating', 'Floating surfaces'], ['control', 'Controls'],
                ['artwork', 'Artwork'], ['navigation', 'Navigation'], ['player', 'Player'],
              ] as const).map(([role, label]) => (
                <div className="appearance-foundation-control appearance-geometry-role" key={role}>
                  <label htmlFor={`geometry-role-${role}`}>{label} <small>{resolvedGeometry.values[role]} px{prefs.geometry.overrides[role] === undefined ? (prefs.geometry.preset === 'custom' ? ' · inherited' : ' · preset') : ' · custom'}</small></label>
                  <input id={`geometry-role-${role}`} aria-label={`${label} corner radius`} aria-valuetext={`${resolvedGeometry.values[role]} pixels`} aria-describedby={prefs.geometry.preset === 'custom' ? 'geometry-custom-inheritance' : undefined} type="range" data-native-range-keys="true" min="0" max={GEOMETRY_ROLE_MAX[role]} step="1" value={resolvedGeometry.values[role]} onChange={(event) => setPref('geometry', { ...prefs.geometry, overrides: { ...prefs.geometry.overrides, [role]: Number(event.target.value) } })} />
                  {prefs.geometry.overrides[role] !== undefined && <button type="button" className="btn btn-secondary btn-sm" aria-label={`Reset ${label} corner radius to inherited`} onClick={(event) => {
                    const input = event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type="range"]')
                    setPref('geometry', resetGeometryRole(prefs.geometry, role))
                    input?.focus()
                  }}>{prefs.geometry.preset === 'custom' ? 'Reset to inherited' : 'Reset to preset'}</button>}
                </div>
              ))}
            </div>
          </details>
          <label className="appearance-foundation-control">
            <span>Text scale <small>{Math.round(prefs.typography.textScale)}%</small></span>
            <input id="appearance-global-text-scale" aria-label="Global text scale" type="range" data-native-range-keys="true" min="85" max="150" step="5" value={prefs.typography.textScale} onChange={(event) => setPref('typography', { ...prefs.typography, textScale: Number(event.target.value) })} data-tour="appearance-text-scale" />
          </label>
          <details className="appearance-foundation-advanced">
            <summary id="appearance-typography-details">Typography details</summary>
            <div className="appearance-foundation-subgrid">
              <label className="appearance-foundation-control">
                <span>Heading scale <small>{Math.round(prefs.typography.headingScale)}%</small></span>
                <input id="appearance-heading-scale" aria-label="Heading scale" type="range" data-native-range-keys="true" min="85" max="130" step="5" value={prefs.typography.headingScale} onChange={(event) => setPref('typography', { ...prefs.typography, headingScale: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Supporting text <small>{Math.round(prefs.typography.supportingScale)}%</small></span>
                <input id="appearance-supporting-scale" aria-label="Supporting text scale" type="range" data-native-range-keys="true" min="85" max="150" step="5" value={prefs.typography.supportingScale} onChange={(event) => setPref('typography', { ...prefs.typography, supportingScale: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Line height <small>{prefs.typography.lineHeight.toFixed(2)}</small></span>
                <input id="appearance-line-height" aria-label="Text line height" type="range" data-native-range-keys="true" min="1.3" max="1.8" step="0.05" value={prefs.typography.lineHeight} onChange={(event) => setPref('typography', { ...prefs.typography, lineHeight: Number(event.target.value) })} />
              </label>
              <label className="appearance-foundation-control">
                <span>Font weight</span>
                <select id="appearance-font-weight" aria-label="Font weight" value={prefs.typography.weight} onChange={(event) => setPref('typography', { ...prefs.typography, weight: event.target.value as Prefs['typography']['weight'] })}>
                  <option value="light">Light</option><option value="standard">Standard</option><option value="strong">Strong</option>
                </select>
              </label>
              <label className="appearance-foundation-control">
                <span>Typography density</span>
                <select id="appearance-typography-density" aria-label="Typography density" value={prefs.typography.density} onChange={(event) => setPref('typography', { ...prefs.typography, density: event.target.value as Prefs['typography']['density'] })}>
                  <option value="standard">Standard</option><option value="compact">Compact</option>
                </select>
              </label>
            </div>
          </details>
          <label className="appearance-foundation-control">
            <span>Motion</span>
            <select id="appearance-motion-intensity" aria-label="Motion intensity" value={prefs.motion.intensity} onChange={(event) => setPref('motion', { ...prefs.motion, intensity: event.target.value as Prefs['motion']['intensity'] })} data-tour="appearance-motion">
              <option value="full">Full</option><option value="refined">Refined</option><option value="minimal">Minimal</option><option value="reduced">Reduced</option>
            </select>
            <small>System reduced-motion preference always takes priority.</small>
          </label>
        </div>
        <div className="appearance-foundation-preview" role="group" aria-label="Live geometry and typography preview" aria-describedby="geometry-typography-preview-explanation">
          <div className="appearance-foundation-preview-panel" style={{ borderRadius: 'var(--geometry-radius-floating-panel)' }}>
            <strong className="type-section-title">Cinema, shaped around you</strong>
            <p className="type-supporting" id="geometry-typography-preview-explanation">A live preview of your text settings and nested surface corners. The action style is illustrative and performs no action.</p>
            <span className="btn btn-primary appearance-foundation-preview-action" aria-hidden="true">Preview action</span>
          </div>
          <span className="appearance-preview-chip" style={{ borderRadius: 'var(--geometry-radius-control)' }}>Control</span>
          <span className="appearance-preview-art" style={{ borderRadius: 'var(--geometry-radius-artwork)' }} aria-hidden="true" />
        </div>
      </section>
      {/* Theme */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-curated-visual-presets" tabIndex={-1} role="region" aria-labelledby="appearance-theme-title" data-preserve-route-focus>
        <h3 className="settings-card-title" id="appearance-theme-title">Theme</h3>
        <SettingsThemeChoices selected={currentThemeMode} onChoose={chooseThemeMode} />
      </div>

      {/* Accent Colour */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-accent-colour" tabIndex={-1} role="region" aria-labelledby="appearance-accent-title" data-preserve-route-focus>
        <h3 className="settings-card-title" id="appearance-accent-title">Accent Colour</h3>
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
              id="appearance-custom-accent" aria-label="Custom accent colour"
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
            id="appearance-accent-distribution" aria-label="Accent distribution"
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
            id="appearance-accent-intensity" aria-label="Accent intensity" data-native-range-keys="true"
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
            id="appearance-secondary-source" aria-label="Secondary accent source"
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
            type="color" id="appearance-secondary-colour" aria-label="Secondary accent colour"
            value={prefs.appearance.secondaryAccentMode === 'custom' ? prefs.appearance.secondaryAccent ?? resolvedAppearance.secondary : resolvedAppearance.secondary}
            disabled={prefs.appearance.secondaryAccentMode !== 'custom'}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, secondaryAccentMode: 'custom', secondaryAccent: safeHex(event.target.value) })}
          />
          <span className="settings-appearance-value" aria-live="polite">
            {prefs.appearance.secondaryAccentMode === 'custom' ? 'Custom override' : prefs.appearance.secondaryAccentMode === 'inherited' && inheritedPreset ? `Inherited from ${inheritedPreset.name}` : 'Automatic companion'}: {resolvedAppearance.secondary.toUpperCase()}
          </span>
          {prefs.appearance.secondaryAccentMode !== 'automatic' && <button type="button" className="btn btn-secondary" onClick={(event) => {
            const source = event.currentTarget.parentElement?.querySelector<HTMLSelectElement>('#appearance-secondary-source')
            source?.focus()
            setPref('appearance', { ...prefs.appearance, secondaryAccentMode: 'automatic', secondaryAccent: null })
          }}>Reset to Automatic</button>}
        </div>
        <div className="settings-toggle-row">
          <span className="settings-toggle-info">
            <span className="settings-toggle-title">Environmental tint</span>
            <span className="settings-toggle-desc" id="appearance-tint-status" aria-live="polite">
              {prefs.appearance.environmentTint ? `Custom tint ${prefs.appearance.environmentTint.toUpperCase()}.`
                : effectiveTint ? `Inherited from the secondary accent (${effectiveTint.toUpperCase()}).`
                  : 'No environmental tint.'} Choose a colour to override it.
            </span>
          </span>
          <input
            type="color" id="appearance-environment-tint" aria-label="Environmental tint colour"
            aria-describedby="appearance-tint-status" value={effectiveTint ?? '#6b7280'}
            onChange={(event) => setPref('appearance', { ...prefs.appearance, environmentTint: safeHex(event.target.value) })}
          />
          {prefs.appearance.environmentTint && <button type="button" className="btn btn-secondary" onClick={(event) => {
            const colour = event.currentTarget.parentElement?.querySelector<HTMLInputElement>('#appearance-environment-tint')
            colour?.focus()
            setPref('appearance', { ...prefs.appearance, environmentTint: null })
          }}>Clear tint</button>}
        </div>
        {(prefs.appearance.accentDistribution === 'custom' || Object.keys(prefs.appearance.roleOverrides).length > 0) && <div className="settings-appearance-roles" aria-label="Custom accent role influence">
          <div className="settings-appearance-roles-heading">
            <div><strong>Role influence</strong><span>Unchanged roles inherit {prefs.appearance.accentDistribution === 'minimal' ? 'Minimal' : prefs.appearance.accentDistribution === 'immersive' ? 'Immersive' : 'Balanced'} defaults. Custom role overrides remain active across distributions until reset. Focus colours stay contrast-checked.</span></div>
            {Object.keys(prefs.appearance.roleOverrides).length > 0 && <button type="button" className="btn btn-secondary" onClick={(event) => {
              // Reset can retire the entire editor outside Custom. Return to
              // the distribution selector if there will be no role controls.
              const receiver = prefs.appearance.accentDistribution === 'custom'
                ? event.currentTarget.closest('.settings-appearance-roles')?.querySelector<HTMLInputElement>('input[type="range"]')
                : event.currentTarget.closest('#set-colour-environment')?.querySelector<HTMLSelectElement>('#appearance-accent-distribution')
              receiver?.focus()
              setPref('appearance', { ...prefs.appearance, roleOverrides: {} })
            }}>Reset all roles</button>}
          </div>
          {ACCENT_ROLES.map((role: AccentRole) => {
            const override = prefs.appearance.roleOverrides[role]
            const value = override ?? defaultAccentRoleValue(prefs.appearance.accentDistribution, role)
            return <div className="settings-appearance-role" key={role}>
              <label htmlFor={`accent-role-${role}`}>{ACCENT_ROLE_LABELS[role]}<small>{override === undefined ? 'Inherited' : 'Custom'}</small></label>
              <input id={`accent-role-${role}`} type="range" data-native-range-keys="true" min="0" max="100" step="1" value={Math.round(value * 100)} aria-valuetext={`${Math.round(value * 100)} percent accent influence`} onChange={(event) => setPref('appearance', { ...prefs.appearance, roleOverrides: { ...prefs.appearance.roleOverrides, [role]: Number(event.target.value) / 100 } })} />
              <output htmlFor={`accent-role-${role}`}>{Math.round(value * 100)}%</output>
              {override !== undefined && <button type="button" className="btn btn-secondary" aria-label={`Reset ${ACCENT_ROLE_LABELS[role]} to inherited`} onClick={(event) => {
                const roleOverrides = { ...prefs.appearance.roleOverrides }
                delete roleOverrides[role]
                const lastOverrideOutsideCustom = prefs.appearance.accentDistribution !== 'custom' && Object.keys(roleOverrides).length === 0
                const receiver = lastOverrideOutsideCustom
                  ? event.currentTarget.closest('#set-colour-environment')?.querySelector<HTMLSelectElement>('#appearance-accent-distribution')
                  : event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type="range"]')
                receiver?.focus()
                setPref('appearance', { ...prefs.appearance, roleOverrides })
              }}>Reset</button>}
            </div>
          })}
        </div>}
      </div>

      <details className="settings-section-card material-surface appearance-material-disclosure" id="set-material-glass" data-material-surface="settings">
        <summary className="settings-card-title">Material and Glass <span>Advanced surface controls</span></summary>
        <p className="settings-toggle-desc">Materials control tint, translucency, filtering and optical depth. Each surface applies its own legibility limit while keeping your requested values.</p>
        <ContextualTip>Start with a material preset, then adjust just the surface you want. A surface override can inherit again when you reset that property. Requested effects may differ from rendered effects.</ContextualTip>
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
            <label className="settings-toggle-row settings-material-tier-row"><span className="settings-toggle-info"><span className="settings-toggle-title" id="material-tier-label">Performance tier</span><span className="settings-toggle-desc" id="material-tier-hint">Full and balanced can blur. Lightweight and solid avoid backdrop sampling.</span></span><select id="material-performance-tier" className="ds-select" aria-labelledby="material-tier-label" aria-describedby="material-tier-hint" value={prefs.material.values.tier} onChange={(event) => setPref('material', { ...prefs.material, values: { ...prefs.material.values, tier: event.target.value as MaterialConfig['values']['tier'] } })}><option value="full">Full optical</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid fallback</option></select></label>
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
              const [min, max] = property === 'saturation' ? [75, 130] : property === 'tint' ? [0, 50] : [0, 100]
              return <MaterialRange key={property} label={property[0]!.toUpperCase() + property.slice(1)} property={property} min={min} max={max} step={1} value={value * 100} unit="%" inherited={selectedMaterial.inheritance[property] === 'surface' ? false : selectedMaterial.inheritance[property]} onChange={(next) => updateSurfaceValue(prefs.material, setPref, materialSurface, property, next / 100)} onReset={() => resetSurfaceProperty(prefs.material, setPref, materialSurface, property)} />
            })}
          </details>
          <p className="settings-appearance-value">Requested surface performance tier: {selectedMaterial.requested.tier}; effective: {selectedMaterial.effective.tier}. {selectedMaterial.requestedOverride.tier !== undefined ? 'This surface has a saved tier override.' : 'Inherits the global performance tier.'}</p>
          {selectedMaterial.requestedOverride.tier !== undefined && <button type="button" className="btn btn-secondary" onClick={() => {
            resetSurfaceProperty(prefs.material, setPref, materialSurface, 'tier')
            document.getElementById('material-surface')?.focus()
          }}>Reset surface performance tier to inherited</button>}
          <div className="settings-material-actions">
            <button type="button" className="btn btn-secondary" disabled={!Object.keys(selectedMaterial.requestedOverride).length} onClick={() => {
              const surfaces = { ...prefs.material.surfaces }
              delete surfaces[materialSurface]
              setPref('material', { ...prefs.material, surfaces })
              document.getElementById('material-surface')?.focus()
            }}>Inherit role defaults</button>
            <button type="button" className="btn btn-secondary" onClick={() => setPref('material', defaultSpatialMaterial)}>Reset all materials</button>
            <button type="button" className="btn btn-secondary" disabled={!Object.keys(resolvedMaterial.surfaceValues).length} onClick={() => {
              setPref('material', { ...prefs.material, surfaces: {} })
              document.getElementById('material-surface')?.focus()
            }}>Clear all overrides</button>
          </div>
          <p className="settings-appearance-value" id="material-preview-explanation">Illustrative material previews only; the action styles shown here do not open media.</p>
          <div className="settings-material-previews" role="group" aria-label="Material previews on contrasting backdrops" aria-describedby="material-preview-explanation">
            {(['bright', 'dark', 'complex'] as const).map((scene) => <div className={`material-preview-backdrop ${scene}`} key={scene}>
              <span>{scene === 'bright' ? 'Bright artwork' : scene === 'dark' ? 'Dark artwork' : 'Detailed scene'}</span>
              <div className="material-surface material-preview-sample" data-material-surface={materialSurface}>
                <strong>{MATERIAL_SURFACES[materialSurface][1]}</strong>
                <span>Illustrative film · 2026</span>
                <div className="material-preview-controls" aria-hidden="true">
                  <span className="ds-btn ds-btn-primary ds-btn-small"><span className="ds-btn-label">Play</span></span>
                  <span className="ds-btn ds-btn-secondary ds-btn-small"><span className="ds-btn-label">Details</span></span>
                </div>
              </div>
            </div>)}
          </div>
        </div>
      </details>

      {!editingSettings && <>
      {/* Layout */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-layout-mode">
        <h3 className="settings-card-title">Layout</h3>
        <SettingsLayoutChoices layout={prefs.layoutMode} view={prefs.viewMode} apply={applyPrefs} />
      </div>

      {/* Display Options */}
      <div className="settings-section-card material-surface" data-material-surface="settings" id="set-display-options">
        <h3 className="settings-card-title">Display Options</h3>
        <div className="settings-toggles-list">
          <div id="appearance-show-artwork-backgrounds" className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="desktop" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Show artwork backgrounds on pages</p>
                <p className="settings-toggle-desc">Display cinematic backgrounds where available</p>
              </div>
            </div>
            <Switch
              label="Show artwork backgrounds on pages"
              checked={prefs.showArtworkBackgrounds}
              onChange={(checked) => setPref('showArtworkBackgrounds', checked)}
            />
          </div>

          <div id="appearance-animated-transitions" className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="playOutline" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Animated transitions</p>
                <p className="settings-toggle-desc">Smooth page and element animations</p>
              </div>
            </div>
            <Switch
              label="Animated transitions"
              checked={prefs.animatedTransitions}
              onChange={(checked) => setPref('animatedTransitions', checked)}
            />
          </div>

          <div id="appearance-reduce-motion" className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="activity" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Reduce motion</p>
                <p className="settings-toggle-desc">Minimise animations and effects</p>
              </div>
            </div>
            <Switch
              label="Reduce motion"
              checked={prefs.reduceMotion}
              onChange={(checked) => setPref('reduceMotion', checked)}
            />
          </div>

          <div id="appearance-reduce-transparency" className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="layers" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Reduce transparency</p>
                <p className="settings-toggle-desc">Use solid surfaces and less background blur</p>
              </div>
            </div>
            <Switch
              label="Reduce transparency"
              checked={prefs.reduceTransparency}
              onChange={(checked) => setPref('reduceTransparency', checked)}
            />
          </div>

          <div id="appearance-show-media-ratings" className="settings-toggle-row">
            <div className="settings-toggle-info">
              <Icon name="star" size={20} className="settings-toggle-icon" />
              <div>
                <p className="settings-toggle-title">Show media ratings</p>
                <p className="settings-toggle-desc">Display IMDb, TMDb and other ratings</p>
              </div>
            </div>
            <Switch
              label="Show media ratings"
              checked={prefs.showMediaRatings}
              onChange={(checked) => setPref('showMediaRatings', checked)}
            />
          </div>
        </div>
      </div>

      </>}

      {/* Profile-only shortcuts do not write while editing a saved look. */}
      {!editingSettings && <div className="settings-appearance-addons">
        <SettingsAsidePanel preview={{ theme: resolvedAppearance.theme, accent: prefs.accent }} />
      </div>}
        </div>
      </details>
      {!editingSettings && <Group title="Navigation">
        <div id="set-navigation-customization">
          <SidebarCustomizationSettings />
        </div>
      </Group>}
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
  const profileId = useStore().activeProfile.id
  const subtitleAppearance = useSubtitleAppearance(profileId)
  const subColor = subtitleAppearance.appearance.color
  const subBgOpacity = String(subtitleAppearance.appearance.backgroundOpacity)
  const opacityChoices = SUBTITLE_OPACITY_CHOICES.some(choice=>choice.value===subBgOpacity)
    ? SUBTITLE_OPACITY_CHOICES
    : [...SUBTITLE_OPACITY_CHOICES,{value:subBgOpacity,label:`Current (${Math.round(Number(subBgOpacity)*100)}%)`}]
  const updateSubColor = (color: string) => { subtitleAppearance.commit({color}) }
  const updateSubOpacity = (op: string) => { subtitleAppearance.commit({backgroundOpacity:Number(op)}) }

  return (
    <>
      <Group title="Subtitle Preferences">
        {toggle('subtitles', 'Show subtitles by default')}
        <Row id="set-subtitle-language" title="Preferred subtitle language" hint={SUBTITLE_LANGUAGE_DEPENDENCY} htmlFor="sub-lang">
          <select id="sub-lang" className="select" value={prefs.subtitleLanguage} onChange={(e) => setPref('subtitleLanguage', e.target.value)}>
            {['English', 'English (SDH)', 'French', 'Spanish', 'German'].map((l) => <option key={l}>{l}</option>)}
          </select>
        </Row>
      </Group>

      <Group title="Subtitle Styling Studio">
        <Row title="Size">
          <Segmented label="Subtitle size" value={prefs.subtitleSize} onChange={(v) => setPref('subtitleSize', v)} options={[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }]} />
        </Row>
        <Row id="set-subtitle-style" title="Subtitle style">
          <Segmented label="Subtitle style" value={prefs.subtitleStyle} onChange={(v) => setPref('subtitleStyle', v)} options={[...SUBTITLE_STYLE_CHOICES]} />
        </Row>
        <Row id="set-font-color" title="Font Color" hint="Select color for subtitle caption text">
          <div style={{ display: 'flex', gap: 8, flexWrap:'wrap' }} role="group" aria-label="Subtitle colour">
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
                aria-pressed={subColor === sw.color}
                disabled={!subtitleAppearance.available}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                onClick={() => updateSubColor(sw.color)}
              >
                <span style={{ width: 12, height: 12, borderRadius: '50%', background: sw.color, display: 'inline-block', border: '1px solid rgba(0,0,0,0.3)' }} />
                <span>{sw.label}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row id="set-background-box-opacity" title="Background Box Opacity" hint={SUBTITLE_OPACITY_DEPENDENCY+' The box contrasts with the selected text color.'}>
          <fieldset disabled={!subtitleAppearance.available} style={{margin:0,padding:0,border:0,minWidth:0}}>
            <Segmented
              label="Background Box Opacity"
              value={subBgOpacity}
              onChange={updateSubOpacity}
              options={opacityChoices}
            />
          </fieldset>
        </Row>
      </Group>

      {subtitleAppearance.legacyNotice && <p role="note">{subtitleAppearance.legacyNotice}</p>}
      {subtitleAppearance.error && <div>
        <p role="alert">{subtitleAppearance.error}</p>
        <button type="button" className="btn btn-secondary" onClick={subtitleAppearance.retry}>Reload subtitle appearance</button>
      </div>}
      <Group title="Live Subtitle Studio Preview">
        <div className="sub-preview subtitle-preview-box" aria-label="Subtitle preview" style={{ position: 'relative', overflow: 'hidden', borderRadius: 'var(--r-m)' }}>
          <img src="/art/kingsmoor-2.jpg" alt="" style={{ width: '100%', display: 'block' }} />
          <div style={{ position: 'absolute', bottom: 18, left: 16, right: 16, textAlign: 'center' }}>
            <span
              className={`sub-line sub-${prefs.subtitleSize} sub-${prefs.subtitleStyle}`}
              style={{
                color: subColor,
                backgroundColor: prefs.subtitleStyle === 'boxed' ? subtitleCueBackground(subColor,Number(subBgOpacity)) : undefined,
                textShadow:subtitleCueEdges(true,subColor)[prefs.subtitleStyle],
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

function ViewingHistoryPreference() {
  const store = useStore()
  const toast = useToast()
  return (
    <Row title="Keep viewing history" hint="Powers Recently watched. Turning it off stops recording but keeps what is there.">
      <Switch checked={store.prefs.keepHistory} label="Keep viewing history" onChange={(keepHistory) => {
        if (!store.importPrefs({ keepHistory })) toast(store.prefs.keepHistory
          ? 'Could not pause viewing history. Recording remains on.'
          : 'Could not enable viewing history. Recording remains paused.')
      }} />
    </Row>
  )
}

function Section({ id }: { id: string }) {
  const store = useStore()
  const discoveryEnabled = useFeatureFlag('sourceDiscovery')
  const toast = useToast()
  const profileId = store.activeProfile?.id ?? 'default'
  const [bingeSettings, setBingeSettings] = useState(() => loadBingeSettings(profileId))
  const { prefs, setPref } = store
  const toggle = (key: BoolPref, title: string, hint?: string, pending?: boolean) => (
    <Row id={MEDIA_TOGGLE_SEARCH_IDS[key]} title={title} hint={hint} pending={pending}>
      <Switch checked={prefs[key]} onChange={(v) => setPref(key, v)} label={title} />
    </Row>
  )

  switch (id) {
    case 'appearance':
      return <AppearanceSection key={profileId} prefs={prefs} applyPrefs={store.importPrefs} profileId={profileId} />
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
          <Group title="Stream Headers & Identity" defaultOpen={false}>
            <Row id="set-user-agent-profile" title="User-Agent profile" hint="Select a client identity profile or enter a custom one for compatibility with strict stream hosts." htmlFor="stream-user-agent-profile">
              <select
                id="stream-user-agent-profile"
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
            <Row title="HTTP Referrer override" htmlFor="playback-http-referrer" hint="An optional Referrer for compatible playback requests. An explicit source setting takes precedence.">
              <input
                id="playback-http-referrer"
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
          <Row title="Preferred language" hint={AUDIO_LANGUAGE_DEPENDENCY} htmlFor="audio-lang">
            <select id="audio-lang" className="select" value={prefs.audioLanguage} onChange={(e) => setPref('audioLanguage', e.target.value)}>
              {['English', 'French', 'German', 'Spanish', 'Welsh', 'Original language'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </Row>
          {toggle('soundFeedback', 'Interface sounds', isSoundFeedbackAvailable()
            ? 'Plays short tones when changing channels, adding a channel to Favourites in the Guide or moving focus in TV mode. Turn it off to silence interface sounds.'
            : 'Interface sounds are unavailable in this session. Channel changes and focus still work, and your sound preference is kept.')}
          <Row id="set-interface-sound-level" title="Interface sound level" htmlFor="interface-sound-level"
            hint={!isSoundFeedbackAvailable() ? INTERFACE_LEVEL_UNAVAILABLE : prefs.soundFeedback ? 'Changes interface cues only, not programme or music volume.' : 'Turn on Interface sounds to adjust this level.'}>
            <input id="interface-sound-level" className="range" type="range" min={0} max={100} step={1}
              data-native-range-keys="true" aria-valuetext={`${prefs.interfaceSoundLevel}%`}
              disabled={!prefs.soundFeedback || !isSoundFeedbackAvailable()} value={prefs.interfaceSoundLevel}
              onChange={(event) => setPref('interfaceSoundLevel', Number(event.target.value))} />
            <output htmlFor="interface-sound-level" aria-hidden="true">{prefs.interfaceSoundLevel}%</output>
          </Row>
          <details>
            <summary>Levels by sound</summary>
            <p>Each supported cue can be quieter than the interface level, or silent at 0%. Programme and music volume are unchanged.</p>
            {interfaceSoundCategories.map(({ id, title }) => {
              const control = `interface-sound-${id}`
              const level = prefs.interfaceSoundCategories[id]
              return <Row key={id} id={`set-${control}`} title={`${title} sound level`} htmlFor={control}>
                <input id={control} className="range" type="range" min={0} max={100} step={1}
                  data-native-range-keys="true" aria-valuetext={`${level}%`}
                  disabled={!prefs.soundFeedback || !isSoundFeedbackAvailable()} value={level}
                  onChange={(event) => setPref('interfaceSoundCategories', {
                    ...prefs.interfaceSoundCategories, [id]: Number(event.target.value),
                  })} />
                <output htmlFor={control} aria-hidden="true">{level}%</output>
              </Row>
            })}
          </details>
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
            <ViewingHistoryPreference />
          </Group>
        </>
      )
    case 'epg':
      return (
        <>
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
        <Group title="Broadcast Hub">
          <Row id="set-broadcast-hub-layout" title="Broadcast Hub width" hint="Sets the maximum width of the expanded player overlay. It still fits smaller screens.">
            <Segmented label="Broadcast Hub width" value={prefs.broadcastHubSize} onChange={(value) => {
              if (!store.importPrefs({ broadcastHubSize: value })) toast('Could not save Broadcast Hub width')
            }} options={[{ value: 'compact', label: 'Compact' }, { value: 'standard', label: 'Standard' }, { value: 'wide', label: 'Wide' }]} />
          </Row>
          <Row title="Broadcast Hub position" hint="Aligns the player overlay on larger screens. On narrower screens it stays centred.">
            <Segmented label="Broadcast Hub position" value={prefs.broadcastHubPosition} onChange={(value) => {
              if (!store.importPrefs({ broadcastHubPosition: value })) toast('Could not save Broadcast Hub position')
            }} options={[{ value: 'start', label: 'Start' }, { value: 'center', label: 'Centre' }, { value: 'end', label: 'End' }]} />
          </Row>
          <Row title="Broadcast Hub spacing" hint="Changes spacing between listings without shrinking text or touch targets.">
            <Segmented label="Broadcast Hub spacing" value={prefs.broadcastHubDensity} onChange={(value) => {
              if (!store.importPrefs({ broadcastHubDensity: value })) toast('Could not save Broadcast Hub spacing')
            }} options={[{ value: 'compact', label: 'Compact' }, { value: 'standard', label: 'Standard' }, { value: 'comfortable', label: 'Roomy' }]} />
          </Row>
          <Row title="Channel banner timeout" hint="Applies only to the compact channel banner, not the expanded Hub or a pinned banner.">
            <Segmented label="Channel banner timeout" value={prefs.broadcastHubDismissMs} onChange={(value) => {
              if (!store.importPrefs({ broadcastHubDismissMs: value })) toast('Could not save channel banner timeout')
            }} options={[{ value: 3500, label: '3.5 sec' }, { value: 8000, label: '8 sec' }, { value: 0, label: 'Never' }]} />
          </Row>
          <Row title="Show extra programme information" hint="Show artwork, summaries and channel badges at a glance. Programme details and playback status stay available.">
            <Switch label="Show extra programme information" checked={prefs.broadcastHubShowExtras} onChange={(value) => {
              if (!store.importPrefs({ broadcastHubShowExtras: value })) toast('Could not save Broadcast Hub information')
            }} />
          </Row>
        </Group>
        </>
      )
    case 'sources':
      return (
        <Group title="Importing and refreshing">
          <Row title="Source discovery" hint="Browse the Sources directory. Importing source indexes requires the desktop app.">
            {discoveryEnabled
              ? <Link to="/sources?tab=discovery&amp;directory=1" className="text-link">Open Source Discovery</Link>
              : <span className="muted">Source Discovery is turned off.</span>}
          </Row>
          <Row title="Manage sources" hint="Add or manage your sources, find discovery tools when enabled, and review refresh and health information where available.">
            <Link to="/sources" className="text-link">Manage sources</Link>
          </Row>
          <Row id="set-refresh-sources" title="Automatic refresh schedule" hint="Kinora updates remote playlists and XMLTV guides in the background on this schedule.">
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
          <Row title="Last refresh attempt" hint="When Kinora last tried to refresh sources and guide data.">
            <span className="muted">{store.lastRefreshedAt ? new Date(store.lastRefreshedAt).toLocaleString() : 'Never'}</span>
          </Row>
          <Row title="Stream health & failures" hint="Kinora marks channels that fail playback with an offline status badge and provides retry buttons. Streams are never probed in the background.">
            <span className="muted">Monitored during playback</span>
          </Row>
          <Row title="Keeping sources" hint="Imported playlists and guides are saved on this device, including their addresses, which can contain private tokens. Guide programmes are kept there too, so they show offline. Stream addresses are never saved, so restored channels play again once their source refreshes.">
            <span className="muted">On this device</span>
          </Row>
          <Row title="Xtream provider failover & mirrors" hint="When an Xtream provider is configured, open Server Mirrors &amp; Failover on its card in Active Sources to manage backup servers and review failover.">
            <span className="muted">Per configured Xtream provider</span>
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
  const nativeDvr = inNativeShell()
  const editable = nativeDvr && store.dvrConfig != null

  const update = async (patch: Partial<typeof cfg>) => {
    if (!editable) return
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
        {!editable && (
          <p className="muted" role="status">
            {nativeDvr ? 'DVR configuration is not available yet. Disabled controls show the defaults.' : 'DVR configuration requires the Kinora desktop app. Disabled controls show the defaults.'}
          </p>
        )}
        <Row title="Storage directory" hint="Local directory where HLS recordings (.m3u8 and .ts segments) are saved.">
          <code style={{ fontSize: '0.82rem' }}>{cfg.storagePath}</code>
        </Row>
        {nativeDvr && (
          <Row title="Disk usage" hint="Space currently used by recordings and available free disk capacity.">
            {storage && store.dvrAvailability === 'available' ? (
              <span className="muted">
                {(storage.usedByRecordingsBytes / (1024 * 1024 * 1024)).toFixed(1)} GB used · {(storage.availableDiskBytes / (1024 * 1024 * 1024)).toFixed(1)} GB free
              </span>
            ) : <span className="muted" role="status">{store.dvrAvailability === 'checking' ? 'Checking storage space…' : 'Storage space unavailable'}</span>}
          </Row>
        )}
        <Row title="Maximum storage allocation" hint="Total disk space DVR recordings are allowed to use before cleanup runs." htmlFor="dvr-max-storage">
          <select
            id="dvr-max-storage"
            disabled={!editable}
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
            disabled={!editable}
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
            disabled={!editable}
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
            disabled={!editable}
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
            disabled={!editable}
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
            disabled={!editable}
            onChange={(v) => update({ autoDeleteUnprotected: v })}
            label="Auto-cleanup unprotected recordings"
          />
        </Row>
      </Group>

      <Group title="Live TV Timeshift">
        <Row title="Timeshift buffer window" hint="Maximum rewind window when a live stream exposes a server DVR or catch-up window. Local in-memory HLS back-buffer is capped at 30 seconds to stay within memory budgets." htmlFor="dvr-timeshift">
          <select
            id="dvr-timeshift"
            disabled={!editable}
            className="select"
            value={String(cfg.timeshiftBufferMins)}
            onChange={(e) => update({ timeshiftBufferMins: Number(e.target.value) })}
          >
            <option value="15">Up to 15 minutes (stream window)</option>
            <option value="30">Up to 30 minutes (stream window)</option>
            <option value="60">Up to 60 minutes (stream window)</option>
            <option value="120">Up to 120 minutes (stream window)</option>
          </select>
        </Row>
      </Group>
    </>
  )
}

function StorageSettingsSection() {
  const { storageSummary, storageStatus, libraries, scanAllLibraries, scanning, refreshStorage, chooseFolder } = useLocalMedia()
  const toast = useToast()
  const isNativeStorage = inNativeShell()
  const refreshInFlight = useRef(false)
  const [refreshingVolumes, setRefreshingVolumes] = useState(false)
  const currentStorageSummary = storageStatus === 'available' ? storageSummary : null
  const volumes = currentStorageSummary?.volumes ?? []
  const hasConfiguredFolders = libraries.some((library) => library.folders.length > 0)
  const canRefreshVolumes = isNativeStorage && (hasConfiguredFolders || volumes.length > 0 || storageStatus === 'unavailable')
  const refreshVolumes = async () => {
    if (refreshInFlight.current) return
    refreshInFlight.current = true
    setRefreshingVolumes(true)
    try {
      await refreshStorage()
    } finally {
      refreshInFlight.current = false
      setRefreshingVolumes(false)
    }
  }
  const pickerRequest = useRef<symbol | null>(null)
  const [pickerState, setPickerState] = useState<'idle' | 'opening' | 'failed'>('idle')
  useEffect(() => () => { pickerRequest.current = null }, [])
  const navigate = useNavigate()
  const isScanningAny = Object.values(scanning).some(Boolean)
  const hasSummary = Boolean(currentStorageSummary && currentStorageSummary.totalDiskBytes > 0)
  const totalFree = hasSummary && currentStorageSummary ? formatBytesHelper(currentStorageSummary.availableDiskBytes) : null
  const totalDisk = hasSummary && currentStorageSummary ? formatBytesHelper(currentStorageSummary.totalDiskBytes) : null
  const pctUsed = hasSummary && currentStorageSummary && Number.isFinite(currentStorageSummary.percentUsed) ? currentStorageSummary.percentUsed.toFixed(1) : null
  const handleAddFolder = async () => {
    if (!isNativeStorage || pickerRequest.current) return
    const request = Symbol()
    pickerRequest.current = request
    setPickerState('opening')
    try {
      const result = await chooseFolder(libraries[0]?.folders[0])
      if (pickerRequest.current !== request) return
      setPickerState('idle')
      if (result.status === 'selected') {
        navigate('/sources?section=local-folders&addFolder=1', { state: { selectedFolder: result.path } })
      } else if (result.status === 'unsupported') {
        navigate('/sources?section=local-folders&addFolder=1')
      }
    } catch {
      if (pickerRequest.current === request) setPickerState('failed')
    } finally {
      if (pickerRequest.current === request) pickerRequest.current = null
    }
  }

  return (
    <>
      <Group title="Local Media Libraries">
        <Row title="Configured media folders" hint="Choose the folders Kinora should scan for your movies and series." id="set-local-folders">
          <div className="settings-local-folders">
            {!isNativeStorage && <p className="muted" role="note">Connecting and scanning folders requires the Kinora desktop app. Saved folder paths are available here for reference.</p>}
            {libraries.length ? (
              <ul className="settings-local-folder-list" aria-label="Configured media folders">
                {libraries.flatMap((library) => library.folders.length
                  ? library.folders.map((folder, index) => (
                    <li key={`${library.id}:${index}`} className={isNativeStorage ? "settings-local-folder settings-local-folder--openable" : "settings-local-folder"}>
                      <div className="settings-local-folder-location">
                        <strong>{library.name}</strong>
                        <code className="settings-local-folder-path" title={folder}>{folder}</code>
                      </div>
                      {isNativeStorage && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          aria-label={`Open ${folder} in file manager`}
                          onClick={async () => {
                            if (!await openLocalMediaFolder(folder)) toast('This media folder is no longer available.')
                          }}
                        >Open folder</button>
                      )}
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
              {isNativeStorage && <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="settings-add-media-folder"
                  aria-disabled={pickerState === 'opening' || undefined}
                  aria-describedby={pickerState === 'failed' ? 'settings-folder-picker-error' : undefined}
                  onClick={() => void handleAddFolder()}
                >
                  <Icon name="folder" size={14} /> {pickerState === 'opening' ? 'Opening folder picker…' : 'Add folder'}
                </button>
                <Link to="/sources?section=local-folders&addFolder=1" className="btn btn-ghost btn-sm">
                  Enter path manually
                </Link>
              </>}
              <Link to="/sources?section=local-folders" className="btn btn-ghost btn-sm">
                {isNativeStorage ? 'Manage folders' : 'View local media'}
              </Link>
            </div>
            {pickerState === 'failed' && (
              <p role="alert" className="field-error" id="settings-folder-picker-error">
                Could not open the folder picker. Try again or enter the path manually.
              </p>
            )}
          </div>
        </Row>
        {isNativeStorage && <Row title="Scan Library" hint="Recursively rescan all connected folders for newly added or renamed files.">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void scanAllLibraries()}
            disabled={isScanningAny || libraries.length === 0}
          >
            <Icon name={isScanningAny ? 'refresh' : 'search'} size={14} className={isScanningAny ? 'spin' : ''} />
            {isScanningAny ? 'Scanning Folders...' : 'Rescan All Folders'}
          </button>
        </Row>}
      </Group>
      <Group title="Storage Capacity & Media Volumes">
        <Row title="Total Capacity" hint="Combined capacity of volumes used by configured media libraries.">
          <span className="muted">
            {hasSummary && totalFree && totalDisk && pctUsed
              ? `${totalFree} free of ${totalDisk} (${pctUsed}% used)`
              : !inNativeShell()
                ? 'Available in the desktop app'
                : storageStatus === 'unavailable'
                  ? 'Storage capacity is unavailable. Retry to check.'
                  : storageStatus === 'checking'
                    ? 'Checking storage capacity…'
                : libraries.length
                  ? 'Capacity is unavailable for the configured folders'
                  : 'Add a media folder to see its storage capacity'}
          </span>
        </Row>
        <Row title="Media Indexed by Kinora" hint="Total bytes of personal movies and episodes currently indexed.">
          <span className="muted">{!isNativeStorage ? 'Available in the desktop app' : storageStatus === 'unavailable' ? 'Media index is unavailable. Retry to check.' : storageStatus === 'checking' ? 'Checking media index…' : currentStorageSummary && (currentStorageSummary.mediaIndexedBytes > 0 || currentStorageSummary.mediaItemCount > 0) ? `${formatBytesHelper(currentStorageSummary.mediaIndexedBytes)} (${currentStorageSummary.mediaItemCount} titles)` : 'No local files indexed yet'}</span>
        </Row>
        <Row title="Storage volumes" hint="Filesystems used by your configured media folders. Paths identify mount points, not individual folders.">
          {volumes.length || canRefreshVolumes || storageStatus === 'checking' ? (
            <div className="settings-media-volumes">
              {!volumes.length && <span className="muted" role="status">{storageStatus === 'unavailable' ? 'Storage status unavailable. Retry to check volumes.' : storageStatus === 'checking' ? 'Checking storage volumes…' : 'No configured media folder is currently available.'}</span>}
              {volumes.map((vol) => (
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
              {canRefreshVolumes && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm settings-media-refresh"
                  aria-disabled={refreshingVolumes || undefined}
                  onClick={() => void refreshVolumes()}
                >
                  <Icon name="refresh" size={14} /> {refreshingVolumes ? 'Refreshing volumes…' : storageStatus === 'unavailable' ? 'Retry storage check' : 'Refresh volumes'}
                </button>
              )}
            </div>
          ) : <span className="muted">{hasConfiguredFolders ? 'Available in the desktop app' : 'No media folders configured yet.'}</span>}
        </Row>
      </Group>

      <Group title="Personal Artwork Library">
        <Row id="set-personal-artwork-library" title="Custom Artwork" hint="Manage user-assigned channel logos, movie posters, backdrops, and episode stills.">
          <Link to="/library?tab=artwork" className="btn btn-secondary btn-sm">
            <Icon name="palette" size={14} />
            Manage Artwork Library
          </Link>
        </Row>
      </Group>

    </>
  )
}

function MetadataSection() {
  return (
    <Group title="Metadata & Art">
      <Row id="set-enable-tmdb-metadata" title="Metadata and subtitle providers"
        hint="Manage provider availability, credentials, artwork enrichment and the offline cache from the Sources manager. Metadata providers do not supply playable films or channels.">
        <Link className="btn btn-secondary btn-small" to="/sources?section=metadata">
          <Icon name="sources" size={15} /> Manage metadata providers in Sources
        </Link>
      </Row>
    </Group>
  )
}

function ProfilesSection() {
  const { profiles, activeProfile, switchProfileWithPin, unlockProfile, addProfile, updateProfile, deleteProfile, parentalPin, setParentalPin } = useProfiles()
  const toast = useToast()
  const [newOpen, setNewOpen] = useState(false)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [profileDraftError, setProfileDraftError] = useState('')
  const profileDraftSaved = useRef(false)
  const draftTicket = useRef<symbol | null>(null)
  const switchTicket = useRef<symbol | null>(null)
  useEffect(() => () => { draftTicket.current = null; switchTicket.current = null }, [])
  const closeDraft = () => {
    draftTicket.current = null
    setNewOpen(false)
    setEditingProfileId(null)
  }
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
  const [pinErrorField,setPinErrorField]=useState<'new'|'confirm'|null>(null)
  const [pinSwitchPending,setPinSwitchPending]=useState(false)
  const [pinEditPending,setPinEditPending]=useState(false)
  const pinSwitchRequest=useRef<symbol|null>(null)
  const pinEditRequest=useRef<symbol|null>(null)
  const cancelPinSwitch=()=>{
    pinSwitchRequest.current=null;setPinSwitchPending(false);setPinSwitchTarget(null);setPinSwitchInput('');setPinSwitchError('')
  }
  const cancelPinEdit=()=>{
    pinEditRequest.current=null;setPinEditPending(false);setPinDialogOpen(false)
    setCurrentPinInput('');setNewPinInput('');setConfirmPinInput('');setPinError('');setPinErrorField(null)
  }
  useEffect(()=>()=>{pinSwitchRequest.current=null;pinEditRequest.current=null},[])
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const draftName = name.trim()
    if (!draftName || profileDraftSaved.current) return
    profileDraftSaved.current = true
    const ticket = draftTicket.current = Symbol()
    const current = () => draftTicket.current === ticket
    setProfileDraftError('')
    try {
      if (editingProfileId) {
        const pending = updateProfile(editingProfileId, { name: draftName, isKids, avatarColor: color, avatarIcon: icon }, current)
        if (pending) await pending
        if (!current()) return
      } else {
        addProfile(draftName, isKids, color, icon)
      }
    } catch(error) {
      if (!current()) return
      profileDraftSaved.current = false
      setProfileDraftError(error instanceof ProfilePermissionError?error.message:'Could not save this profile. Your changes are still here. Try again.')
      return
    }
    toast(editingProfileId ? `Updated profile “${draftName}”` : `Created profile “${draftName}”`)
    setEditingProfileId(null)
    setName('')
    setIsKids(false)
    setNewOpen(false)
  }

  const handleRequestSwitch = async (target: { id: string; name: string; isKids: boolean }) => {
    const ticket = switchTicket.current = Symbol()
    const current = () => switchTicket.current === ticket
    const request = switchProfileWithPin(target.id)
    const result = request.requiresRetirement ? await unlockProfile(target.id, '', current) : request
    if (!current()) return
    switchTicket.current = null
    if (result.requiresPin) {
      setPinSwitchTarget({ id: target.id, name: target.name })
      setPinSwitchInput('')
      setPinSwitchError(result.error ?? '')
      return
    }
    if (!result.success) {
      toast(result.error ?? 'Could not switch profiles')
      return
    }
    toast(`Switched to profile “${target.name}”`)
  }

  const handlePinSwitchSubmit=async(e:React.FormEvent)=>{
    e.preventDefault()
    if(!pinSwitchTarget||pinSwitchRequest.current)return
    const ticket=Symbol(),target=pinSwitchTarget
    pinSwitchRequest.current=ticket
    setPinSwitchPending(true);setPinSwitchError('')
    const current=()=>pinSwitchRequest.current===ticket
    try{
      const result=await unlockProfile(target.id,pinSwitchInput,current)
      if(!current())return
      if(!result.success){setPinSwitchError(result.error??'Incorrect PIN.');return}
      toast(`Switched to profile “${target.name}”`)
      cancelPinSwitch()
    }finally{
      if(current()){pinSwitchRequest.current=null;setPinSwitchPending(false)}
    }
  }

  const handlePinSubmit=async(e:React.FormEvent)=>{
    e.preventDefault()
    if(pinEditRequest.current)return
    setPinError('');setPinErrorField(null)
    if(pinMode!=='remove'&&!/^\d{4}$/.test(newPinInput)){
      setPinErrorField('new');setPinError('PIN must be exactly 4 digits.');return
    }
    if(pinMode==='set'&&newPinInput!==confirmPinInput){
      setPinErrorField('confirm');setPinError('PIN confirmation does not match.');return
    }
    const ticket=Symbol()
    pinEditRequest.current=ticket
    setPinEditPending(true)
    const current=()=>pinEditRequest.current===ticket
    try{
      const result=await setParentalPin(pinMode==='remove'?null:newPinInput,pinMode==='set'?undefined:currentPinInput,current)
      if(!current())return
      if(!result.success){setPinError(result.error??'Could not save the parental PIN.');return}
      toast(pinMode==='set'?'Parental PIN activated':pinMode==='change'?'Parental PIN updated':'Parental PIN removed')
      cancelPinEdit()
    }finally{
      if(current()){pinEditRequest.current=null;setPinEditPending(false)}
    }
  }

  const colors = [
    ['Red', '#e50914'], ['Blue', '#3b82f6'], ['Green', '#10b981'],
    ['Amber', '#f59e0b'], ['Cyan', '#06b6d4'], ['Pink', '#ec4899'],
  ] as const
  const icons: IconName[] = ['user', 'heart', 'star', 'sparkles', 'tv', 'film', 'gaming', 'music']

  return (
    <>
      <Group title="Household profiles">
        {profiles.map((p) => {
          const isActive = p.id === activeProfile.id
          return (
            <Row
              key={p.id}
              recordKind="household-profile"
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
                    profileDraftSaved.current = false
                    setProfileDraftError('')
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
              profileDraftSaved.current = false
              setProfileDraftError('')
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
          hint={parentalPin ? 'Household PIN protection is configured for switching from a Kids profile to an adult profile. Individual profile PINs and Kids content restrictions are separate.' : 'No household PIN configured. Individual profile PINs and Kids content restrictions still apply.'}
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
        onClose={cancelPinEdit}
        title={pinMode === 'set' ? 'Set Parental PIN' : pinMode === 'change' ? 'Change Parental PIN' : 'Remove Parental PIN'}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={cancelPinEdit}>Cancel</button>
            <button type="submit" form="parental-pin-form" className="btn btn-primary" disabled={pinEditPending||lockoutSecs > 0}>
              {pinEditPending?'Verifying…':pinMode === 'set' ? 'Activate PIN' : pinMode === 'change' ? 'Update PIN' : 'Remove PIN'}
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
              data-dialog-initial-focus
              disabled={pinEditPending||lockoutSecs > 0}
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
                disabled={pinEditPending}
                error={pinErrorField==='new'?pinError:undefined}
                onChange={(e) => {
                  setNewPinInput(e.target.value.replace(/\D/g, ''))
                  if(pinErrorField){setPinErrorField(null);setPinError('')}
                }}
                placeholder="••••"
                required
                data-dialog-initial-focus={pinMode === 'set' ? true : undefined}
                startIcon="lock"
              />

              {pinMode === 'set' && (
                <Input
                  type="password"
                  label="Confirm PIN"
                  maxLength={4}
                  inputMode="numeric"
                  value={confirmPinInput}
                  disabled={pinEditPending}
                  error={pinErrorField==='confirm'?pinError:undefined}
                  onChange={(e) => {
                    setConfirmPinInput(e.target.value.replace(/\D/g, ''))
                    if(pinErrorField==='confirm'){setPinErrorField(null);setPinError('')}
                  }}
                  placeholder="••••"
                  required
                  startIcon="lock"
                />
              )}
            </>
          )}

          {pinError && !pinErrorField && (
            <p className="field-error" role="alert" style={{ color: 'var(--bad)', fontSize: 13, margin: 0, fontWeight: 500 }}>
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
        onClose={closeDraft}
        title={editingProfileId ? 'Edit household profile' : 'Add household profile'}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={closeDraft}>Cancel</button>
            <button type="submit" form="new-profile-form" className="btn btn-primary">
              {editingProfileId ? 'Save changes' : 'Create profile'}
            </button>
          </>
        }
      >
        <form id="new-profile-form" onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {profileDraftError && <p role="alert" className="field-error">{profileDraftError}</p>}
          <label className="field">
            <span>Profile name</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex or Kids"
              maxLength={24}
              required
              data-dialog-initial-focus
            />
          </label>
          <div className="field">
            <span>Avatar icon</span>
            <div role="group" aria-label="Avatar icon" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {icons.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  className={`icon-btn ${icon === ic ? 'ringed' : ''}`}
                  onClick={() => setIcon(ic)}
                  aria-label={`Avatar icon: ${ic}`}
                  aria-pressed={icon === ic}
                  style={{ minWidth: 44, minHeight: 44, border: icon === ic ? '2px solid var(--accent)' : '1px solid var(--line)' }}
                >
                  <Icon name={ic} size={18} />
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Avatar colour</span>
            <div role="group" aria-label="Avatar colour" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {colors.map(([label, c]) => (
                <button
                  key={c}
                  type="button"
                  className="icon-btn"
                  aria-label={`Avatar colour: ${label}`}
                  aria-pressed={color === c}
                  style={{ minWidth: 44, minHeight: 44, display: 'grid', placeItems: 'center' }}
                  onClick={() => setColor(c)}
                >
                  <span aria-hidden="true" style={{ width: 25, height: 25, borderRadius: '50%', background: c,
                    border: color === c ? '2px solid var(--text)' : '2px solid transparent' }} />
                </button>
              ))}
            </div>
          </div>
          <label className="settings-checkbox-target" style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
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
                }).catch(error=>toast(error instanceof ProfilePermissionError?error.message:`Could not delete profile “${target.name}” or its saved data`))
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
        onClose={cancelPinSwitch}
        title={`Unlock to switch to ${pinSwitchTarget?.name ?? 'profile'}`}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={cancelPinSwitch}>Cancel</button>
            <button type="submit" form="pin-switch-form" className="btn btn-primary" disabled={pinSwitchPending||pinSwitchInput.length !== 4}>{pinSwitchPending?'Verifying…':'Unlock & Switch'}</button>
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
              disabled={pinSwitchPending}
              onChange={(e) => { setPinSwitchInput(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinSwitchError('') }}
              data-dialog-initial-focus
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
  const canResumeSetup = store.setupStatus === 'paused' || store.setupStatus === 'deferred' || store.setupStatus === 'in_progress'
  const needsSetupRecovery = store.setupStatus === 'recovery_required'
  const navigate = useNavigate()
  const toast = useToast()
  const [confirm, setConfirm] = useState<null | {
    title: string; body: string; action: string
    run: () => void | boolean | 'saved' | 'refused' | 'uncertain' | Promise<void>
    preferenceResetProfileId?: string
  }>(null)
  const [preferenceResetError, setPreferenceResetError] = useState('')
  const importFileInput = useRef<HTMLInputElement>(null)
  const portableImportFileInput = useRef<HTMLInputElement>(null)
  const currentBackupReader = useRef<FileReader | null>(null)
  const backupProfileId = store.activeProfile.id
  const {getProfileOwnershipSnapshot,acquireProfileRestoreLease,acquireFactoryResetLease,authorizeFactoryResetErase,completeFactoryReset,abortFactoryReset,isKidsMode:householdKidsMode}=useProfiles()
  const nativeFactoryResetUnavailable=!isLocalOnlyFactoryResetSupported()
  const factoryResetLibraryUnavailable = nativeFactoryResetUnavailable || householdKidsMode || store.realLibraryAccess === 'unavailable' || store.libraryAccess === 'unavailable'
  const backupOwnerEpoch=getProfileOwnershipSnapshot()?.epoch??null
  const latestBackupStore=useRef(store)
  latestBackupStore.current=store
  const backupOwnerStorageKeys=['kinora.active_profile.v1','kinora.profiles.v1','kinora.parental_pin_secure.v1','kinora.parental_pin.v1'] as const
  const [cacheStatus, setCacheStatus] = useState('Offline cache size not measured.')
  const [cacheBusy, setCacheBusy] = useState(false)
  const cacheRequest = useRef<object | null>(null)
  useEffect(() => () => { cacheRequest.current = null }, [])
  const [params] = useSearchParams()
  const restoreRequested = params.get('restore') === 'encrypted'
  const [encModalMode, setEncModalMode] = useState<'export' | 'restore' | null>(() => restoreRequested ? 'restore' : null)
  const restoreTriggerRef = useRef<HTMLButtonElement>(null)
  const [remoteModalOpen, setRemoteModalOpen] = useState(false)
  const [traktModalOpen, setTraktModalOpen] = useState(false)
  const supportsRemoteModes = inNativeShell()
  const [platformMode, setPlatformModeState] = useState<PlatformMode>('standalone')
  const [platformRead, setPlatformRead] = useState<'pending'|'confirmed'|'unavailable'>(supportsRemoteModes ? 'pending' : 'confirmed')
  const [platformReadVersion, setPlatformReadVersion] = useState(0)
  // A read belongs to this mounted settings owner and explicit retry version.
  // StrictMode replays the effect's subscription, not a second native read.
  const platformReadReceipt = useRef<{version:number;native:boolean;promise:ReturnType<typeof getPlatformMode>}|null>(null)
  const clientSync = useClientSync()
  const [serverTargetUrl, setServerTargetUrl] = useState(clientSync.serverUrl || '')
  const [serverTargetPin, setServerTargetPin] = useState('')
  const [serverTargetFingerprint, setServerTargetFingerprint] = useState(clientSync.tlsFingerprint || '')
  useLayoutEffect(() => { setServerTargetPin('') }, [backupProfileId, householdKidsMode])
  const captureScanOwner = useProfileFeedbackOwner()
  const serverScan = useRef<{ edited: boolean } | null>(null)
  const [scanningServers, setScanningServers] = useState(false)
  const [scanResult, setScanResult] = useState('')
  useLayoutEffect(() => {
    setScanningServers(false)
    setScanResult('')
    return () => { serverScan.current = null }
  }, [backupProfileId, backupOwnerEpoch, platformMode, platformRead, supportsRemoteModes])
  const pairingEdited = () => {
    if (serverScan.current) serverScan.current.edited = true
    else setScanResult('')
  }
  const scanServers = async () => {
    const current = captureScanOwner()
    if (!supportsRemoteModes || platformMode !== 'client' || platformRead !== 'confirmed' ||
      serverScan.current || clientSync.status === 'connecting' || !current()) return
    const request = { edited: false }
    serverScan.current = request
    setScanningServers(true)
    setScanResult('Scanning local network for Kinora servers...')
    try {
      const [server] = await discoverKinoraServers(2)
      if (serverScan.current !== request || !current()) return
      if (!server) {
        setScanResult('No Kinora servers detected on this scan. Check the network or enter the address manually.')
      } else if (request.edited) {
        setScanResult('A server was detected. Kinora kept your edits. Scan again to use a discovered address.')
      } else {
        const host = server.ip.includes(':') ? `[${server.ip}]` : server.ip
        setServerTargetUrl(`https://${host}:${server.port}`)
        setServerTargetFingerprint('')
        setServerTargetPin('')
        setScanResult('Server address detected. Verify the fingerprint on the server before entering its PIN.')
      }
    } catch {
      if (serverScan.current === request && current()) setScanResult('Kinora server discovery could not be confirmed. Check the network and try again.')
    } finally {
      if (serverScan.current === request) {
        serverScan.current = null
        setScanningServers(false)
        if (!current()) setScanResult('')
      }
    }
  }
  const voiceControl = useVoiceAndAgentControl()
  const [testAgentCommand, setTestAgentCommand] = useState('')
  useLayoutEffect(()=>setTestAgentCommand(''),[backupProfileId,backupOwnerEpoch])
  const agentTransportIssue = externalAgentTransportIssue(voiceControl.config.providerKind)

  useEffect(() => {
    let active = true
    const prior=platformReadReceipt.current
    const request=prior&&prior.version===platformReadVersion&&prior.native===supportsRemoteModes
      ? prior : {version:platformReadVersion,native:supportsRemoteModes,promise:getPlatformMode(supportsRemoteModes,'settings')}
    platformReadReceipt.current=request
    request.promise.then((info) => {
      if (!active) return
      if (info && ['standalone','server','client'].includes(info.mode)) {
        setPlatformModeState(info.mode)
        if (info.serverUrl) setServerTargetUrl((prev) => prev || info.serverUrl || '')
        setPlatformRead('confirmed')
      } else if (supportsRemoteModes) {
        // A local preference is not a receipt from an unavailable native
        // operating mode. Do not mount pairing controls for that old value.
        setPlatformRead('unavailable')
      } else {
        setPlatformModeState('standalone')
        setPlatformRead('confirmed')
      }
    }).catch(() => {
      if (active) setPlatformRead(supportsRemoteModes ? 'unavailable' : 'confirmed')
    })
    return () => {
      active = false
    }
  }, [platformReadVersion, supportsRemoteModes])

  useLayoutEffect(() => () => {
    const reader = currentBackupReader.current
    currentBackupReader.current = null
    if (reader && reader.readyState === FileReader.LOADING) reader.abort()
  }, [backupProfileId,backupOwnerEpoch])

  const exportData = () => {
    const store = latestBackupStore.current
    const backupLibrary=store.readOwnedLibraryForBackup()
    if (store.activeProfile.id !== backupProfileId || !backupLibrary) {
      toast('The current library is unavailable. No backup was downloaded. Retry access before exporting.')
      return
    }
    try {
      const prefs: Partial<Prefs> = { ...store.prefs }
      delete prefs.customReferrer
      delete prefs.customUserAgent
      const backup = {
        app: 'Kinora',
        version: 1,
        exportedAt: new Date().toISOString(),
        prefs,
        library: backupLibrary,
        userPreferences: store.userPreferences?.preferences,
        personalMedia: store.mediaLibrary.exportPortablePersonalLibrary(),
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

  const [diagnosticPreview, setDiagnosticPreview] = useState<{ profileId: string; text: string } | null>(null)
  const diagnosticRequest = useRef(0)
  const [diagnosticPendingProfile, setDiagnosticPendingProfile] = useState<string | null>(null)
  const diagnosticsProfile = store.activeProfile.id
  const diagnosticProfileRef = useRef(diagnosticsProfile)
  diagnosticProfileRef.current = diagnosticsProfile
  useEffect(() => {
    setDiagnosticPendingProfile(null)
    setDiagnosticPreview(null)
    return () => { diagnosticRequest.current += 1 }
  }, [diagnosticsProfile])
  const closeDiagnosticPreview = () => {
    diagnosticRequest.current += 1
    setDiagnosticPreview(null)
  }

  const reviewDiagnostics = async () => {
    if (diagnosticPendingProfile === diagnosticsProfile) return
    const request = ++diagnosticRequest.current
    setDiagnosticPendingProfile(diagnosticsProfile)
    const sourceCounts = {
      playlists: store.playlists.length,
      channels: store.channels.length,
      guides: store.guides.length,
      manualMappings: store.mappings?.length ?? 0,
    }
    const display = {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      pixelRatio: window.devicePixelRatio,
      reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      colourScheme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    }
    let appInfo: Awaited<ReturnType<typeof getAppInfo>> = null
    let deadline: ReturnType<typeof setTimeout> | undefined
    try {
      appInfo = await Promise.race([
        getAppInfo(),
        new Promise<null>((resolve) => { deadline = setTimeout(() => resolve(null), 2500) }),
      ])
    } catch { /* Browser preview or unavailable native metadata. */ }
    finally { clearTimeout(deadline) }
    if (request !== diagnosticRequest.current || diagnosticProfileRef.current !== diagnosticsProfile) return
    setDiagnosticPendingProfile(null)
    const safeValue = (value: unknown, permitted: RegExp) =>
      typeof value === 'string' && permitted.test(value) ? value : 'unknown'
    const ver = safeValue(appInfo?.version, /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[a-z0-9.]{1,24})?$/i)
    const report = {
      generatedAt: new Date().toISOString(),
      app: {
        name: 'Kinora',
        version: ver === 'unknown' ? APP_VERSION : ver,
        buildProfile: safeValue(appInfo?.profile, /^(debug|release|development|production|staging)$/i),
        targetOs: safeValue(appInfo?.os, /^(android|linux|windows|macos|ios|freebsd)$/i),
        targetArch: safeValue(appInfo?.arch, /^(x86|x86_64|arm|aarch64|arm64|riscv64)$/i),
        commitShortId: safeValue(appInfo?.commitHash, /^[0-9a-f]{8}$/i),
      },
      display,
      sourceCounts,
    }
    setDiagnosticPreview({ profileId: diagnosticsProfile, text: JSON.stringify(report, null, 2) })
  }

  const downloadDiagnosticPreview = () => {
    if (!diagnosticPreview || diagnosticPreview.profileId !== diagnosticsProfile) return
    let url: string | null = null
    try {
      url = URL.createObjectURL(new Blob([diagnosticPreview.text], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'kinora-diagnostics-' + new Date().toISOString().slice(0, 10) + '.json'
      a.click()
      toast('Diagnostic report downloaded')
      closeDiagnosticPreview()
    } catch {
      toast('Could not download the diagnostic report')
    } finally {
      const downloadUrl = url
      if (downloadUrl) window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0)
    }
  }

  // Both plaintext backup choosers share a single read owner. Older or
  // another-profile reads cannot write even if they finish after a new read.
  const readOwnedBackupFile=(file:File,consume:(text:string)=>void)=>{
    const originatingPath=window.location.pathname
    const originatingProfileId=backupProfileId
    const originatingEpoch=getProfileOwnershipSnapshot()
    let durable:(string|null)[]
    try{
      durable=backupOwnerStorageKeys.map(key=>localStorage.getItem(key))
      if(originatingEpoch&&(originatingEpoch.profileId!==originatingProfileId||durable[0]!==originatingProfileId))throw Error('Stale profile')
    }catch{toast('Could not verify the current backup profile. Reopen Settings and try again.');return}
    const reader=new FileReader()
    const previousReader=currentBackupReader.current
    currentBackupReader.current=reader
    if(previousReader&&previousReader.readyState===FileReader.LOADING)previousReader.abort()
    const finishRead=()=>{
      if(currentBackupReader.current!==reader)return false
      currentBackupReader.current=null
      // History can change before the previous lazy route unmounts.
      if(window.location.pathname!==originatingPath||latestBackupStore.current.activeProfile.id!==originatingProfileId)return false
      const currentEpoch=getProfileOwnershipSnapshot()
      if(currentEpoch?.profileId!==originatingEpoch?.profileId||currentEpoch?.epoch!==originatingEpoch?.epoch)return false
      try{return backupOwnerStorageKeys.every((key,index)=>localStorage.getItem(key)===durable[index])}
      catch{return false}
    }
    reader.onload=(event)=>{
      if(!finishRead())return
      const text=event.target?.result
      if(typeof text!=='string'){toast('Could not read the selected backup file. Try again.');return}
      consume(text)
    }
    reader.onerror=()=>{if(finishRead())toast('Could not read the selected backup file. Try again.')}
    reader.onabort=()=>{if(finishRead())toast('Backup file reading was cancelled. Select the file and try again.')}
    try{reader.readAsText(file)}catch{if(finishRead())toast('Could not read the selected backup file. Try again.')}
  }

  const handleImportFile=(file:File)=>readOwnedBackupFile(file,text=>{
      const store=latestBackupStore.current
      let parsed: unknown
      try {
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
      if (backup.userPreferences != null && (!isRecord(backup.userPreferences) || backup.userPreferences.version !== 1)) {
        toast('Invalid backup file: user preferences section')
        return
      }
      if ((backup.prefs != null && !isRecord(backup.prefs)) || (backup.library != null && !isRecord(backup.library)) || (backup.personalMedia != null && typeof backup.personalMedia !== 'string')) {
        toast('Invalid backup file: data section')
        return
      }

      const lease=acquireProfileRestoreLease(getProfileOwnershipSnapshot())
      if(!lease){toast('Another backup or profile operation is active. No backup changes were made.');return}
      try{
      const backupLibrary=isRecord(backup.library)?store.readOwnedLibraryForRestore(lease):null
      if (isRecord(backup.library) && !backupLibrary) {
        toast('The current library is unavailable. No backup changes were made. Retry access before restoring.')
        return
      }
      const libraryResult = isRecord(backup.library) ? mergeLibraryBackup(backup.library, backupLibrary!) : { ok: true, library: null } as const
      if (!libraryResult.ok) {
        toast('Invalid backup file: library section')
        return
      }
      const prefs = isRecord(backup.prefs)
        ? Object.fromEntries(Object.entries(backup.prefs).filter(([key]) => Object.hasOwn(defaultPrefs, key)))
        : {}
      const hasPrefs = Object.keys(prefs).length > 0
      const hasUserPreferences = isRecord(backup.userPreferences) && Object.keys(backup.userPreferences).some((key) => key !== 'version')
      if (!hasUserPreferences && !hasPrefs && !libraryResult.library && !backup.personalMedia) {
        toast('Invalid backup file: no supported data to restore')
        return
      }

      const previous = { prefs: store.prefs }
      const preferenceReceipt = hasUserPreferences ? store.userPreferences.preparePreferenceRestore(backup.userPreferences,lease.preferenceWriteLease) : null
      if (hasUserPreferences && !preferenceReceipt) { toast('Current user preferences could not be admitted. No backup changes were made.'); return }
      let priorLibraryRaw:string|null=null
      let writtenLibraryRaw:string|null=null
      if(libraryResult.library){
        try{
          priorLibraryRaw=store.readBackupLibraryReceipt(lease)
          if(priorLibraryRaw===null)throw Error('No confirmed prior library')
        }catch{toast('The current library is unavailable. No backup changes were made. Retry access before restoring.');return}
      }
      const restored: ('userPreferences' | 'prefs' | 'library')[] = []
      let failure = ''
      try {
        if (hasUserPreferences) {
          // Track intent before attempting the write: false may mean durable but unconfirmed.
          restored.push('userPreferences')
          if (!preferenceReceipt || !store.userPreferences.applyPreparedPreferenceRestore(preferenceReceipt)) throw new Error('User preference restoration could not be confirmed.')
        }
        if (hasPrefs) {
          if (!store.importPrefs(prefs,lease)) throw new Error('Could not restore settings to this profile. Check storage and try again.')
          restored.push('prefs')
        }
        if (libraryResult.library) {
          // Record intended bytes before the checked write, including a
          // refusal after mutation or loss of readback. Roll back only exact
          // expected bytes (or a no-op already showing the prior receipt).
          writtenLibraryRaw=JSON.stringify(libraryResult.library)
          restored.push('library')
          if (!store.importLibrary(libraryResult.library,lease)) throw new Error('Could not restore the library to this profile. Check storage and try again.')
          if(store.readBackupLibraryReceipt(lease)!==writtenLibraryRaw)throw Error('Could not verify restored library')
        }
        if (preferenceReceipt && !store.userPreferences.publishPreparedPreferenceRestore(preferenceReceipt)) throw Error('User preference restoration could not be verified.')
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
            ? Boolean(preferenceReceipt && store.userPreferences.recoverPreparedPreferenceRestore(preferenceReceipt))
            : section === 'prefs'
              ? store.importPrefs(previous.prefs,lease)
              : priorLibraryRaw!==null&&writtenLibraryRaw!==null&&store.restoreBackupLibraryReceipt(priorLibraryRaw,writtenLibraryRaw,lease)
          if (!succeeded) rollbackSucceeded = false
        } catch {
          rollbackSucceeded = false
        }
      }
      toast(rollbackSucceeded ? failure : `${failure} Earlier data could not all be restored; retry from your backup.`)
      }finally{lease.release()}
  })

  const ask = (title: string, body: string, action: string, run: () => void | Promise<void>) => setConfirm({ title, body, action, run })

  return (
    <>
      <Group title="Your data">
        <Row title="Export a backup" hint="Save preferences, library activity and saved media choices as JSON. Source connections, playback headers and source notes are not included.">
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
          <button type="button" ref={restoreTriggerRef} className="btn btn-ghost btn-small" onClick={() => setEncModalMode('restore')}>
            <Icon name="shield" size={16} />Restore Encrypted
          </button>
        </Row>
        <Row title="Clear viewing history" hint={store.libraryAccess === 'unavailable' ? 'Viewing history is unavailable while this library cannot be read.' : `${store.library.history.length} items and this profile’s local resume points.`}>
          <button type="button" className="btn btn-ghost btn-small" disabled={store.libraryAccess === 'unavailable'} onClick={() => ask('Clear viewing history?', 'Recently watched and resume points saved on this device for this profile are removed. Favourites, watchlist, collections and server records stay.', 'Clear history', () => { if (!store.clearHistory()) throw new Error('Viewing history was not cleared') })}>Clear</button>
        </Row>
        <Row title="Diagnostic report" hint="Review the app build, display and source counts before saving a local report.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void reviewDiagnostics()}
            aria-disabled={diagnosticPendingProfile === diagnosticsProfile} aria-busy={diagnosticPendingProfile === diagnosticsProfile}>
            <Icon name="activity" size={16} />{diagnosticPendingProfile === diagnosticsProfile ? 'Preparing report…' : 'Review report'}
          </button>
        </Row>
      </Group>

      {platformRead === 'pending' && (
        <p className="muted" role="status" tabIndex={-1} data-preserve-route-focus data-deferred-reveal-wait-owner data-settings-awaiting="set-server-connection settings-server-address settings-server-pin settings-server-fingerprint">Reading current platform mode…</p>
      )}
      <Group title="Server, Companion & Sync Architecture" deferredRevealIds={['set-server-connection','settings-server-address','settings-server-pin','settings-server-fingerprint']}>
        <Row title="Platform Operating Mode" hint={supportsRemoteModes
            ? platformRead === 'unavailable' ? 'Current native operating mode is unavailable. Retry before changing modes or pairing.'
              : 'Configure whether Kinora operates independently, acts as a home server, or connects to an existing server.'
            : 'Kinora works independently in this browser. Server and client modes require the Kinora desktop app.'}>
          <div style={{ display: 'flex', gap: '8px' }}>
            {(['standalone', 'server', 'client'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn ${platformRead === 'confirmed' && platformMode === m ? 'btn-primary' : 'btn-ghost'} btn-small`}
                disabled={platformRead !== 'confirmed' || (!supportsRemoteModes && m !== 'standalone')}
                aria-pressed={platformRead === 'confirmed' && platformMode === m}
                onClick={async () => {
                  if (platformRead !== 'confirmed' || (!supportsRemoteModes && m !== 'standalone')) return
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
            {platformRead === 'unavailable' && <button type="button" className="btn btn-secondary btn-small" onClick={() => {
              setPlatformRead('pending')
              setPlatformReadVersion(value => value + 1)
            }}>Retry mode read</button>}
          </div>
        </Row>
        <Row
          id="set-connected-devices-hub"
          title={
            platformRead !== 'confirmed' ? 'Operating mode unconfirmed' :
            platformMode === 'server'
              ? 'Kinora Server Active'
              : platformMode === 'client'
              ? 'Kinora Network Client'
              : 'Standalone Media Center'
          }
          hint={
            platformRead !== 'confirmed' ? 'Current native mode has not been confirmed.' :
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
        {platformRead === 'confirmed' && platformMode === 'client' && (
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
                  id="settings-server-address" placeholder="https://192.168.1.50:5198"
                  value={serverTargetUrl}
                  onChange={(e) => {
                    pairingEdited()
                    setServerTargetUrl(e.target.value)
                    setServerTargetFingerprint('')
                    setServerTargetPin('')
                  }}
                  className="input-text"
                  style={{ flex: 1, padding: '6px 10px', fontSize: '13px' }}
                />
                <input
                  type="text"
                  id="settings-server-pin" placeholder="PIN"
                  maxLength={6}
                  value={serverTargetPin}
                  onChange={(e) => { pairingEdited(); setServerTargetPin(e.target.value) }}
                  className="input-text"
                  style={{ width: '70px', padding: '6px 10px', fontSize: '13px', textAlign: 'center' }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={scanningServers || !serverTargetUrl || !serverTargetPin || !serverTargetFingerprint || clientSync.status === 'connecting'}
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
                  onChange={(e) => { pairingEdited(); setServerTargetFingerprint(e.target.value) }}
                  className="input-text"
                  id="settings-server-fingerprint" placeholder="Copy from the Kinora Server screen"
                  style={{ width: '100%', padding: '6px 10px', fontSize: '13px' }}
                />
              </label>
              <span id="settings-server-scan-result" role="status">{scanResult}</span>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={!supportsRemoteModes || scanningServers || clientSync.status === 'connecting'}
                  aria-busy={scanningServers}
                  onClick={scanServers}
                >
                  <Icon name="search" size={14} />Scan LAN
                </button>
                {(clientSync.status === 'connected' || clientSync.status === 'syncing') && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={clientSync.status === 'syncing'}
                    onClick={async () => {
                      const current = captureScanOwner()
                      if (!current()) return
                      toast('Synchronizing with Kinora Server...')
                      const synced = await clientSync.syncAll()
                      if (!current()) return
                      toast(synced
                        ? 'Synchronized with Kinora Server'
                        : 'Server sync was incomplete. Check the connection and profile binding before retrying.')
                    }}
                  >
                    <Icon name="refresh" size={14} />{clientSync.status === 'syncing' ? 'Syncing...' : 'Sync Now'}
                  </button>
                )}
                {clientSync.status === 'error' && clientSync.authToken && clientSync.serverUrl === serverTargetUrl.trim().replace(/\/+$/, '') &&
                  clientSync.tlsFingerprint === serverTargetFingerprint.replace(/:/g, '').trim().toUpperCase() && (
                  <button type="button" className="btn btn-ghost btn-small" disabled={scanningServers}
                    onClick={async () => {
                      const current = captureScanOwner()
                      if (!current()) return
                      const connected = await clientSync.connect()
                      if (current()) toast(connected ? 'Connected to Kinora Server' : 'Could not confirm the paired connection.')
                    }}>Retry paired connection</button>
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
              {clientSync.status === 'error' && <span role="status">{clientSync.authToken
                ? 'Connection unavailable. Ask the server owner to check the device binding, then retry with the paired address and fingerprint.'
                : 'Connection unavailable. Verify the address, fingerprint and PIN before pairing again.'}</span>}
            </div>
          </Row>
        )}
        <Row
          id="set-ai-voice-services"
          title="AI & Voice Services"
          hint="Capability-scoped natural command engine and opt-in push-to-talk voice controls. Microphone hardware remains inactive unless you explicitly turn it on and press Push-to-Talk."
        >
          <div data-voice-interaction={voiceControl.isListening||voiceControl.browserCaptureConsent||voiceControl.capturedCommand?'active':undefined} onKeyDown={e=>{
            if(e.key!=='Escape'||(!voiceControl.isListening&&!voiceControl.browserCaptureConsent&&!voiceControl.capturedCommand))return
            e.preventDefault();e.stopPropagation();voiceControl.stopPushToTalk();document.getElementById('settings-ai-command')?.focus()
          }} style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '480px', width: '100%' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                type="text"
                id="settings-ai-command" aria-label="Type a Kinora command"
                placeholder="Try: 'what is on TV', 'open guide', or 'tune to 101'"
                value={testAgentCommand}
                onChange={(e) => setTestAgentCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && testAgentCommand.trim()) {
                    e.preventDefault()
                    voiceControl.processNaturalCommand(testAgentCommand.trim()).then((res) => {
                      if(voiceControl.isCurrentResult(res))toast(res.message)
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
                    if(voiceControl.isCurrentResult(res))toast(res.message)
                  })
                }}
              >
                Execute
              </button>
              {(voiceControl.isSpeechSupported&&voiceControl.config.microphoneEnabled||voiceControl.isListening||voiceControl.browserCaptureConsent||voiceControl.capturedCommand) && (
                <button
                  type="button"
                  className={`btn btn-small ${voiceControl.isListening ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    if (voiceControl.isListening||voiceControl.browserCaptureConsent||voiceControl.capturedCommand) {
                      voiceControl.stopPushToTalk()
                    } else {
                      void voiceControl.startPushToTalk()
                    }
                  }}
                  aria-pressed={voiceControl.isListening}
                  aria-busy={voiceControl.isListening}
                  aria-expanded={!!voiceControl.browserCaptureConsent||!!voiceControl.capturedCommand}
                >
                  {voiceControl.isListening ? 'Cancel voice input' : voiceControl.browserCaptureConsent||voiceControl.capturedCommand?'Cancel voice review':'Push-to-Talk'}
                </button>
              )}
            </div>
            {voiceControl.browserCaptureConsent&&<div role="group" aria-label="Browser command recognition consent">
              <p>Browser speech recognition may send microphone audio to your platform recognition service. Choose whether to allow this capture only, or type your command instead.</p>
              <button type="button" className="btn btn-secondary btn-small" onClick={()=>{
                const approval=voiceControl.browserCaptureConsent;if(approval)void voiceControl.startPushToTalk(approval)
              }}>Use browser recognition</button>
              <button type="button" className="btn btn-secondary btn-small" onClick={()=>{voiceControl.stopPushToTalk();document.getElementById('settings-ai-command')?.focus()}}>Use typed command instead</button>
            </div>}
            {voiceControl.isListening&&<p role="status">Voice input requested. Waiting for capture or recognition; microphone activity is not yet confirmed.</p>}
            {voiceControl.capturedCommand&&<div role="group" aria-label="Review captured Kinora command">
              <p>Recognised command. Review before executing locally:</p>
              <p>{voiceControl.capturedCommand.text}</p>
              <button type="button" className="btn btn-secondary btn-small" onClick={()=>{
                const captured=voiceControl.capturedCommand
                if(captured)void voiceControl.confirmCapturedCommand(captured.token).then(res=>{
                  if(res&&voiceControl.isCurrentResult(res))toast(res.message)
                })
              }}>Run captured command</button>
              <button type="button" className="btn btn-secondary btn-small" onClick={()=>{voiceControl.stopPushToTalk();document.getElementById('settings-ai-command')?.focus()}}>Cancel captured command</button>
            </div>}
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8125rem' }}>
              <label id="settings-ai-microphone" className="settings-checkbox-target"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: voiceControl.isSpeechSupported||voiceControl.config.microphoneEnabled ? 'pointer' : 'not-allowed',
                  opacity: voiceControl.isSpeechSupported||voiceControl.config.microphoneEnabled ? 1 : 0.65,
                }}
              >
                <input
                  type="checkbox"
                  disabled={!voiceControl.isSpeechSupported&&!voiceControl.config.microphoneEnabled}
                  checked={voiceControl.config.microphoneEnabled}
                  onChange={(e) => {
                    voiceControl.updateConfig({ microphoneEnabled: e.target.checked })
                    if(voiceControl.getSaveStatus()==='saved')toast(e.target.checked ? 'Kinora microphone opt-in enabled (manual trigger only; OS permission separate)' : 'Kinora microphone opt-in disabled')
                  }}
                />
                <span>Opt-in Push-to-Talk Mic</span>
              </label>
              <label id="settings-ai-spoken-replies" className="settings-checkbox-target" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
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
                Offline English recognition assets and audio socket are available. Microphone permission, input and actual recognition are not verified yet. Kinora requests up to five seconds only after you press Push-to-Talk; the local recognizer keeps audio in memory and does not send it over the network.
              </div>
            ) : !voiceControl.isSpeechSupported && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-2)', lineHeight: 1.45 }}>
                {voiceControl.speechSupportNotice??(voiceControl.speechMode==='checking'?'Microphone support is being checked. No microphone capture is active.':'Speech recognition is unavailable in this runtime. Microphone capture stays disabled. Typed natural-language commands above still work locally.')}
                {voiceControl.config.microphoneEnabled&&' Your saved opt-in is inactive here; you can still revoke it above.'}
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                id="settings-ai-provider" aria-label="External AI provider" aria-describedby="external-ai-provider-help"
                className="select"
                value={voiceControl.config.providerKind}
                onChange={(e) => {
                  if (e.target.value === 'none') voiceControl.updateConfig({ providerKind: 'none' })
                }}
                style={{ fontSize: '0.8125rem' }}
              >
                <option value="none">Built-in Local Intent Engine Only</option>
                <option value="local-ollama" disabled>Local Ollama (Unavailable)</option>
                <option value="openai-compatible" disabled>OpenAI-Compatible API (Unavailable)</option>
                <option value="custom-agent" disabled>External Agent Bridge (Unavailable)</option>
              </select>
            </div>
            <p id="external-ai-provider-help" className="faint" role="status" style={{ margin: 0 }}>
              {agentTransportIssue ?? 'External AI providers are unavailable in this build. Built-in commands work locally.'}
              {' '}Kinora does not send command text to an external AI provider. Any previously saved endpoint and model are retained but not used.
            </p>
            {voiceControl.lastResult && (
              <div role="status" style={{ fontSize: '0.75rem', color: voiceControl.lastResult.success ? 'var(--text-2)' : 'var(--red, #e55)' }}>
                Last result: {voiceControl.lastResult.message}
              </div>
            )}
            {voiceControl.saveStatus==='not-saved' && <p role="alert">AI preferences were not confirmed. Microphone, spoken replies and external provider are disabled for this session. Previous saved settings may return after restart.</p>}
            {voiceControl.lastError && (
              <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--red, #e55)' }}>
                {voiceControl.lastError}
              </div>
            )}
            <div style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>
              Speech input: {voiceControl.providerName} ({voiceControl.isListening ? 'Capture pending' : 'No active request'})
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
        <Row title="Artwork & image cache" hint="Clear in-memory artwork and, in the desktop app, offline thumbnails.">
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              aria-busy={cacheBusy}
              aria-disabled={cacheBusy}
              onClick={async () => {
                if (cacheRequest.current) return
                const request = {}
                cacheRequest.current = request
                setCacheBusy(true)
                try {
                  const freedBytes = await clearArtworkCache()
                  if (cacheRequest.current !== request) return
                  if (!supportsRemoteModes) {
                    setCacheStatus('Session artwork cleared. Offline cache is unavailable in the browser.')
                    return
                  }
                  if (freedBytes === null) {
                    setCacheStatus('Could not clear the offline artwork cache. Session artwork cleared. Try again.')
                    return
                  }
                  const stats = await getArtworkCacheStats()
                  if (cacheRequest.current !== request) return
                  const freed = Number.isFinite(freedBytes) && freedBytes >= 0 ? `Cleared ${Math.round(freedBytes / 1024)} KB of offline artwork.` : 'Offline artwork clear completed.'
                  const remaining = stats && Number.isFinite(stats.totalBytes) && stats.totalBytes >= 0
                    ? `${Math.round(stats.totalBytes / 1024)} KB remaining.`
                    : 'Remaining offline cache size unavailable.'
                  setCacheStatus(`${freed} ${remaining}`)
                } finally {
                  if (cacheRequest.current === request) {
                    cacheRequest.current = null
                    setCacheBusy(false)
                  }
                }
              }}
            >
              Clear Cache
            </button>
            <div className="faint" role="status" aria-live="polite" style={{ minBlockSize: '2lh' }}>
              {cacheBusy && <div>Clearing artwork cache…</div>}
              <div>{cacheStatus}</div>
            </div>
          </div>
        </Row>
      </Group>
      <Group title="Configuration Backup & Portability">
        <Row title="Export Settings (.json)" hint="Download your preferences, theme customizations, channel numbers, and this profile's saved player calibrations and subtitle appearance as a portable JSON file.">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const store = latestBackupStore.current
              const backupLibrary=store.readOwnedLibraryForBackup()
              if (store.activeProfile.id !== backupProfileId || !backupLibrary) {
                toast('The current library is unavailable. No settings backup was downloaded. Retry access before exporting.')
                return
              }
              const calibration = readCalibration(localStorage, backupProfileId)
              if (!calibration || !store.canWritePlayerCalibration()) {
                toast('Player calibrations could not be read. No settings backup was downloaded. Check storage and try again.')
                return
              }
              const subtitleReceipt = readSubtitleAppearance(localStorage,backupProfileId)
              if (subtitleReceipt.status !== 'ready' || !store.canWritePlayerCalibration()) {
                toast('Subtitle appearance could not be read. No settings backup was downloaded. Check storage and try again.')
                return
              }
              // Missing records mean not included, not a replacement with
              // neutral defaults. Explicitly saved neutral/empty values remain valid.
              const streamOffsets = calibration.raw === null ? undefined : calibration.document
              const subtitleAppearance = subtitleReceipt.raw === null ? undefined :
                {version:2,...subtitleReceipt.value}
              const userPrefs = store.userPreferences?.preferences
              const portablePrefs:Partial<Prefs>={...store.prefs}
              delete portablePrefs.customReferrer
              delete portablePrefs.customUserAgent
              const exportPayload = {
                version: 2,
                exportedAt: new Date().toISOString(),
                prefs: portablePrefs,
                userPreferences: userPrefs ?? {},
                library: backupLibrary,
                streamOffsets,
                subtitleAppearance,
              }
              const latestCalibration = readCalibration(localStorage,backupProfileId)
              const latestSubtitle = readSubtitleAppearance(localStorage,backupProfileId)
              if (!store.canWritePlayerCalibration() || !latestCalibration || latestCalibration.raw !== calibration.raw ||
                latestSubtitle.status !== 'ready' || latestSubtitle.raw !== subtitleReceipt.raw) {
                toast('Player settings changed during export. No settings backup was downloaded. Try again.')
                return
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
          <button type="button" className="btn btn-secondary" onClick={() => portableImportFileInput.current?.click()}>
            <Icon name="folder" size={16} />Import Settings
          </button>
          <input
            ref={portableImportFileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              readOwnedBackupFile(file,text=>{
                const store=latestBackupStore.current
                try {
                  const parsed = JSON.parse(text)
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

                  const library = doc.library === undefined ? undefined : readPortableLibraryBackup(doc.library)
                  if (library === null) {
                    toast('Invalid settings backup: the Library is incomplete or damaged. Use a complete Kinora settings export. No changes were made.')
                    return
                  }

                  if (library && !store.readOwnedLibraryForBackup()) {
                    toast('The current library is unavailable. No settings backup changes were made. Retry access before restoring.')
                    return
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

                  const userPreferences = doc.userPreferences && typeof doc.userPreferences === 'object' ? doc.userPreferences : undefined
                  const rawOffsets = doc.streamOffsets
                  const legacyEmpty = rawOffsets !== null && typeof rawOffsets === 'object' &&
                    !Array.isArray(rawOffsets) && Object.keys(rawOffsets).length === 0
                  const streamOffsets = rawOffsets === undefined || legacyEmpty ? undefined : parseCalibrationDocument(rawOffsets)
                  if (rawOffsets !== undefined && !legacyEmpty && !streamOffsets) {
                    toast('This backup contains invalid or older calibration without exact source ownership. No settings were restored. Keep the backup and recalibrate the correct source.')
                    return
                  }
                  const subtitleAppearance = doc.subtitleAppearance === undefined ? undefined : parseSubtitleAppearanceDocument(doc.subtitleAppearance)
                  if (doc.subtitleAppearance !== undefined && !subtitleAppearance) {
                    toast('This backup contains invalid subtitle appearance. No settings were restored.')
                    return
                  }
                  const extraCount = [library, userPreferences, streamOffsets, subtitleAppearance].filter(Boolean).length
                  if (updatedCount === 0 && extraCount === 0) {
                    toast('No valid Kinora preferences found in backup file')
                    return
                  }
                  const result = store.importPortableSettings({
                    prefs: updatedCount > 0 ? nextPrefs : undefined,
                    library,
                    userPreferences,
                    streamOffsets: streamOffsets ?? undefined,
                    subtitleAppearance: subtitleAppearance ?? undefined,
                  })
                  if (result === 'saved') toast(`Settings and library imported successfully (${updatedCount} preferences, ${extraCount} data sections restored)`)
                  else if (result === 'rolled-back') toast('Restore failed. No backup changes were kept. Check storage and try again.')
                  else toast('Restore failed and some earlier data could not be reverted. Check storage before retrying.')
                } catch {
                  toast('Failed to parse settings backup file')
                }
              })
              e.target.value = ''
            }}
          />
        </Row>
      </Group>

      <Group title="Setup and samples">
        <Row
          id="set-run-setup"
          title={needsSetupRecovery ? 'Setup recovery' : canResumeSetup ? 'Continue setup' : 'Run setup'}
          hint={needsSetupRecovery
            ? 'Review the saved setup record without replacing it.'
            : canResumeSetup
              ? 'Return to your current setup without clearing your saved progress.'
              : 'Choose your sources and preferences step by step. Existing media stays in your library.'}
        >
          <Link
            to="/setup"
            className="btn btn-ghost btn-small"
            onClick={() => {
              if (store.setupStatus === 'completed' || store.setupStatus === 'cancelled') store.restartSetup()
            }}
          >{needsSetupRecovery ? 'Review setup recovery' : canResumeSetup ? 'Resume setup' : 'Open setup'}</Link>
        </Row>
        <Row id="set-sample-mode" title="Sample mode" hint="Fills Kinora with fictional films, series and channels so you can look around. Nothing streams. Your real library is kept apart, and sample mode ends when you add a source.">
          {store.sampleModeAvailable ? (
            <Switch checked={store.prefs.demoMode} onChange={(v) => store.setPref('demoMode', v)} label="Sample mode" />
          ) : <span className="muted">Unavailable while a playlist, Xtream source or XMLTV guide is configured.</span>}
        </Row>
        {store.channelMode === 'demo' && (
          <>
            <Row title="Restore sample library" hint="Puts the sample activity back.">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => { if (store.resetLibrary('demo') === false) { toast('Could not restore sample activity.'); return } toast('Sample library restored') }}>Restore</button>
            </Row>
            <Row title="Restore sample sources" hint="Resets the Sources screen to its sample list.">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => { toast(store.resetSources() ? 'Sample sources restored' : 'Could not restore sample sources. Check storage and reload before trying again.') }}>Restore</button>
            </Row>
          </>
        )}
      </Group>
      <Group title="Reset">
        <Row title="Empty the library" hint="Removes favourites, watchlist, collections, progress and history from this device. Sources stay.">
          <button type="button" className="btn btn-ghost btn-small" disabled={store.libraryAccess === 'unavailable'} onClick={() => ask('Empty the library?', 'Favourites, watchlist, collections, progress and history are all removed from this device.', 'Empty library', () => { if (store.resetLibrary('empty') === false) throw new Error('Library was not cleared') })}>Empty</button>
        </Row>
        <Row title="Reset all settings" hint="Restore this profile’s preferences to defaults without changing your library or sources.">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => {
            setPreferenceResetError('')
            setConfirm({
              title: 'Reset all settings?',
              body: 'Appearance, playback, subtitle and guide preferences return to their defaults. Your library is not touched.',
              action: 'Reset settings',
              run: store.resetProfilePrefs,
              preferenceResetProfileId: store.activeProfile.id,
            })
          }}>Reset</button>
        </Row>
        <Row title="Erase all data (Factory reset)" hint={nativeFactoryResetUnavailable ? NATIVE_FACTORY_RESET_UNAVAILABLE : "Permanently clears saved sources and browser-local records. Restarts into first-run setup."}>
          <button type="button" className="btn btn-ghost btn-small" style={{ color: 'var(--red, #f44)' }} disabled={factoryResetLibraryUnavailable} onClick={() => ask('Erase all data on this device?', 'This will permanently remove all playlists, EPG guides, preferences, personal collections, watch history, and cached metadata. Kinora will return to its clean initial state.', 'Erase everything', async () => {
            if(!isLocalOnlyFactoryResetSupported()){toast(NATIVE_FACTORY_RESET_UNAVAILABLE);throw new Error('Native factory reset unavailable')}
            const owner=getProfileOwnershipSnapshot()
            if (!owner || owner.profileId!==backupProfileId || owner.epoch!==backupOwnerEpoch) throw new Error('Profile changed')
            const lease=acquireFactoryResetLease(owner)
            if(!lease)throw new Error('Factory reset requires a current adult profile and no other profile operation')
            let outcome:Awaited<ReturnType<typeof guardedFactoryLibraryErase>>
            let restartAuthorized=false
            try {
              outcome=await guardedFactoryLibraryErase(localStorage,lease.isCurrent,
                ()=>latestBackupStore.current.readRealLibraryForBackup(lease)!==null,
                ()=>saveSources({sources:[],guides:[],mappings:[]},undefined,false,undefined,undefined,true),
                ()=>authorizeFactoryResetErase(lease))
              if(outcome==='cleared')restartAuthorized=completeFactoryReset(lease)
            } finally { if(!restartAuthorized)abortFactoryReset(lease) }
            if(outcome!=='cleared'){
              toast(outcome==='native-unavailable'?NATIVE_FACTORY_RESET_UNAVAILABLE:outcome==='blocked'?'The library or its owner cannot be verified. No factory-reset changes were made.':
                outcome==='source-failed'?'Source clearing failed or could not be confirmed. Library data was not erased.':
                outcome==='source-cleared-library-preserved'?'Sources were cleared, but the library changed or became unavailable. Library data was not erased.':
                'Sources were cleared, but local data removal was incomplete. Check the current state before retrying.')
              throw new Error('Factory reset did not complete')
            }
            if(!restartAuthorized){
              toast('Local data was erased, but fresh-profile restart could not be authorized. Do not continue with the old profile.')
              throw new Error('Factory reset profile restart could not be confirmed')
            }
            // The exact factory handshake retires this owner. Do not call
            // old Store setters or republish their library/preferences.
            navigate('/setup', { replace: true })
            toast('Saved sources and local records erased. Starting fresh setup.')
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
              const resetProfileId = confirm?.preferenceResetProfileId
              if (resetProfileId !== undefined && resetProfileId !== store.activeProfile.id) {
                setPreferenceResetError('The active profile changed. Cancel and open Reset again for the current profile.')
                return
              }
              const result = await confirm?.run()
              if (resetProfileId !== undefined && result !== 'saved') {
                setPreferenceResetError(result === 'uncertain'
                  ? 'Could not confirm the reset. Check saved preferences before trying again.'
                  : 'Could not reset settings. Your preferences are unchanged by this reset. Check storage and try again.')
                return
              }
              toast('Done')
              setConfirm(null)
            } catch {
              toast('Action failed. Check the current state and try again.')
            }
          }}>{confirm?.action}</button>
        </>}
      >
        <p className="muted">{confirm?.body}</p>
        {confirm?.preferenceResetProfileId !== undefined && preferenceResetError && <p className="field-error" role="alert">{preferenceResetError}</p>}
      </Dialog>
      <Dialog open={Boolean(diagnosticPreview?.profileId === diagnosticsProfile)} onClose={closeDiagnosticPreview}
        title="Review diagnostic report" wide describedBy="settings-diagnostic-summary"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={closeDiagnosticPreview}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={downloadDiagnosticPreview}>Download report</button>
        </>}>
        <p id="settings-diagnostic-summary">This stays on your device unless you choose to share it. The report does not include your library, viewing history, account paths, source addresses or credentials.</p>
        <pre tabIndex={0} aria-label="Exact diagnostic report contents"
          style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 'min(24rem, 46vh)', overflow: 'auto' }}>{diagnosticPreview?.text}</pre>
      </Dialog>

      <EncryptedBackupModal
        open={encModalMode !== null}
        onClose={() => {
          setEncModalMode(null)
          if (restoreRequested) {
            const nextParams = new URLSearchParams(params)
            nextParams.delete('restore')
            const search = nextParams.toString()
            navigate(`/settings/data${search ? `?${search}` : ''}`, { replace: true })
            requestAnimationFrame(() => restoreTriggerRef.current?.focus())
          }
        }}
        mode={encModalMode ?? 'export'}
        onRestoreSuccess={() => {
          if (restoreRequested && store.setupStatus === 'paused') return store.finishSetup()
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

