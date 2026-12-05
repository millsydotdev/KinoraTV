// First-run setup: explains what Kinora is and lets a new user connect their own playlist,
// source index (GitHub repo, Markdown list, or JSON manifest), and XMLTV guide.
// Every step can be skipped, and Settings › Data opens it again. Nothing is fetched until
// the user explicitly submits an address.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { VirtualKeyboard } from '../components/VirtualKeyboard'
import { Logo } from '../components/Sidebar'
import { StateBlock, Switch } from '../components/ui'
import {
  fetchGuide,
  fetchPlaylist,
  fetchSourceIndex,
  getAppInfo,
  inNativeShell,
  type AppInfo,
  type SourceIndexEntry,
  type SourceIndexReport,
  APP_VERSION,
} from '../lib/native'
import { uniqueImportName } from '../lib/sourceIndex'
import { readGuideForPreview } from '../state/guides'
import { addressLabel, readForPreview } from '../state/playlists'
import { defaultPrefs, useStore } from '../state/store'
import { classicMaterial, defaultSpatialMaterial } from '../lib/material'
import { THEME_PRESETS } from '../lib/theme'
import { loadMetadataConfig, saveMetadataConfig } from '../data/metadataProviders'
import './Setup.css'

type Step = 'welcome' | 'channels' | 'guide' | 'artwork' | 'done'

const STEPS: { id: Step; label: string }[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'channels', label: 'Channels' },
  { id: 'guide', label: 'Guide' },
  { id: 'artwork', label: 'Artwork' },
  { id: 'done', label: 'Finish' },
]

export function Setup() {
  const store = useStore()
  const navigate = useNavigate()
  const [step, setActiveStep] = useState<Step>(() => STEPS.find(({ id }) => id === store.setupStep)?.id ?? 'welcome')
  const setStep = (next: Step) => {
    setActiveStep(next)
    store.saveSetupStep(next)
  }
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const leave = (to: string) => { store.finishSetup(); navigate(to, { replace: true }) }

  useEffect(() => {
    void getAppInfo().then(setAppInfo)
  }, [])

  return (
    <div className="setup">
      <header className="setup-head">
        <Logo />
        <ol className="setup-steps" aria-label="Setup progress">
          {STEPS.map((s) => <li key={s.id} aria-current={s.id === step ? 'step' : undefined}>{s.label}</li>)}
        </ol>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => leave('/')}>Skip setup</button>
      </header>
      <div className="setup-body">
        {step === 'welcome' && (
          <section className="setup-card" aria-labelledby="setup-title">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '4px 10px', background: 'var(--surface)', borderRadius: 'var(--r-s)', border: '1px solid var(--line)', width: 'fit-content', fontSize: '0.8125rem' }}>
              <span style={{ color: 'var(--accent)', fontWeight: 700 }}>Kinora</span>
              <span className="muted">{appInfo ? `v${appInfo.version} (${appInfo.os} ${appInfo.arch})` : `v${APP_VERSION}`}</span>
            </div>
            <h1 id="setup-title" className="title-xl">Your TV, from sources you choose</h1>
            <p className="muted">Kinora has no channels or films of its own. It plays TV playlists, guides, and media servers you add, and keeps your favourites on this device.</p>
            <p className="muted">Kinora collects nothing about you and has no account. The hosts you add do see your IP address when Kinora contacts them.</p>
            <p className="muted" style={{ fontSize: '0.8125rem', borderLeft: '2px solid var(--line-strong)', paddingLeft: '10px' }}>
              Playback supports HLS, MPEG-DASH, direct media, and MPEG-TS where the source and device allow it. DRM-protected streams are refused.
            </p>
            <div className="setup-preferences">
              <label>
                Appearance
                <select className="input" value={store.prefs.material.preset === 'matte' ? 'classic' : 'spatial'} onChange={(event) => {
                  const preset = THEME_PRESETS.find((item) => item.profile === event.target.value)
                  if (!preset) return
                  const spatial = preset.profile === 'spatial'
                  store.setPref('theme', preset.theme)
                  store.setPref('themeMode', preset.theme)
                  store.setPref('accent', preset.accent)
                  store.setPref('appearance', spatial ? defaultPrefs.appearance : { ...defaultPrefs.appearance, environmentTint: null, secondaryAccentMode: 'inherited' })
                  store.setPref('material', spatial ? defaultSpatialMaterial : classicMaterial)
                }}>
                  <option value="spatial">Spatial Glass</option>
                  <option value="classic">Kinora Classic</option>
                </select>
              </label>
              <label>
                Viewing mode
                <select className="input" value={store.prefs.viewMode} onChange={(event) => {
                  const tv = event.target.value === 'tv'
                  store.setPref('viewMode', tv ? 'tv' : 'desktop')
                  store.setPref('layoutMode', tv ? 'tv' : 'standard')
                }}>
                  <option value="desktop">Desktop and touch</option>
                  <option value="tv">TV Box Mode</option>
                </select>
              </label>
            </div>
            <div className="setup-actions">
              <button type="button" className="btn btn-primary" onClick={() => setStep('channels')}>Add channels<Icon name="right" size={18} /></button>
              <button type="button" className="btn btn-secondary" onClick={() => leave('/sources/add')}>Open full Add Source</button>
              <button type="button" className="btn btn-ghost" onClick={() => { store.setPref('demoMode', true); leave('/') }}>Look around with sample data</button>
            </div>
          </section>
        )}
        {step === 'channels' && (
          <ChannelsStep onNext={() => setStep('guide')} />
        )}
        {step === 'guide' && (
          <GuideStep
            onNext={() => setStep('artwork')}
            onBack={() => setStep('channels')}
          />
        )}
        {step === 'artwork' && (
          <ArtworkStep
            onNext={() => setStep('done')}
            onBack={() => setStep('guide')}
          />
        )}
        {step === 'done' && (
          <section className="setup-card" aria-labelledby="setup-title">
            <h1 id="setup-title" className="title-xl">{store.playlists.length > 0 ? 'You are ready to watch' : 'You can do this later'}</h1>
            <p className="muted">
              {store.playlists.length > 0
                ? 'Your channels, programme guide, and artwork preferences are saved on this device. You can adjust them anytime in Settings.'
                : 'Add a playlist at any time in Sources, or open this setup again from Settings › Advanced.'}
            </p>

            {store.playlists.length > 0 && (
              <div className="setup-recap-grid">
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.channels.length}</span>
                  <span className="setup-recap-lbl">Channels ({store.playlists.length} source{store.playlists.length === 1 ? '' : 's'})</span>
                </div>
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.guides.length}</span>
                  <span className="setup-recap-lbl">EPG Guides</span>
                </div>
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.prefs.guideArt ? 'Active' : 'Local Only'}</span>
                  <span className="setup-recap-lbl">Artwork Mode</span>
                </div>
              </div>
            )}

            <div className="setup-actions">
              <button type="button" className="btn btn-primary" onClick={() => leave(store.playlists.length > 0 ? '/live' : '/')}>{store.playlists.length > 0 ? 'Open Live TV' : 'Go to Home'}</button>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

