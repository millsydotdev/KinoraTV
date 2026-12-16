// EncryptedBackupModal.tsx - Encrypted backup creation and multi-step restoration wizard.
// Supports schema v3 containers with pre-flight inspection, cross-device migration, and selective restore.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useFocusTrap } from '../lib/useFocusTrap'
import { ToastContext } from './Toast'
import { StoreContext, type Library, type Prefs } from '../state/store'
import {
  BackupRestoreError,
  decryptBackupPayload,
  encryptBackupPayload,
  executeTransactionalRestore,
  inspectBackupPayload,
  triggerBackupDownload,
  type KinoraBackupPayload,
  type BackupInspectionReport,
  type RestoreSelectionOptions,
} from '../lib/encryptedBackup'
import {
  APP_VERSION,
  checkLocalPathsExist,
  deleteLocalLibrary,
  dvrDeleteRule,
  dvrGetConfig,
  dvrGetRules,
  dvrSaveConfig,
  dvrSaveRule,
  getLocalLibraries,
  loadSources,
  inNativeShell,
  loadPodcastProfileVault,
  saveLocalLibrary,
  saveSources,
  type DvrConfig,
  type SavedState,
  type SeriesRule,
} from '../lib/native'
import { readLocalMusicPlaylists } from '../lib/localMusicPlaylists'
import { recordBackupHistory } from '../lib/encryptedBackup'
import { AI_VOICE_CONFIG_STORAGE_KEY, loadAiVoiceConfig } from '../lib/voiceAndAgent'
import { loadAllBookProgress, readingProgressStorageKey } from '../lib/bookParser'
import { podcastStorageKey, PODCAST_PROGRESS_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from '../lib/podcast/storage'
import './EncryptedBackupModal.css'

export interface EncryptedBackupModalProps {
  open: boolean
  onClose: () => void
  mode: 'export' | 'restore'
  onRestoreSuccess?: () => boolean | void
}

export function EncryptedBackupModal({
  open,
  onClose,
  mode,
  onRestoreSuccess,
}: EncryptedBackupModalProps) {
  const store = useContext(StoreContext)
  const pushToast = useContext(ToastContext)
  const toast = (msg: string) => {
    pushToast?.(msg)
  }

  // Common state
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Restore wizard state
  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  const [decryptedPayload, setDecryptedPayload] = useState<KinoraBackupPayload | null>(null)
  const [inspectionReport, setInspectionReport] = useState<BackupInspectionReport | null>(null)

  // Selective restore options
  const [options, setOptions] = useState<RestoreSelectionOptions>({
    restorePrefs: true,
    restoreLibrary: true,
    restoreSources: true,
    restoreBouquets: true,
    restoreSmartCollections: true,
    restorePersonalMedia: true,
    restoreCustomArtwork: true,
    restoreDvr: true,
    restoreMediaServers: true,
    restorePodcasts: true,
    restoreLocalMusicPlaylists: true,
    restoreOpds: true,
    restoreStalker: true,
  })

  const hasOpdsData = Boolean(decryptedPayload?.opdsCatalogs || decryptedPayload?.readingProgress)
  const hasRestoreSelection = Boolean(decryptedPayload) && (
    options.restorePrefs ||
    options.restoreLibrary ||
    options.restoreSources ||
    options.restoreBouquets ||
    options.restoreSmartCollections ||
    options.restorePersonalMedia ||
    options.restoreCustomArtwork !== false ||
    options.restoreDvr !== false ||
    options.restoreMediaServers !== false ||
    options.restorePodcasts !== false ||
    (decryptedPayload?.localMusicPlaylists !== undefined && options.restoreLocalMusicPlaylists !== false) ||
    (hasOpdsData && options.restoreOpds !== false) ||
    options.restoreStalker !== false
  )
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const reviewHeadingRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return
    if (!dialog.open) dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus="true"]')?.focus()
    return () => { if (dialog.open) dialog.close() }
  }, [open, mode])
  useFocusTrap(dialogRef, open)
  useLayoutEffect(() => {
    if (open && mode === 'restore' && wizardStep === 2) reviewHeadingRef.current?.focus()
  }, [open, mode, wizardStep])

  useEffect(() => {
    if (open) {
      setPassphrase('')
      setConfirmPassphrase('')
      setSelectedFile(null)
      setErrorMsg(null)
      setBusy(false)
      setWizardStep(1)
      setDecryptedPayload(null)
      setInspectionReport(null)
    }
  }, [open, mode])

  if (!open) return null

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    if (passphrase.length < 4) {
      setErrorMsg('Passphrase must be at least 4 characters long.')
      return
    }

    if (passphrase !== confirmPassphrase) {
      setErrorMsg('Passphrases do not match.')
      return
    }

    if (!store) {
      setErrorMsg('Store context is unavailable.')
      return
    }

    setBusy(true)
    try {
      const profileId = store.activeProfile?.id ?? 'default'
      let bouquetData: unknown = null
      let xtreamFallbackData: unknown = null
      let smartCollectionsData: unknown = null
      let customArtworkData: unknown = null

      try {
        const bqRaw =
          typeof localStorage !== 'undefined'
            ? localStorage.getItem(`kinora.bouquet_config.v1.${profileId}`) ?? localStorage.getItem('kinora.bouquet_config.v1.default')
            : null
        if (bqRaw) bouquetData = JSON.parse(bqRaw)
      } catch {}

      try {
        const xtRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.xtream_fallback.v1') : null
        if (xtRaw) xtreamFallbackData = JSON.parse(xtRaw)
      } catch {}

      try {
        const scRaw =
          typeof localStorage !== 'undefined'
            ? localStorage.getItem(`kinora.smart_collections.v1.${profileId}`) ?? localStorage.getItem('kinora.smart_collections.v1.default')
            : null
        if (scRaw) smartCollectionsData = JSON.parse(scRaw)
      } catch {}

      try {
        const artRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.custom_artwork.v1') : null
        if (artRaw) customArtworkData = JSON.parse(artRaw)
      } catch {}

      let mediaServersData: unknown = null
      let podcastData: unknown = null
      let podcastProgressData: unknown = null
      let opdsData: unknown = null
      let stalkerData: unknown = null
      let platformConfigData: KinoraBackupPayload['platformConfig'] = undefined
      let whatsNewSeenData: string[] | undefined = undefined

      try {
        const msRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.media_servers.v1') : null
        if (msRaw) {
          const parsed = JSON.parse(msRaw)
          if (Array.isArray(parsed)) {
            mediaServersData = parsed.map((s: Record<string, unknown>) => ({
              ...s,
              password: s.password ? '[PROTECTED]' : undefined,
              authToken: s.authToken ? '[PROTECTED]' : undefined,
            }))
          } else {
            mediaServersData = parsed
          }
        }
      } catch {}

      try {
        if (inNativeShell()) {
          const podRaw = await loadPodcastProfileVault(profileId)
          if (podRaw) podcastData = JSON.parse(podRaw)
        } else {
          const podRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId)) : null
          if (podRaw) podcastData = JSON.parse(podRaw)
        }
      } catch {}

      try {
        const podProgRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId)) : null
        if (podProgRaw) podcastProgressData = JSON.parse(podProgRaw)
      } catch {}

      try {
        const opdsRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.opds.catalogs.v1') : null
        if (opdsRaw) opdsData = JSON.parse(opdsRaw)
      } catch {}

      try {
        const stkRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.stalker.portals.v1') : null
        if (stkRaw) stalkerData = JSON.parse(stkRaw)
      } catch {}

      try {
        if (typeof localStorage !== 'undefined') {
          const modeVal = localStorage.getItem('kinora.platform.mode.v1')
          const serverUrlVal = localStorage.getItem('kinora.platform.serverUrl.v1')
          if (modeVal || serverUrlVal) {
            platformConfigData = {
              mode: modeVal ?? 'standalone',
              serverUrl: serverUrlVal ?? null,
            }
          }
          const wnRaw = localStorage.getItem('kinora.whats_new_seen.v1')
          if (wnRaw) {
            const parsedWn = JSON.parse(wnRaw)
            if (Array.isArray(parsedWn)) whatsNewSeenData = parsedWn.filter((v): v is string => typeof v === 'string')
          }
        }
      } catch {}

      const localMusicPlaylists = readLocalMusicPlaylists(localStorage, profileId)
      const readingProgressData = loadAllBookProgress(profileId)
      const aiVoiceData = loadAiVoiceConfig()

      const [nativeLoaded, localLibs] = await Promise.all([
        loadSources().catch(() => null),
        getLocalLibraries().catch(() => []),
      ])

      const payload: KinoraBackupPayload = {
        app: 'Kinora',
        version: 3,
        exportedAt: new Date().toISOString(),
        prefs: store.prefs as unknown as Record<string, unknown>,
        library: store.library as unknown as Record<string, unknown>,
        userPreferences: store.userPreferences?.preferences as unknown as Record<string, unknown>,
        personalMedia: store.mediaLibrary?.exportPersonalLibrary?.(),
        bouquets: bouquetData,
        xtreamFallback: xtreamFallbackData,
        smartCollections: smartCollectionsData,
        customArtwork: customArtworkData,
        dvrRules: store.seriesRules ?? [],
        dvrConfig: store.dvrConfig ?? null,
        localLibraries: localLibs.map((lib) => ({
          id: lib.id,
          name: lib.name,
          folders: lib.folders,
          mediaType: lib.mediaType,
          lastScannedAt: lib.lastScannedAt,
          autoScan: lib.autoScan,
          scanIntervalHours: lib.scanIntervalHours,
        })),
        mediaServers: mediaServersData,
        podcastSubscriptions: podcastData,
        podcastProgress: podcastProgressData,
        ...(localMusicPlaylists.length ? { localMusicPlaylists } : {}),
        opdsCatalogs: opdsData,
        readingProgress: readingProgressData,
        stalkerPortals: stalkerData,
        platformConfig: platformConfigData,
        aiVoiceConfig: aiVoiceData,
        whatsNewSeen: whatsNewSeenData,
        nativeSourcesState: nativeLoaded ?? undefined,
        guideMappings: store.mappings ?? [],
        savedSources: store.playlists.map((p) => ({
          id: p.id,
          name: p.name,
          label: p.label,
          origin: p.origin,
          channelCount: p.channels.length,
          addedAt: p.addedAt,
        })),
        deviceInfo: {
          platform: typeof navigator !== 'undefined' ? navigator.platform : 'Unknown',
          version: APP_VERSION,
        },
      }

      const encryptedBuffer = await encryptBackupPayload(payload, passphrase)
      triggerBackupDownload(encryptedBuffer, 'kinora-vault')
      recordBackupHistory('export', APP_VERSION, `Exported ${store.playlists.length} sources and ${store.library.favourites.length} favourites`)
      toast('Encrypted backup (.kinorabackup) downloaded successfully.')
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Encryption failed.'
      setErrorMsg(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    if (!selectedFile) {
      setErrorMsg('Please select a .kinorabackup file to restore.')
      return
    }

    if (!passphrase) {
      setErrorMsg('Please enter the decryption passphrase.')
      return
    }

    setBusy(true)
    try {
      const buffer = await selectedFile.arrayBuffer()
      const payload = await decryptBackupPayload(buffer, passphrase)

      const missingPaths: string[] = []
      if (Array.isArray(payload.localLibraries) && payload.localLibraries.length > 0) {
        const paths = payload.localLibraries.flatMap((l) => l.folders?.length ? l.folders : (l.path ? [l.path] : []))
        const existsFlags = await checkLocalPathsExist(paths)
        paths.forEach((p, idx) => {
          if (existsFlags[idx] === false) missingPaths.push(p)
        })
      }

      const report = inspectBackupPayload(payload, missingPaths)

      setDecryptedPayload(payload)
      setInspectionReport(report)
      setWizardStep(2)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Decryption failed.'
      setErrorMsg(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleExecuteRestore = async () => {
    if (!decryptedPayload || !store || !hasRestoreSelection || inspectionReport?.compatibility.isCompatible === false) return
    setErrorMsg(null)
    setBusy(true)

    const profileId = store.activeProfile?.id ?? 'default'
    const progressKey = readingProgressStorageKey(profileId)

    try {
      await executeTransactionalRestore<
        Prefs,
        Library,
        ReturnType<NonNullable<typeof store.mediaLibrary>['exportPersonalLibrary']>,
        SavedState,
        DvrConfig,
        SeriesRule
      >(decryptedPayload, options, {
        profileId,
        progressStorageKey: progressKey,
        aiVoiceStorageKey: AI_VOICE_CONFIG_STORAGE_KEY,
        storage: typeof localStorage !== 'undefined' ? localStorage : null,
        getPrefs: () => store.prefs,
        importPrefs: (p) => store.importPrefs(p),
        getLibrary: () => store.library,
        importLibrary: (l) => store.importLibrary(l),
        importPersonalMedia: store.mediaLibrary
          ? (m) => store.mediaLibrary.importPersonalLibrary(m).success
          : undefined,
        loadSources: async () => {
          const loaded = await loadSources()
          if (!loaded) return null
          return {
            sources: loaded.sources,
            guides: loaded.guides,
            mappings: loaded.mappings,
            ...(loaded.xtreamSources ? { xtreamSources: loaded.xtreamSources } : {}),
          }
        },
        saveSources: (saved) => saveSources(saved),
        getLocalLibraries: () => getLocalLibraries(),
        saveLocalLibrary: (lib) => saveLocalLibrary(lib),
        deleteLocalLibrary: (id) => deleteLocalLibrary(id),
        checkLocalPathsExist: (paths) => checkLocalPathsExist(paths),
        dvrGetConfig: () => dvrGetConfig(),
        dvrSaveConfig: (cfg) => dvrSaveConfig(cfg),
        dvrGetRules: () => dvrGetRules(),
        dvrSaveRule: (rule) => dvrSaveRule(rule),
        dvrDeleteRule: (id) => dvrDeleteRule(id),
      })

      recordBackupHistory(
        'restore',
        decryptedPayload.deviceInfo?.version ?? APP_VERSION,
        `Restored backup from ${decryptedPayload.exportedAt.slice(0, 10)}`,
      )
      const setupSaved = onRestoreSuccess?.()
      toast(setupSaved === false
        ? 'Encrypted backup restored, but Setup could not save completion. Resume Setup to finish; do not restore again.'
        : 'Encrypted backup restored and migrated successfully.')
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Restore failed.'
      if (err instanceof BackupRestoreError) {
        const recovery = err.rollbackComplete
          ? 'The changes made by this attempt were reverted.'
          : 'Some changes could not be reverted. Review your current settings and data before retrying.'
        setErrorMsg(`Restore failed. ${recovery} ${msg}`)
      } else {
        setErrorMsg(`Restore failed: ${msg}`)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="enc-backup-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || busy) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
      }}
    >
      <div className="enc-backup-modal-content">
        <div className="enc-backup-header">
          <div className="enc-backup-title" id={titleId}>
            <Icon name={mode === 'export' ? 'lock' : 'shield'} size={20} />
            <span>
              {mode === 'export'
                ? 'Create Encrypted Backup (.kinorabackup)'
                : 'Restore Encrypted Backup (.kinorabackup)'}
            </span>
          </div>
          <button
            type="button"
            className="enc-backup-close"
            onClick={onClose}
            aria-label="Close dialog"
            disabled={busy}
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {mode === 'export' ? (
          <form onSubmit={handleExport}>
            <div className="enc-backup-body">
              <p className="enc-backup-note">
                Protect your configuration, sources, bouquets, and media library with AES-GCM 256-bit encryption. Local music playlists include track references, not music files. A passphrase is required to restore this file.
              </p>

              <div className="enc-backup-field">
                <label className="enc-backup-label" htmlFor="enc-pass">
                  Passphrase (minimum 4 characters)
                </label>
                <input
                  id="enc-pass"
                  type="password"
                  className="enc-backup-input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter a secure passphrase..."
                  data-autofocus="true"
                  required
                />
              </div>

              <div className="enc-backup-field">
                <label className="enc-backup-label" htmlFor="enc-pass-confirm">
                  Confirm Passphrase
                </label>
                <input
                  id="enc-pass-confirm"
                  type="password"
                  className="enc-backup-input"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Repeat your passphrase..."
                  required
                />
              </div>

              {errorMsg && <div role="alert" className="enc-backup-error">{errorMsg}</div>}
            </div>

            <div className="enc-backup-footer">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-small"
                disabled={busy || !passphrase || !confirmPassphrase}
              >
                {busy ? 'Encrypting...' : 'Export Vault File'}
              </button>
            </div>
          </form>
        ) : wizardStep === 1 ? (
          <form onSubmit={handleInspect}>
            <div className="enc-backup-body">
              <div className="enc-wizard-step">Step 1 of 2: Unlock Backup File</div>
              <p className="enc-backup-note">
                Select your .kinorabackup container and enter the decryption passphrase to inspect and migrate your data.
              </p>

              <div className="enc-backup-field">
                <label className="enc-backup-label">Select Backup File</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".kinorabackup,application/octet-stream"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) setSelectedFile(f)
                  }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-small enc-backup-file"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="folder" size={16} />
                  <span>{selectedFile ? selectedFile.name : 'Browse for .kinorabackup file...'}</span>
                </button>
              </div>

              <div className="enc-backup-field">
                <label className="enc-backup-label" htmlFor="restore-pass">
                  Decryption Passphrase
                </label>
                <input
                  id="restore-pass"
                  type="password"
                  className="enc-backup-input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter the passphrase used during export..."
                  data-autofocus="true"
                  required
                />
              </div>

              {errorMsg && <div role="alert" className="enc-backup-error">{errorMsg}</div>}
            </div>

            <div className="enc-backup-footer">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-small"
                disabled={busy || !selectedFile || !passphrase}
              >
                {busy ? 'Verifying...' : 'Inspect Backup & Continue'}
              </button>
            </div>
          </form>
        ) : (
          <div>
            <div className="enc-backup-body">
              <div ref={reviewHeadingRef} tabIndex={-1} className="enc-wizard-step">Step 2 of 2: Pre-Flight Review & Migration</div>

              {inspectionReport?.compatibility.warnings.length ? (
                <div className="enc-warning-box">
                  {inspectionReport.compatibility.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              ) : null}

              <div className="enc-inspection-grid">
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.sources ?? 0}</span>
                  <span className="enc-stat-lbl">Sources</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.guides ?? 0}</span>
                  <span className="enc-stat-lbl">EPG Guides</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.favourites ?? 0}</span>
                  <span className="enc-stat-lbl">Favourites</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.history ?? 0}</span>
                  <span className="enc-stat-lbl">History & Resume</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.watchlist ?? 0}</span>
                  <span className="enc-stat-lbl">Watchlist Items</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.bouquets ?? 0}</span>
                  <span className="enc-stat-lbl">Bouquets</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.customArtwork ?? 0}</span>
                  <span className="enc-stat-lbl">Custom Artwork</span>
                </div>
                <div className="enc-stat-card">
                  <span className="enc-stat-val">{inspectionReport?.itemCounts.dvrRules ?? 0}</span>
                  <span className="enc-stat-lbl">DVR Rules</span>
                </div>
              </div>

              {decryptedPayload?.localMusicPlaylists !== undefined && <p className="enc-backup-note">
                Local music playlists: {inspectionReport?.itemCounts.localMusicPlaylists ?? 'could not be read'}. Restore applies to the active profile and keeps unrelated playlists already there.
              </p>}

              <label className="enc-backup-label" style={{ marginTop: '4px' }}>
                Select Components to Restore
              </label>
              <div className="enc-options-list">
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreSources}
                    onChange={(e) => setOptions({ ...options, restoreSources: e.target.checked })}
                  />
                  <span>Sources, Playlists, EPG Guides, Mappings, and Local Folders</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restorePrefs}
                    onChange={(e) => setOptions({ ...options, restorePrefs: e.target.checked })}
                  />
                  <span>Preferences, Themes, and Playback Calibration</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreLibrary}
                    onChange={(e) => setOptions({ ...options, restoreLibrary: e.target.checked })}
                  />
                  <span>Personal Library (Favourites, Watchlist, Watch Progress)</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreBouquets}
                    onChange={(e) => setOptions({ ...options, restoreBouquets: e.target.checked })}
                  />
                  <span>Custom Bouquets and Channel Packages</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreSmartCollections}
                    onChange={(e) => setOptions({ ...options, restoreSmartCollections: e.target.checked })}
                  />
                  <span>Smart Collections and Dynamic Groupings</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreCustomArtwork !== false}
                    onChange={(e) => setOptions({ ...options, restoreCustomArtwork: e.target.checked })}
                  />
                  <span>Custom Artwork Assignments</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreDvr !== false}
                    onChange={(e) => setOptions({ ...options, restoreDvr: e.target.checked })}
                  />
                  <span>DVR Recording Rules and Storage Configuration</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restorePersonalMedia !== false}
                    onChange={(e) => setOptions({ ...options, restorePersonalMedia: e.target.checked })}
                  />
                  <span>Personal Media Library, Saved Resources, and Ratings</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreMediaServers !== false}
                    onChange={(e) => setOptions({ ...options, restoreMediaServers: e.target.checked })}
                  />
                  <span>Personal Media Servers (Jellyfin, Emby, Plex)</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restorePodcasts !== false}
                    onChange={(e) => setOptions({ ...options, restorePodcasts: e.target.checked })}
                  />
                  <span>Podcast Subscriptions and Playback Progress</span>
                </label>
                {decryptedPayload?.localMusicPlaylists !== undefined && <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreLocalMusicPlaylists !== false}
                    onChange={(e) => setOptions({ ...options, restoreLocalMusicPlaylists: e.target.checked })}
                  />
                  <span>Local Music Playlists (track references only)</span>
                </label>}
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={hasOpdsData && options.restoreOpds !== false}
                    disabled={!hasOpdsData}
                    onChange={(e) => setOptions({ ...options, restoreOpds: e.target.checked })}
                  />
                  <span>OPDS Book Catalogs and Reading Progress{!hasOpdsData && " (not included in this backup)"}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={options.restoreStalker !== false}
                    onChange={(e) => setOptions({ ...options, restoreStalker: e.target.checked })}
                  />
                  <span>Stalker / MAG Portal Configurations</span>
                </label>
              </div>

              {!hasRestoreSelection && <p className="enc-backup-note" role="status" id="restore-selection-required">Select at least one section to restore.</p>}
              {errorMsg && <div role="alert" className="enc-backup-error">{errorMsg}</div>}
            </div>

            <div className="enc-backup-footer">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setWizardStep(1)}
                disabled={busy}
              >
                Back
              </button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleExecuteRestore}
                disabled={busy || !hasRestoreSelection || inspectionReport?.compatibility.isCompatible === false}
                aria-describedby={hasRestoreSelection ? undefined : 'restore-selection-required'}
              >
                {busy ? 'Restoring...' : 'Apply Restoration & Migrate'}
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  )
}
