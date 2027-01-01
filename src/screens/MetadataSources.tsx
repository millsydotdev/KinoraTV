import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { Switch } from '../components/ui'
import { useToast } from '../components/Toast'
import { clearArtworkCache, getArtworkCacheStats, retryFailedArtwork, inNativeShell, type ArtworkCacheStats } from '../lib/native'
import { useLocalMedia } from '../state/localMedia'
import { useStore } from '../state/store'
import { Group, Row } from './settings/SettingsPrimitives'
import './Settings.css'
import {
  METADATA_ATTRIBUTIONS,
  METADATA_PROVIDERS_REGISTRY,
  clearMetadataCredentials,
  getMetadataCredentialSaveStatus,
  getProviderHealth,
  loadMetadataConfig,
  getArtworkSourcePreference,
  saveMetadataConfig,
  saveMetadataPublicPreference,
  type MetadataPublicPreferences,
  saveSeriesProviderPriority,
  testProviderConnection,
  type ArtworkSourcePreference,
  type MetadataConfig,
  type MetadataCredentialSaveStatus,
} from '../data/metadataProviders'
import { artworkEngine, type EnrichmentCandidate, type EnrichmentProgress } from '../data/artworkEngine'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'

export function MetadataSources() {
  const store = useStore()
  const { catalogue: localCatalogue } = useLocalMedia()
  const toast = useToast()
  const [config, setConfig] = useState<MetadataConfig>(() => loadMetadataConfig())
  const [credentialSaveStatus, setCredentialSaveStatus] = useState<MetadataCredentialSaveStatus>(() => getMetadataCredentialSaveStatus())
  const credentialSaveRequest = useRef(0)
  const [seriesPrioritySave, setSeriesPrioritySave] = useState<"saved" | "failed" | null>(null)
  const [publicPreferenceFailure, setPublicPreferenceFailure] = useState<keyof MetadataPublicPreferences | null>(null)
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
    providerWarnings: 0,
    skipped: 0,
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

  const updatePublicPreference = <K extends keyof MetadataPublicPreferences,>(
    key: K, value: NonNullable<MetadataPublicPreferences[K]>,
  ) => {
    if (!saveMetadataPublicPreference(key, value)) {
      setPublicPreferenceFailure(key)
      return
    }
    setConfig(loadMetadataConfig())
    setPublicPreferenceFailure(null)
  }

  const preferenceError = (key: keyof MetadataPublicPreferences) =>
    publicPreferenceFailure === key && <p className="field-error" role="alert" style={{ margin: 0, maxWidth: '24ch' }}>
      Could not save this metadata preference. Previous setting remains in use.
    </p>

  const setSeriesPriority = (selection: string) => {
    const priority = selection.split(',') as NonNullable<MetadataConfig['seriesProviderPriority']>
    if (!saveSeriesProviderPriority(priority)) {
      setSeriesPrioritySave('failed')
      return
    }
    setConfig(loadMetadataConfig())
    setSeriesPrioritySave('saved')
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
    if (!inNativeShell()) {
      toast('Session artwork cleared. Offline cache is unavailable in the browser.')
      return
    }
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
          <div className="metadata-pref-control">
          <Switch
            checked={config.tmdbEnabled}
            onChange={(v) => updatePublicPreference('tmdbEnabled', v)}
            label="Enable TMDB"
          />
            {preferenceError('tmdbEnabled')}
          </div>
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
          <div className="metadata-pref-control">
          <Switch
            checked={config.tvmazeEnabled}
            onChange={(v) => updatePublicPreference('tvmazeEnabled', v)}
            label="Enable TVmaze"
          />
            {preferenceError('tvmazeEnabled')}
          </div>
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
          <div className="metadata-pref-control">
          <Switch
            checked={Boolean(config.tvdbEnabled)}
            onChange={(v) => updatePublicPreference('tvdbEnabled', v)}
            label="Enable TheTVDB"
          />
            {preferenceError('tvdbEnabled')}
          </div>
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
        <Row title="Artwork Source Preference" htmlFor="metadata-artwork-preference" hint="Your custom artwork always wins. The default is exact enriched metadata from enabled providers, then local/provider artwork. You can explicitly choose a different source priority. Guide keeps current broadcast artwork unless independently admitted artwork for that exact airing is available. A title-only metadata match cannot replace it.">
          <div className="metadata-pref-control">
          <select id="metadata-artwork-preference"
            className="text-input"
            style={{ padding: '6px 10px', fontSize: '0.85rem', width: '22rem', maxWidth: '100%' }}
            value={getArtworkSourcePreference(config.artworkSourcePreference)}
            onChange={(e) => updatePublicPreference('artworkSourcePreference', e.target.value as ArtworkSourcePreference)}
          >
            <option value="local-first">Local artwork first, then metadata, then provider</option>
            <option value="metadata-first">Enabled enriched metadata first (default), then local/provider</option>
            <option value="provider-first">Connected provider artwork first, metadata fallback</option>
          </select>
            {preferenceError('artworkSourcePreference')}
          </div>
        </Row>
        <Row title="TV Series Provider Priority" htmlFor="series-provider-priority" hint="Order in which enabled television metadata providers are queried with automatic fallback.">
          <div className="metadata-pref-control">
            <select
              id="series-provider-priority"
              className="text-input"
              style={{ padding: '6px 10px', fontSize: '0.85rem', minHeight: 44, width: '100%' }}
              value={(config.seriesProviderPriority || ['tmdb', 'tvmaze', 'tvdb']).join(',')}
              onChange={(e) => setSeriesPriority(e.currentTarget.value)}
            >
              <option value="tmdb,tvmaze,tvdb">TMDB then TVmaze then TheTVDB</option>
              <option value="tmdb,tvdb,tvmaze">TMDB then TheTVDB then TVmaze</option>
              <option value="tvmaze,tmdb,tvdb">TVmaze then TMDB then TheTVDB</option>
              <option value="tvmaze,tvdb,tmdb">TVmaze then TheTVDB then TMDB</option>
              <option value="tvdb,tmdb,tvmaze">TheTVDB then TMDB then TVmaze</option>
              <option value="tvdb,tvmaze,tmdb">TheTVDB then TVmaze then TMDB</option>
            </select>
            {seriesPrioritySave === 'failed' && <p className="field-error" role="alert" style={{ margin: 0, maxWidth: '32ch' }}>Could not save the TV series provider priority. The previous order is still in use.</p>}
            {seriesPrioritySave === 'saved' && <p role="status" style={{ margin: 0 }}>TV series provider priority saved.</p>}
          </div>
        </Row>
        <Row title="Metadata Language" htmlFor="metadata-language" hint="Preferred language for titles, descriptions, and localised posters where supported.">
          <div className="metadata-pref-control">
          <select id="metadata-language"
            className="text-input"
            style={{ padding: '6px 10px', fontSize: '0.85rem', width: '12rem', maxWidth: '100%' }}
            value={config.language || 'en-US'}
            onChange={(e) => updatePublicPreference('language', e.target.value)}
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
            {preferenceError('language')}
          </div>
        </Row>
        <Row title="Auto-enrich missing EPG artwork" hint="Automatically search enabled metadata providers for programmes that have no broadcaster icon.">
          <div className="metadata-pref-control">
          <Switch
            checked={config.autoEnrichEpg}
            onChange={(v) => updatePublicPreference('autoEnrichEpg', v)}
            label="Auto-enrich EPG artwork"
          />
            {preferenceError('autoEnrichEpg')}
          </div>
        </Row>
        <Row title="Prefer high-resolution artwork" hint="Use high-resolution posters (w500) and HD landscape backdrops (w1280) when available.">
          <div className="metadata-pref-control">
          <Switch
            checked={config.preferHighResPosters}
            onChange={(v) => updatePublicPreference('preferHighResPosters', v)}
            label="Prefer high-resolution artwork"
          />
            {preferenceError('preferHighResPosters')}
          </div>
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
                {progress.processed} / {progress.totalEligible} processed ({progress.succeeded} matched, {progress.failed} failed
                {progress.providerWarnings > 0 ? `, ${progress.providerWarnings} provider warning${progress.providerWarnings === 1 ? '' : 's'}` : ''}
                {progress.skipped > 0 ? `, ${progress.skipped} skipped` : ''})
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