function ChannelsStep({ onNext }: { onNext: () => void }) {
  const store = useStore()
  const [playlistUrl, setPlaylistUrl] = useState('')
  const [playlistName, setPlaylistName] = useState('')
  const [vkOpen, setVkOpen] = useState(false)
  const [indexUrl, setIndexUrl] = useState('')
  const [indexReport, setIndexReport] = useState<SourceIndexReport | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const playlistEntries = useMemo(() => {
    if (!indexReport) return []
    const playlists = indexReport.entries.filter((e) => e.kind === 'playlist')
    const q = query.trim().toLowerCase()
    if (!q) return playlists.slice(0, 12)
    return playlists
      .filter((e) => e.name.toLowerCase().includes(q) || e.category.toLowerCase().includes(q))
      .slice(0, 12)
  }, [indexReport, query])

  const addDirectPlaylist = async () => {
    const trimmed = playlistUrl.trim()
    if (!trimmed) return
    setBusy('direct')
    setError(null)
    const result = await readForPreview(() => fetchPlaylist(trimmed))
    setBusy(null)
    if ('error' in result) return setError(result.error)
    const taken = [...store.playlists, ...store.guides].map((x) => x.name)
    const desired = playlistName.trim() || addressLabel(trimmed)
    const finalName = uniqueImportName(desired, 'Playlist', taken)
    store.addPlaylist({ name: finalName, origin: 'url', url: trimmed, label: addressLabel(trimmed) }, result.report)
    setPlaylistUrl('')
    setPlaylistName('')
  }

  const loadIndex = async () => {
    const trimmed = indexUrl.trim()
    if (!trimmed) return
    setBusy('index')
    setError(null)
    try {
      const report = await fetchSourceIndex(trimmed)
      if (!report) {
        setError('Loading remote source indexes requires the Kinora desktop app.')
      } else {
        setIndexReport(report)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Kinora could not read this source index.')
    } finally {
      setBusy(null)
    }
  }

  const addFromIndex = async (entry: SourceIndexEntry) => {
    setBusy(entry.id)
    setError(null)
    const result = await readForPreview(() => fetchPlaylist(entry.url))
    setBusy(null)
    if ('error' in result) return setError(result.error)
    const taken = [...store.playlists, ...store.guides].map((x) => x.name)
    store.addPlaylist(
      { name: uniqueImportName(entry.name, indexReport?.title ?? 'Index', taken), origin: 'url', url: entry.url, label: addressLabel(entry.url) },
      result.report,
    )
  }

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Add your channel source</h1>
      <p className="muted">
        Kinora ships with no built-in TV providers or playlists. Paste any M3U/M3U8 playlist address, or load a
        GitHub repository, Markdown index, or JSON manifest of your choice. Only add sources you are allowed to use.
      </p>

      {!inNativeShell() ? (
        <StateBlock icon="warning" title="This needs the desktop app">
          Channel playlists and source indexes are read by the Kinora desktop app.
        </StateBlock>
      ) : (
        <>
          {store.playlists.length > 0 && (
            <div className="setup-card-box">
              <strong>Added Sources ({store.playlists.length})</strong>
              <ul style={{ margin: 0, paddingLeft: '20px' }}>
                {store.playlists.map((p) => (
                  <li key={p.id}>
                    {p.name} ({p.channels.length} channels)
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="setup-card-box">
            <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <strong>M3U / M3U8 Playlist URL</strong>
              <input
                className="input"
                type="url"
                placeholder="https://example.com/channels.m3u"
                value={playlistUrl}
                onChange={(e) => setPlaylistUrl(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span className="faint">Name (optional)</span>
              <input
                className="input"
                type="text"
                placeholder="My Live TV"
                value={playlistName}
                onChange={(e) => setPlaylistName(e.target.value)}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy !== null || !playlistUrl.trim()}
                onClick={() => void addDirectPlaylist()}
              >
                {busy === 'direct' ? 'Reading playlist...' : 'Add Playlist'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setVkOpen(true)}
                aria-label="Open on-screen keyboard for playlist URL"
              >
                <Icon name="keyboard" size={16} />
                <span>On-Screen Keyboard</span>
              </button>
            </div>
            <VirtualKeyboard
              open={vkOpen}
              value={playlistUrl}
              onChange={setPlaylistUrl}
              onSubmit={() => { setVkOpen(false); void addDirectPlaylist() }}
              onClose={() => setVkOpen(false)}
              title="Enter Playlist URL"
              placeholder="https://example.com/channels.m3u"
              urlMode={true}
            />
          </div>

          <div className="setup-card-box">
            <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <strong>Or browse a Source Index (GitHub repo, Markdown list, or JSON manifest)</strong>
              <input
                className="input"
                type="url"
                placeholder="https://github.com/owner/repo or https://example.com/index.json"
                value={indexUrl}
                onChange={(e) => setIndexUrl(e.target.value)}
              />
            </label>
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy !== null || !indexUrl.trim()}
                onClick={() => void loadIndex()}
              >
                {busy === 'index' ? 'Reading index...' : 'Load Source Index'}
              </button>
            </div>

            {indexReport && (
              <>
                <label className="setup-search">
                  <span className="sr-only">Filter playlists in index</span>
                  <Icon name="search" size={18} />
                  <input
                    className="input"
                    type="search"
                    placeholder={`Filter ${indexReport.title}`}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <ul className="setup-list">
                  {playlistEntries.map((e) => {
                    const added = store.playlists.some((p) => p.url === e.url)
                    return (
                      <li key={e.id}>
                        <button
                          type="button"
                          className="setup-row"
                          disabled={added || busy !== null}
                          onClick={() => void addFromIndex(e)}
                        >
                          <span aria-hidden="true" className="setup-flag"><Icon name="live" /></span>
                          <strong>{e.name}</strong>
                          <span className="faint">
                            {added ? 'Added' : busy === e.id ? 'Reading...' : e.channels !== null ? `${e.channels} listed` : 'Add'}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {playlistEntries.length === 0 && <p className="muted">No playlist matches that filter.</p>}
              </>
            )}
          </div>

          {error && <p className="field-error" role="alert">{error}</p>}
        </>
      )}

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onNext}>
          {store.playlists.length > 0 ? 'Continue' : 'Skip this step'}
          <Icon name="right" size={18} />
        </button>
        <Link to="/sources?tab=discovery" className="text-link" onClick={() => store.finishSetup()}>
          Manage source indexes in Discovery
        </Link>
      </div>
    </section>
  )
}

function GuideStep({
  onNext,
  onBack,
}: {
  onNext: () => void
  onBack: () => void
}) {
  const store = useStore()
  const [guideUrl, setGuideUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const add = async (url: string, name: string) => {
    if (!url.trim()) return
    setBusy(true)
    setError(null)
    const guideId = `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const result = await readGuideForPreview(
      () => fetchGuide(guideId, url.trim()),
      async () => ({ matched: 0, wanted: 0 }),
    )
    setBusy(false)
    if ('error' in result) {
      setError(result.error)
      return
    }
    const taken = [...store.playlists, ...store.guides].map((x) => x.name)
    const finalName = taken.includes(name) ? `${name} (${store.guides.length + 1})` : name
    store.addGuide(
      guideId,
      {
        name: finalName,
        origin: 'url',
        url: url.trim(),
        label: addressLabel(url.trim()),
        playlists: store.playlists.map((p) => p.id),
      },
      result.summary,
    )
    onNext()
  }

  const existingGuides = store.guides

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Electronic Programme Guide (EPG)</h1>
      <p className="muted">
        An XMLTV guide supplies broadcast schedules, programme titles, and start/stop times for your Live TV channels.
        Paste any `.xml` or `.xml.gz` guide address you have; Kinora retrieves it directly without intermediate tracking.
      </p>

      {existingGuides.length > 0 && (
        <div className="setup-card-box">
          <strong>Connected Guides ({existingGuides.length})</strong>
          <ul style={{ margin: 0, paddingLeft: '20px' }}>
            {existingGuides.map((g) => (
              <li key={g.id}>
                {g.name} ({g.summary?.programmes ?? 0} programmes listed)
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="setup-card-box">
        <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <strong>Add Custom XMLTV Guide URL</strong>
          <input
            className="input"
            type="url"
            placeholder="https://example.com/epg.xml.gz"
            value={guideUrl}
            onChange={(e) => setGuideUrl(e.target.value)}
          />
        </label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !guideUrl.trim()}
            onClick={() => void add(guideUrl, 'Custom Guide')}
          >
            {busy ? 'Reading guide...' : 'Add XMLTV Guide'}
          </button>
        </div>
      </div>

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onNext}>
          {store.guides.length > 0 ? 'Continue' : 'Skip guide'}
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <Icon name="back" size={18} />
          Back
        </button>
      </div>
    </section>
  )
}

function ArtworkStep({
  onNext,
  onBack,
}: {
  onNext: () => void
  onBack: () => void
}) {
  const store = useStore()
  const { prefs, setPref } = store
  const [metaConfig, setMetaConfig] = useState(() => loadMetadataConfig())

  const updateMetaEnrichment = (enabled: boolean) => {
    const updated = { ...metaConfig, autoEnrichEpg: enabled }
    setMetaConfig(updated)
    void saveMetadataConfig(updated)
  }

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Logos & Artwork Privacy</h1>
      <p className="muted">
        Kinora can retrieve channel logos and programme stills to provide rich visuals. Images are verified for safety,
        converted to local raster formats, and stored in an on-device cache. Stream tokens are never saved.
      </p>
      <p className="muted" style={{ fontSize: '0.8125rem', borderLeft: '2px solid var(--line-strong)', paddingLeft: '10px' }}>
        Privacy disclosure: When Kinora fetches an image, the hosting server sees your IP address. You can disable remote images
        here to keep Kinora completely local-only.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div className="setup-option-card">
          <div className="set-text">
            <strong>Show Programme Artwork</strong>
            <span className="faint">Displays programme thumbnails and stills inside Live TV and guides.</span>
          </div>
          <Switch
            checked={prefs.guideArt}
            onChange={(v) => setPref('guideArt', v)}
            label="Show Programme Artwork"
          />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Cinematic Artwork Backgrounds</strong>
            <span className="faint">Atmospheric backdrop imagery on details sheets, hero stages, and cards.</span>
          </div>
          <Switch
            checked={prefs.showArtworkBackgrounds}
            onChange={(v) => setPref('showArtworkBackgrounds', v)}
            label="Cinematic Artwork Backgrounds"
          />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Open Metadata Enrichment (TVMaze / TMDb)</strong>
            <span className="faint">Optional lookup for synopsis, episode names, and poster art for known titles.</span>
          </div>
          <Switch
            checked={metaConfig.autoEnrichEpg}
            onChange={updateMetaEnrichment}
            label="Open Metadata Enrichment"
          />
        </div>
      </div>

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onNext}>
          Finish setup
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <Icon name="back" size={18} />
          Back
        </button>
      </div>
    </section>
  )
}
