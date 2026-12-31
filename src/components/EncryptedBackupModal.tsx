// EncryptedBackupModal.tsx - Encrypted backup creation and multi-step restoration wizard.
// Supports schema v3 containers with pre-flight inspection, cross-device migration, and selective restore.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useFocusTrap } from '../lib/useFocusTrap'
import { ToastContext } from './Toast'
import { StoreContext, type Library, type Prefs } from '../state/store'
import { useProfiles } from '../state/profiles'
import { parseCustomArtworkRecords } from '../state/customArtwork'
import { OPDS_CATALOGS_STORAGE_KEY, parseOpdsCatalogues } from '../state/opdsCatalogs'
import {
  BackupRestoreError,
  decryptBackupPayload,
  encryptBackupPayload,
  executeTransactionalRestore,
  hasRestorableBackupPreferences,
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
  dvrGetBackupConfiguration,
  dvrSaveConfig,
  dvrSaveRule,
  getLocalLibraries,
  inNativeShell,
  loadPodcastProfileVault,
  saveLocalLibrary,
  type DvrConfig,
  type SavedState,
  type SeriesRule,
} from '../lib/native'
import { readAuthoritativeBackupSources, readBackupNativeConfiguration, normalizedBackupSources } from '../lib/backupNativeConfiguration'
import { exportPortableMediaServers, planPortableMediaServerRestore } from '../lib/portableMediaServerBackup'
import { getBouquetStorageKey } from '../lib/bouquetManager'
import { getSmartCollectionStorageKey } from '../lib/smartCollections'
import { parseBackupBouquets, parseBackupSmartCollections } from '../lib/backupCollectionRestore'
import { hasRestorableEncryptedLibraryBackup, prepareEncryptedLibraryBackup, type EncryptedLibraryRestoreMode } from '../lib/backupLibraryRestore'
import { parseLocalMusicPlaylists, readLocalMusicPlaylists } from '../lib/localMusicPlaylists'
import { recordBackupHistory } from '../lib/encryptedBackup'
import { notifyCalibrationRestored, readCalibration } from '../lib/playerCalibration'
import { readSubtitleAppearance, subtitleAppearanceStorageEvent } from '../lib/subtitleAppearance'
import { aiVoiceConfigStorageKey, readAiVoiceConfigForBackup } from '../lib/voiceAndAgent'
import { readBookProgress, readingProgressStorageKey } from '../lib/bookParser'
import { podcastStorageKey, PODCAST_PROGRESS_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from '../lib/podcast/storage'
import './EncryptedBackupModal.css'

export interface EncryptedBackupModalProps {
  open: boolean
  onClose: () => void
  mode: 'export' | 'restore'
  onRestoreSuccess?: () => boolean | void
}

type BackupOwner={
  profileId:string
  profileEpoch:{profileId:string;epoch:number}|null
  durable:(string|null)[]
}
const OWNER_KEYS=['kinora.active_profile.v1','kinora.profiles.v1','kinora.parental_pin_secure.v1','kinora.parental_pin.v1'] as const
const ownerChanged='The active profile or backup review changed. Start again in the current profile.'

// A missing household section is not an empty one. Keep the original document
// for export and use the restore readers to reject data they cannot admit.
function exportSection(key: string, name: string, valid: (raw: string, data: unknown) => boolean) {
  const failure = new Error(`${name} could not be read safely. No vault file was created.`)
  const read = () => {
    try { return localStorage.getItem(key) } catch { throw failure }
  }
  const raw = read()
  let data: unknown = null
  if (raw !== null) {
    try { data = JSON.parse(raw) } catch { throw failure }
    if (!valid(raw, data)) throw failure
  }
  return {
    data,
    verify() {
      if (read() !== raw) throw new Error(`${name} changed. No vault file was created. Retry the export.`)
    },
  }
}
const ownersMatch=(a:BackupOwner,b:BackupOwner)=>a.profileId===b.profileId&&
  a.profileEpoch?.profileId===b.profileEpoch?.profileId&&a.profileEpoch?.epoch===b.profileEpoch?.epoch&&
  a.durable.every((value,index)=>value===b.durable[index])

const emptyRestoreSelection = (): Required<RestoreSelectionOptions> => ({
  restorePrefs: false, restoreLibrary: false, restoreSources: false, restoreBouquets: false,
  restoreSmartCollections: false, restorePersonalMedia: false, restoreCustomArtwork: false,
  restoreDvr: false, restoreMediaServers: false, restorePodcasts: false,
  restoreLocalMusicPlaylists: false, restoreOpds: false, restoreStalker: false,
})

function availableRestoreSections(payload: KinoraBackupPayload | null): Required<RestoreSelectionOptions> {
  const included = (...keys: Array<keyof KinoraBackupPayload>) =>
    Boolean(payload && keys.some(key => Object.hasOwn(payload, key) && payload[key] !== null && payload[key] !== undefined))
  const hasNewMediaServers = () => {
    if (!included('mediaServers') || (Array.isArray(payload?.mediaServers) && payload.mediaServers.length === 0)) return false
    try {
      let serial = 0
      const existing = JSON.parse(localStorage.getItem('kinora.media_servers.v1') ?? '[]')
      const plan = planPortableMediaServerRestore(payload?.mediaServers, existing, () => 'preview-restore-' + (++serial))
      // Conflicts and unreadable current storage still require explicit preflight refusal.
      return !plan.ok || plan.added > 0
    } catch { return true }
  }
  const hasPlaylists = () => {
    if (!included('localMusicPlaylists')) return false
    try { return parseLocalMusicPlaylists(payload?.localMusicPlaylists).length > 0 }
    catch { return true }
  }
  return {
    restorePrefs: hasRestorableBackupPreferences(payload),
    restoreLibrary: hasRestorableEncryptedLibraryBackup(payload?.library),
    restoreSources: included('nativeSourcesState', 'xtreamFallback') || Boolean(payload?.localLibraries?.length),
    restoreBouquets: included('bouquets'),
    restoreSmartCollections: included('smartCollections'),
    restorePersonalMedia: included('personalMedia'),
    restoreCustomArtwork: included('customArtwork'),
    restoreDvr: included('dvrConfig') || Boolean(Array.isArray(payload?.dvrRules) && payload.dvrRules.length),
    restoreMediaServers: hasNewMediaServers(),
    restorePodcasts: included('podcastSubscriptions', 'podcastProgress'),
    restoreLocalMusicPlaylists: hasPlaylists(),
    restoreOpds: included('opdsCatalogs', 'readingProgress'),
    restoreStalker: included('stalkerPortals'),
  }
}

function clearPasswordField(input: HTMLInputElement) {
  input.value = ''
  input.defaultValue = ''
}

// A parent close or wizard step change can detach the field before the
// dialog's layout cleanup. React 19 calls this cleanup on that exact node.
function clearPasswordOnDetach(input: HTMLInputElement | null) {
  if (!input) return
  return () => clearPasswordField(input)
}

export function EncryptedBackupModal({
  open,
  onClose,
  mode,
  onRestoreSuccess,
}: EncryptedBackupModalProps) {
  const store = useContext(StoreContext)
  const latestStore = useRef(store)
  latestStore.current = store
  const {getProfileOwnershipSnapshot,acquireProfileRestoreLease}=useProfiles()
  const activeId=store?.activeProfile?.id??'default'
  const renderedEpoch=getProfileOwnershipSnapshot()?.epoch??null
  const currentView=useRef({open,mode,activeId,getProfileOwnershipSnapshot})
  currentView.current={open,mode,activeId,getProfileOwnershipSnapshot}
  const request=useRef<symbol|null>(null)
  const inspectedOwner=useRef<BackupOwner|null>(null)
  const readOwner=():BackupOwner|null=>{
    try{
      const view=currentView.current
      if(!view.open)return null
      const profileEpoch=view.getProfileOwnershipSnapshot()
      const durable=OWNER_KEYS.map(key=>localStorage.getItem(key))
      // Context and durable owner must agree when an actual profile provider is present.
      if(profileEpoch&&(profileEpoch.profileId!==view.activeId||durable[0]!==view.activeId))return null
      return {profileId:view.activeId,profileEpoch,durable}
    }catch{return null}
  }
  const ownerIsCurrent=(original:BackupOwner)=>{
    const next=readOwner()
    return Boolean(next&&ownersMatch(original,next))
  }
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
  const [libraryMode, setLibraryMode] = useState<EncryptedLibraryRestoreMode>('merge')
  const [replaceLibraryConfirmed, setReplaceLibraryConfirmed] = useState(false)
  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  const [decryptedPayload, setDecryptedPayload] = useState<KinoraBackupPayload | null>(null)
  const [inspectionReport, setInspectionReport] = useState<BackupInspectionReport | null>(null)

  // The owner must choose sections on each newly inspected backup.
  const [options, setOptions] = useState<Required<RestoreSelectionOptions>>(emptyRestoreSelection)
  const available = availableRestoreSections(decryptedPayload)
  const hasLibraryData = available.restoreLibrary
  const hasOpdsData = available.restoreOpds
  const selectedOptions: Required<RestoreSelectionOptions> = emptyRestoreSelection()
  for (const key of Object.keys(selectedOptions) as Array<keyof RestoreSelectionOptions>) {
    selectedOptions[key] = available[key] && options[key]
  }
  const hasRestoreSelection = Object.values(selectedOptions).some(Boolean)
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

  const resetReview=(error:string|null=null)=>{
    inspectedOwner.current=null
    for (const input of dialogRef.current?.querySelectorAll<HTMLInputElement>('input[type="password"]') ?? []) clearPasswordField(input)
    setPassphrase('')
    setConfirmPassphrase('')
    setSelectedFile(null)
    setErrorMsg(error)
    setWizardStep(1)
    setDecryptedPayload(null)
    setInspectionReport(null)
    setLibraryMode('merge')
    setReplaceLibraryConfirmed(false)
    setOptions(emptyRestoreSelection())
    if(fileInputRef.current)fileInputRef.current.value=''
  }
  const close=()=>{resetReview();onClose()}
  useLayoutEffect(()=>{
    request.current=null
    setBusy(false)
    resetReview()
    return ()=>{
      request.current=null
      inspectedOwner.current=null
    }
  },[open,mode,activeId,renderedEpoch])
  const begin=()=>{
    if(request.current)return null
    const owner=readOwner()
    if(!owner){resetReview(ownerChanged);return null}
    const token=Symbol()
    const operationMode=currentView.current.mode
    request.current=token
    setBusy(true)
    const current=()=>request.current===token&&currentView.current.mode===operationMode&&ownerIsCurrent(owner)
    return {owner,current,finish:(staleMessage=ownerChanged)=>{
      if(request.current!==token)return
      if(!current())resetReview(staleMessage)
      request.current=null
      setBusy(false)
    }}
  }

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
    if (!store.readOwnedLibraryForBackup()) {
      setErrorMsg('The current library is unavailable. No vault file was created. Retry library access before exporting.')
      return
    }

    const operation=begin()
    if(!operation)return
    try {
      const profileId = operation.owner.profileId
      let bouquetData: unknown = null
      let xtreamFallbackData: unknown = null
      let smartCollectionsData: unknown = null

      const bqRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(getBouquetStorageKey(profileId)) : null
      if (bqRaw !== null) {
        bouquetData = parseBackupBouquets(JSON.parse(bqRaw))
        if (bouquetData === null) throw new Error('Current profile bouquets could not be backed up safely.')
      }

      try {
        const xtRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.xtream_fallback.v1') : null
        if (xtRaw) xtreamFallbackData = JSON.parse(xtRaw)
      } catch {}

      const scRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(getSmartCollectionStorageKey(profileId)) : null
      if (scRaw !== null) {
        smartCollectionsData = parseBackupSmartCollections(JSON.parse(scRaw))
        if (smartCollectionsData === null) throw new Error('Current profile smart collections could not be backed up safely.')
      }

      const artwork = exportSection('kinora.custom_artwork.v1', 'Custom artwork',
        (_, data) => parseCustomArtworkRecords(data) !== null)
      const opds = exportSection(OPDS_CATALOGS_STORAGE_KEY, 'OPDS catalogues',
        raw => parseOpdsCatalogues(raw) !== null)

      let mediaServersData: unknown = null
      let podcastData: unknown = null
      let podcastProgressData: unknown = null
      let stalkerData: unknown = null
      let platformConfigData: KinoraBackupPayload['platformConfig'] = undefined
      let whatsNewSeenData: string[] | undefined = undefined

      const msRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kinora.media_servers.v1') : null
      if (msRaw !== null) {
        mediaServersData = exportPortableMediaServers(JSON.parse(msRaw))
        if (mediaServersData === null) throw new Error('Media server addresses or configurations could not be backed up safely. Check for invalid or credential-bearing addresses.')
      }

      try {
        const podRaw = inNativeShell()
          ? await loadPodcastProfileVault(profileId)
          : typeof localStorage !== 'undefined' ? localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId)) : null
        if (podRaw !== null) podcastData = JSON.parse(podRaw)
      } catch {
        throw new Error('Podcast subscriptions could not be read safely. No vault file was created.')
      }

      try {
        const podProgRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId)) : null
        if (podProgRaw) podcastProgressData = JSON.parse(podProgRaw)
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
      const progressReceipt = readBookProgress(profileId)
      if (progressReceipt.status === 'blocked') throw new Error('Current profile reading progress could not be read safely. No vault file was created.')
      const readingProgressData = progressReceipt.entries
      const aiVoiceData = readAiVoiceConfigForBackup(profileId)
      if(!aiVoiceData)throw new Error('Current profile AI preferences could not be read safely. No vault file was created.')

      if(!operation.current())return
      const nativeConfiguration = await readBackupNativeConfiguration()

      if(!operation.current())return
      const currentStore=latestStore.current
      const currentLibrary=currentStore?.activeProfile.id===operation.owner.profileId ? currentStore.readOwnedLibraryForBackup() : null
      if (!currentLibrary)
        throw new Error('The current library is unavailable. No vault file was created. Retry library access before exporting.')
      // The owned read returns a fresh effective snapshot, not the rendered
      // placeholder or a stale React snapshot. Freeze it for async encryption.
      const backupLibrary=structuredClone(currentLibrary)
      const calibration=readCalibration(localStorage,profileId)
      if(!calibration)throw new Error('Current profile playback calibrations could not be read safely. No vault file was created.')
      const subtitleAppearance=readSubtitleAppearance(localStorage,profileId)
      if(subtitleAppearance.status!=='ready')throw new Error('Current profile subtitle appearance could not be read safely. No vault file was created.')
      const payload: KinoraBackupPayload = {
        app: 'Kinora',
        version: 3,
        exportedAt: new Date().toISOString(),
        prefs: store.prefs as unknown as Record<string, unknown>,
        library: backupLibrary as unknown as Record<string, unknown>,
        userPreferences: store.userPreferences?.preferences as unknown as Record<string, unknown>,
        ...(calibration.raw!==null ? {playbackCalibration:calibration.document} : {}),
        ...(subtitleAppearance.raw!==null ? {subtitleAppearance:{version:2,...subtitleAppearance.value}} : {}),
        personalMedia: store.mediaLibrary?.exportPersonalLibrary?.(),
        bouquets: bouquetData,
        xtreamFallback: xtreamFallbackData,
        smartCollections: smartCollectionsData,
        customArtwork: artwork.data,
        ...nativeConfiguration,
        mediaServers: mediaServersData,
        podcastSubscriptions: podcastData,
        podcastProgress: podcastProgressData,
        ...(localMusicPlaylists.length ? { localMusicPlaylists } : {}),
        opdsCatalogs: opds.data,
        readingProgress: readingProgressData,
        stalkerPortals: stalkerData,
        platformConfig: platformConfigData,
        aiVoiceConfig: aiVoiceData,
        whatsNewSeen: whatsNewSeenData,
        deviceInfo: {
          platform: typeof navigator !== 'undefined' ? navigator.platform : 'Unknown',
          version: APP_VERSION,
        },
      }

      const encryptedBuffer = await encryptBackupPayload(payload, passphrase)
      if(!operation.current())return
      const finishedStore=latestStore.current
      const finishedLibrary=finishedStore?.activeProfile.id===operation.owner.profileId ? finishedStore.readOwnedLibraryForBackup() : null
      if (!finishedLibrary || JSON.stringify(finishedLibrary)!==JSON.stringify(backupLibrary))
        throw new Error('The current library changed or is unavailable. No vault file was created. Retry the export.')
      const finishedCalibration=readCalibration(localStorage,profileId)
      if(!finishedCalibration || finishedCalibration.raw!==calibration.raw)
        throw new Error('Current profile playback calibrations changed or are unavailable. No vault file was created. Retry the export.')
      const finishedSubtitle=readSubtitleAppearance(localStorage,profileId)
      if(finishedSubtitle.status!=='ready'||finishedSubtitle.raw!==subtitleAppearance.raw)
        throw new Error('Current profile subtitle appearance changed or is unavailable. No vault file was created. Retry the export.')
      artwork.verify()
      opds.verify()
      triggerBackupDownload(encryptedBuffer, 'kinora-vault')
      recordBackupHistory('export', APP_VERSION, `Download requested: ${Array.isArray(nativeConfiguration.savedSources) ? nativeConfiguration.savedSources.length + ' sources' : 'browser profile data (native configuration excluded)'} and ${backupLibrary.favourites.length} favourites`,operation.owner.profileId)
      toast('Encrypted backup download requested.')
      close()
    } catch (err: unknown) {
      if(operation.current())setErrorMsg(err instanceof Error ? err.message : 'Encryption failed.')
    } finally {
      operation.finish()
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

    const operation=begin()
    if(!operation)return
    try {
      const buffer = await selectedFile.arrayBuffer()
      if(!operation.current())return
      const payload = await decryptBackupPayload(buffer, passphrase)
      if(!operation.current())return

      const missingPaths: string[] = []
      let localAvailabilityUnconfirmed = false
      if (Array.isArray(payload.localLibraries) && payload.localLibraries.length > 0) {
        const paths = payload.localLibraries.flatMap((l) => l.folders?.length ? l.folders : (l.path ? [l.path] : []))
        try {
          const existsFlags = await checkLocalPathsExist(paths)
          paths.forEach((p, idx) => {
            if (existsFlags[idx] === false) missingPaths.push(p)
          })
        } catch {
          localAvailabilityUnconfirmed = true
        }
      }

      if(!operation.current())return
      const report = inspectBackupPayload(payload, missingPaths)
      if (localAvailabilityUnconfirmed) {
        report.compatibility.warnings.push('Local media folder availability could not be verified. Use the native app with available paths, or deselect Sources to restore other sections.')
        report.compatibility.migrationNeeded = true
      }

      // Review and restore use the inspected payload. Back keeps the selected
      // file but requires another explicit passphrase before a new inspection.
      setPassphrase('')
      inspectedOwner.current=operation.owner
      setDecryptedPayload(payload)
      setInspectionReport(report)
      setLibraryMode('merge')
      setReplaceLibraryConfirmed(false)
      setOptions(emptyRestoreSelection())
      setWizardStep(2)
    } catch (err: unknown) {
      if(operation.current())setErrorMsg(err instanceof Error ? err.message : 'Decryption failed.')
    } finally {
      operation.finish()
    }
  }

  const handleExecuteRestore = async () => {
    if (!decryptedPayload || !store || !hasRestoreSelection || inspectionReport?.compatibility.isCompatible === false ||
        (hasLibraryData && options.restoreLibrary && libraryMode === 'replace' && !replaceLibraryConfirmed)) return
    setErrorMsg(null)
    const reviewOwner=inspectedOwner.current
    if(!reviewOwner||!ownerIsCurrent(reviewOwner)){resetReview(ownerChanged);return}
    const operation=begin()
    if(!operation)return

    const lease=acquireProfileRestoreLease(operation.owner.profileEpoch)
    if(!lease){
      setErrorMsg('Another restoration or profile operation is in progress. Wait and retry.')
      operation.finish()
      return
    }
    // Acquire the real profile lease first, so an in-flight restoration is
    // reported as busy, not mislabeled as unavailable storage. No writer or
    // transaction starts until the owned library has a fresh receipt.
    if (!store.readOwnedLibraryForRestore(lease)) {
      setErrorMsg('The current library is unavailable. No vault changes were made. Retry library access before restoring.')
      lease.release()
      operation.finish()
      return
    }
    const mutationOwnerCurrent=()=>lease.isCurrent()&&(operation.owner.profileEpoch!==null||ownerIsCurrent(operation.owner))
    const profileId = operation.owner.profileId
    const progressKey = readingProgressStorageKey(profileId)

    let dvrBackupSnapshot: ReturnType<typeof dvrGetBackupConfiguration> | undefined
    const readDvrBackupSnapshot = () => dvrBackupSnapshot ??= dvrGetBackupConfiguration()
    const touchesNativeSources=Boolean(selectedOptions.restoreSources&&decryptedPayload.nativeSourcesState&&typeof decryptedPayload.nativeSourcesState==='object')
    let sourceWriterOwned=false,sourceWriteAttempted=false
    let calibrationCommitted=false,subtitleAppearanceCommitted=false
    let sourceRestoreStatus='Source restoration was interrupted; verify current settings.'
    try {
      // Canonical user preference writes must use the current store's receipt;
      // historical versionless backup sections are admitted as version 1 only.
      const preferencePayload = selectedOptions.restorePrefs ? decryptedPayload.userPreferences : undefined
      const preferenceValue = preferencePayload && typeof preferencePayload==='object' && !Array.isArray(preferencePayload) && !Object.hasOwn(preferencePayload,'version')
        ? {...preferencePayload,version:1} : preferencePayload
      const preferenceReceipt = preferencePayload ? store.userPreferences.preparePreferenceRestore(preferenceValue,lease.preferenceWriteLease) : null
      if(preferencePayload&&!preferenceReceipt) throw Error('Current user preferences could not be admitted. No backup changes were made.')
      if(touchesNativeSources){
        if(typeof store.beginBackupSourceRestore!=='function')throw Error('Saved source restoration is unavailable. No changes were made.')
        sourceWriterOwned=await store.beginBackupSourceRestore(lease)
        if(!sourceWriterOwned)throw Error('Saved sources are busy or unverified. Finish source updates and retry. No changes were made.')
      }
      await executeTransactionalRestore<
        Prefs,
        Library,
        ReturnType<NonNullable<typeof store.mediaLibrary>['exportPersonalLibrary']>,
        SavedState,
        DvrConfig,
        SeriesRule
      >(decryptedPayload, selectedOptions, {
        profileId,
        isCurrentOwner:()=>operation.current()&&mutationOwnerCurrent(),
        isMutationLeaseCurrent:mutationOwnerCurrent,
        ...(preferenceReceipt?{userPreferenceRestore:{
          apply:()=>store.userPreferences.applyPreparedPreferenceRestore(preferenceReceipt),
          verifyAndPublish:()=>store.userPreferences.publishPreparedPreferenceRestore(preferenceReceipt),
          recover:()=>store.userPreferences.recoverPreparedPreferenceRestore(preferenceReceipt),
        }}:{}),
        progressStorageKey: progressKey,
        aiVoiceStorageKey: aiVoiceConfigStorageKey(profileId),
        storage: typeof localStorage !== 'undefined' ? localStorage : null,
        getPrefs: () => store.prefs,
        ...(typeof store.readBackupPrefsReceipt==='function'?{readPrefsReceipt:()=>store.readBackupPrefsReceipt(lease)}:{}),
        importPrefs: (p) => store.importPrefs(p,lease),
        getLibrary: () => {
          // Restore targets local owned storage, never the merged paired
          // projection displayed by the app or an earlier render.
          const owned=store.readOwnedLibraryForRestore(lease)
          if (!owned) throw new Error('Could not verify current library before restoring. No changes were made.')
          return owned
        },
        readLibraryReceipt:()=>store.readBackupLibraryReceipt(lease),
        restoreLibraryReceipt:(previousRaw,expectedWrittenRaw)=>store.restoreBackupLibraryReceipt(previousRaw,expectedWrittenRaw,lease),
        importLibrary: (l) => store.importLibrary(l,lease),
        prepareLibrary: (backup, current) => prepareEncryptedLibraryBackup(backup, current, libraryMode),
        importPersonalMedia: store.mediaLibrary
          ? (m) => store.mediaLibrary.importPersonalLibrary(m).success
          : undefined,
        loadSources: () => readAuthoritativeBackupSources(),
        saveSources: (saved) => {
          sourceWriteAttempted=true
          if(!sourceWriterOwned)throw Error('Saved source writer was not acquired.')
          return store.saveBackupSources(saved,lease)
        },
        ...(sourceWriterOwned?{normalizeSourcesReceipt:normalizedBackupSources}:{}),
        requireLocalFolderWriteReceipt:true,
        getLocalLibraries: () => {
          if (!inNativeShell()) throw new Error('Local folder restoration requires the native app.')
          return getLocalLibraries({ requireReceipt: true, requireDurableReceipt: true })
        },
        saveLocalLibrary: (lib) => saveLocalLibrary(lib),
        deleteLocalLibrary: (id) => deleteLocalLibrary(id),
        checkLocalPathsExist: (paths) => checkLocalPathsExist(paths),
        dvrGetConfig: async () => (await readDvrBackupSnapshot()).config,
        dvrReadCurrentConfig:async()=> (await dvrGetBackupConfiguration()).config,
        dvrReadCurrentRules:async()=> (await dvrGetBackupConfiguration()).rules,
        dvrSaveConfig: (cfg) => dvrSaveConfig(cfg),
        dvrGetRules: async () => (await readDvrBackupSnapshot()).rules,
        dvrSaveRule: (rule) => dvrSaveRule(rule),
        dvrDeleteRule: (id) => dvrDeleteRule(id),
      })

      calibrationCommitted=Boolean(selectedOptions.restorePrefs && decryptedPayload.playbackCalibration !== undefined && mutationOwnerCurrent())
      subtitleAppearanceCommitted=Boolean(selectedOptions.restorePrefs && decryptedPayload.subtitleAppearance !== undefined && mutationOwnerCurrent())
      sourceRestoreStatus='Source settings were restored and verified in durable storage.'
      // A completed transaction still belongs to its original profile when the
      // view unmounts. Keep the durable receipt, but never close/toast a stale UI.
      if(!mutationOwnerCurrent())return
      recordBackupHistory(
        'restore',
        decryptedPayload.deviceInfo?.version ?? APP_VERSION,
        `Restored backup from ${decryptedPayload.exportedAt.slice(0, 10)}`,
        operation.owner.profileId,
      )
      if(!operation.current())return
      const setupSaved = onRestoreSuccess?.()
      toast(setupSaved === false
        ? 'Encrypted backup restored, but Setup could not save completion. Resume Setup to finish; do not restore again.'
        : 'Encrypted backup restored and migrated successfully.')
      close()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Restore failed.'
      sourceRestoreStatus=err instanceof BackupRestoreError&&err.rollbackComplete
        ? 'Restore failed; the verified changes from this attempt were reverted.'
        : 'Restore failed or could not be verified; review current settings.'
      if(!operation.current())return
      if (err instanceof BackupRestoreError) {
        const recovery = err.rollbackComplete
          ? 'The changes made by this attempt were reverted.'
          : 'Some changes could not be reverted. Review your current settings and data before retrying.'
        setErrorMsg(`Restore failed. ${recovery} ${msg}`)
      } else {
        setErrorMsg(`Restore failed: ${msg}`)
      }
    } finally {
      // A route/modal dismissal never releases a still-running restore. Keep
      // the renderer-wide lease through the engine's entire rollback/finally.
      if(sourceWriterOwned)store.finishBackupSourceRestore(sourceWriteAttempted,sourceRestoreStatus)
      lease.release()
      if(calibrationCommitted||subtitleAppearanceCommitted){
        // A completed restore may close this modal before the lease releases.
        // Check the actual profile epoch and durable registry, not modal open.
        try {
          const snapshot=currentView.current.getProfileOwnershipSnapshot()
          if(snapshot?.profileId===profileId && snapshot.epoch===operation.owner.profileEpoch?.epoch &&
            OWNER_KEYS.every((key,index)=>localStorage.getItem(key)===operation.owner.durable[index])){
            if(calibrationCommitted)notifyCalibrationRestored(profileId)
            if(subtitleAppearanceCommitted)window.dispatchEvent(new CustomEvent(subtitleAppearanceStorageEvent,{detail:{profileId}}))
          }
        } catch { /* Do not publish a stale or unreadable owner. */ }
      }
      operation.finish('Profile or review changed during restoration. Review current data before retrying.')
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="enc-backup-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || busy) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) close()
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
            onClick={close}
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
              {!inNativeShell() && <p className="enc-backup-note">Browser backups exclude native saved sources, local folder definitions and DVR configuration. Use the desktop app for those settings.</p>}

              <div className="enc-backup-field">
                <label className="enc-backup-label" htmlFor="enc-pass">
                  Passphrase (minimum 4 characters)
                </label>
                <input
                  id="enc-pass"
                  ref={clearPasswordOnDetach}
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
                  ref={clearPasswordOnDetach}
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
                onClick={close}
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
                  ref={clearPasswordOnDetach}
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
                onClick={close}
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
                  <span className="enc-stat-lbl">{!decryptedPayload?.nativeSourcesState && Array.isArray(decryptedPayload?.savedSources) && decryptedPayload.savedSources.length > 0 ? 'Source summaries (not restorable)' : 'Sources'}</span>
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
                    checked={selectedOptions.restoreSources}
                    disabled={!available.restoreSources}
                    onChange={(e) => setOptions({ ...options, restoreSources: e.target.checked })}
                  />
                  <span>Sources, Playlists, EPG Guides, Mappings, and Local Folders{!available.restoreSources && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restorePrefs}
                    disabled={!available.restorePrefs}
                    onChange={(e) => setOptions({ ...options, restorePrefs: e.target.checked })}
                  />
                  <span>Preferences and Themes{decryptedPayload?.playbackCalibration !== undefined && ', including saved playback calibrations'}{decryptedPayload?.subtitleAppearance !== undefined && ', including saved subtitle appearance'}{!available.restorePrefs && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreLibrary}
                    disabled={!hasLibraryData}
                    onChange={(e) => setOptions({ ...options, restoreLibrary: e.target.checked })}
                  />
                  <span>Personal Library (Favourites, Watchlist, Watch Progress){!hasLibraryData && ' (not included in a restorable form)'}</span>
                </label>
                {hasLibraryData && options.restoreLibrary && (
                  <fieldset className="enc-library-mode">
                    <legend>Personal library restore method</legend>
                    <label className="enc-checkbox-row">
                      <input type="radio" name="enc-library-mode" checked={libraryMode === 'merge'}
                        onChange={() => { setLibraryMode('merge'); setReplaceLibraryConfirmed(false) }} />
                      <span>Merge personal library (keep existing entries)</span>
                    </label>
                    <label className="enc-checkbox-row">
                      <input type="radio" name="enc-library-mode" checked={libraryMode === 'replace'}
                        onChange={() => { setLibraryMode('replace'); setReplaceLibraryConfirmed(false) }} />
                      <span>Replace included personal library sections</span>
                    </label>
                    <p className="enc-backup-note">Merge keeps current progress and collections on conflicts. Replace changes only sections included in this backup; included empty sections clear their contents.</p>
                    {libraryMode === 'replace' && <label className="enc-checkbox-row">
                      <input type="checkbox" checked={replaceLibraryConfirmed} onChange={e => setReplaceLibraryConfirmed(e.target.checked)} />
                      <span>I understand included library sections will replace my current entries.</span>
                    </label>}
                  </fieldset>
                )}
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreBouquets}
                    disabled={!available.restoreBouquets}
                    onChange={(e) => setOptions({ ...options, restoreBouquets: e.target.checked })}
                  />
                  <span>Custom Bouquets and Channel Packages{!available.restoreBouquets && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreSmartCollections}
                    disabled={!available.restoreSmartCollections}
                    onChange={(e) => setOptions({ ...options, restoreSmartCollections: e.target.checked })}
                  />
                  <span>Smart Collections and Dynamic Groupings{!available.restoreSmartCollections && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreCustomArtwork}
                    disabled={!available.restoreCustomArtwork}
                    onChange={(e) => setOptions({ ...options, restoreCustomArtwork: e.target.checked })}
                  />
                  <span>Custom Artwork Assignments{!available.restoreCustomArtwork && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreDvr}
                    disabled={!available.restoreDvr}
                    onChange={(e) => setOptions({ ...options, restoreDvr: e.target.checked })}
                  />
                  <span>DVR Recording Rules and Storage Configuration{!available.restoreDvr && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restorePersonalMedia}
                    disabled={!available.restorePersonalMedia}
                    onChange={(e) => setOptions({ ...options, restorePersonalMedia: e.target.checked })}
                  />
                  <span>Personal Media Library, Saved Resources, and Ratings{!available.restorePersonalMedia && ' (not included in a restorable form)'}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreMediaServers}
                    disabled={!available.restoreMediaServers}
                    onChange={(e) => setOptions({ ...options, restoreMediaServers: e.target.checked })}
                  />
                  <span>Personal Media Servers (Jellyfin, Emby, Plex){!available.restoreMediaServers && ' (no new connections in this backup)'}</span>
                </label>
                {selectedOptions.restoreMediaServers && <p className="enc-backup-note">Existing connections are preserved. New server addresses require fresh sign-in in Sources &gt; Media Servers. Credentials and sync history are not restored.</p>}
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restorePodcasts}
                    disabled={!available.restorePodcasts}
                    onChange={(e) => setOptions({ ...options, restorePodcasts: e.target.checked })}
                  />
                  <span>Podcast Subscriptions and Playback Progress{!available.restorePodcasts && ' (not included in a restorable form)'}</span>
                </label>
                {available.restoreLocalMusicPlaylists && <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreLocalMusicPlaylists}
                    disabled={!available.restoreLocalMusicPlaylists}
                    onChange={(e) => setOptions({ ...options, restoreLocalMusicPlaylists: e.target.checked })}
                  />
                  <span>Local Music Playlists (track references only)</span>
                </label>}
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreOpds}
                    disabled={!hasOpdsData}
                    onChange={(e) => setOptions({ ...options, restoreOpds: e.target.checked })}
                  />
                  <span>OPDS Book Catalogs and Reading Progress{!hasOpdsData && " (not included in this backup)"}</span>
                </label>
                <label className="enc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedOptions.restoreStalker}
                    disabled={!available.restoreStalker}
                    onChange={(e) => setOptions({ ...options, restoreStalker: e.target.checked })}
                  />
                  <span>Stalker / MAG Portal Configurations{!available.restoreStalker && ' (not included in a restorable form)'}</span>
                </label>
              </div>

              <p className="enc-backup-note">Choose only the sections you intend to restore. Other selected sections may overwrite existing settings or source records.</p>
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
              <button type="button" className="btn btn-ghost btn-small" onClick={close} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleExecuteRestore}
                disabled={busy || !hasRestoreSelection || inspectionReport?.compatibility.isCompatible === false || (hasLibraryData && options.restoreLibrary && libraryMode === 'replace' && !replaceLibraryConfirmed)}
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
