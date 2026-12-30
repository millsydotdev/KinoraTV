import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { InputControllerSettings } from '../../components/InputControllerSettings'
import { KPlayMark } from '../../components/KPlayMark'
import { ContextualTip } from '../../components/ContextualTip'
import { useToast } from '../../components/Toast'
import { Switch } from '../../components/ui'
import { WhatsNewModal } from '../../components/WhatsNewModal'
import { normalizeProgressPercent } from '../../components/design-system/Feedback'
import { getBundledBuildMaturity } from '../../lib/changelog'
import { evaluateServerCompatibility, useClientSync } from '../../lib/clientSync'
import { useAllFeatureFlags, type FlagCategory } from '../../lib/featureFlags'
import {
  APP_VERSION,
  checkForUpdates,
  getAppInfo,
  inNativeShell,
  installUpdate,
  isProduction,
  isStaging,
  restartApp,
  type AppInfo,
} from '../../lib/native'
import {
  createInitialUpdaterState,
  describeUpdaterStage,
  formatDownloadSize,
  recordUpdateHistory,
  reduceUpdateCheckResult,
  saveAutoCheckEnabled,
  savePendingUpdateVersion,
  UPDATE_RECEIPT_WARNING,
  saveUpdateChannel,
  validUpdateCommit,
  type UpdateChannel,
  type UpdaterState,
} from '../../lib/updaterState'
import { useStore } from '../../state/store'
import { TASK_FEEDBACK_LABELS, TASK_FEEDBACK_LEVELS, type TaskFeedbackDetail } from '../../lib/taskFeedback'
import { STAGING_UPDATES_DISABLED_MESSAGE, useOptionalUpdater } from '../../state/updater'
import { Group, Row } from './SettingsPrimitives'

type DesktopAlertPermission = NotificationPermission | 'unsupported'

function readDesktopAlertPermission(): DesktopAlertPermission {
  try {
    if (typeof window === 'undefined' || typeof window.Notification !== 'function') return 'unsupported'
    const permission = window.Notification.permission
    if (permission === 'granted' || permission === 'denied') return permission
    if (permission === 'default' && typeof window.Notification.requestPermission === 'function') return permission
    return 'unsupported'
  } catch {
    return 'unsupported'
  }
}

export function NotificationsSection() {
  const store = useStore()
  const { prefs, setPref, activeProfile, importPrefs } = store
  const [detailErrorProfile, setDetailErrorProfile] = useState<string | null>(null)
  const remindersCount = store.library.reminders?.length ?? 0
  const [permission, setPermission] = useState<DesktopAlertPermission>(readDesktopAlertPermission)
  const [requesting, setRequesting] = useState(false)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const requestingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const refresh = () => {
      if (requestingRef.current) return
      const next = readDesktopAlertPermission()
      setPermission(next)
      if (next !== 'default') setPermissionError(null)
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mountedRef.current = false
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const requestPermission = async () => {
    if (requestingRef.current) return
    const before = readDesktopAlertPermission()
    setPermission(before)
    if (before !== 'default') return
    requestingRef.current = true
    setRequesting(true)
    setPermissionError(null)
    try {
      await window.Notification.requestPermission()
      if (!mountedRef.current) return
      const next = readDesktopAlertPermission()
      setPermission(next)
      if (next === 'default') setPermissionError('Desktop alerts were not enabled. You can try again.')
    } catch {
      if (!mountedRef.current) return
      const next = readDesktopAlertPermission()
      setPermission(next)
      if (next === 'default') setPermissionError('Could not request desktop alert permission. Try again.')
    } finally {
      requestingRef.current = false
      if (mountedRef.current) setRequesting(false)
    }
  }

  return (
    <>
      <Group title="Programme Reminders">
        <Row id="set-notifications" title="Upcoming Programme Alerts" hint="Show on-screen alerts 5 minutes before scheduled programmes begin airing.">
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
        <Row id="set-task-feedback-detail" title="Background task detail" htmlFor="task-feedback-detail"
          hint="Choose what the Background Tasks menu shows. All levels keep the actual outcome visible.">
          <div className="settings-task-feedback-control">
            <select
              id="task-feedback-detail"
              className="select"
              aria-describedby={detailErrorProfile === activeProfile.id ? "task-feedback-detail-hint task-feedback-detail-error" : "task-feedback-detail-hint"}
              value={prefs.taskFeedbackDetail}
              onChange={(event) => {
                const detail = event.target.value as TaskFeedbackDetail
                if (!TASK_FEEDBACK_LEVELS.includes(detail)) return
                const saved = detail === prefs.taskFeedbackDetail || importPrefs({ taskFeedbackDetail: detail })
                setDetailErrorProfile(saved ? null : activeProfile.id)
              }}
            >
              {TASK_FEEDBACK_LEVELS.map((detail) => <option key={detail} value={detail}>{TASK_FEEDBACK_LABELS[detail]}</option>)}
            </select>
            <p id="task-feedback-detail-hint" className="faint">
              Essential shows status. Detailed adds known stages and results. Technical adds this profile’s operation references.
            </p>
            {detailErrorProfile === activeProfile.id && <p id="task-feedback-detail-error" className="field-error" role="alert">
              Could not save the background task detail. Your previous setting is still active.
            </p>}
          </div>
        </Row>
        <Row title="Desktop Alerts" hint="Use the device’s notification permission when available. On-screen alerts are independent.">
          <div>
            {permission === 'granted' ? (
              <span className="muted" role="status">Permission granted</span>
            ) : permission === 'denied' ? (
              <span className="muted" role="status">Blocked. Allow notifications in your browser or system settings.</span>
            ) : permission === 'unsupported' ? (
              <span className="muted" role="status">Desktop alerts are unavailable on this device.</span>
            ) : (
              <button type="button" className="btn btn-secondary btn-small" onClick={requestPermission} disabled={requesting}>
                {requesting ? 'Requesting permission…' : 'Enable Desktop Alerts'}
              </button>
            )}
            {permissionError && <p className="field-error" role="alert">{permissionError}</p>}
          </div>
        </Row>
      </Group>
    </>
  )
}

export function ShortcutsSection() {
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

export function PrivacySection() {
  const native = inNativeShell()
  const unavailable = 'Requires the desktop app'
  return (
    <>
      <Group title="Security & Network Boundaries">
        <Row id="set-privacy" title="Strict Guarded Resolver" hint="The desktop app checks destinations before making native network requests.">
          <span className="muted">{native ? 'Desktop resolver' : unavailable}</span>
        </Row>
        <Row title="Stream Address Obfuscation" hint="For supported native playback, the desktop app gives the player an opaque stream address.">
          <span className="muted">{native ? 'Native stream handles' : unavailable}</span>
        </Row>
        <Row title="Encrypted Credential Vault" hint="The encrypted local credential vault is a desktop feature.">
          <span className="muted">{native ? 'Local encrypted vault' : unavailable}</span>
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

type BuildInfoState = { info: AppInfo | null } | { error: string } | 'loading'

/** One owner for version and shell details from Rust; browser-only runs say so. */
function useBuildInfo(): BuildInfoState {
  const [state, setState] = useState<BuildInfoState>('loading')
  useEffect(() => {
    let live = true
    getAppInfo()
      .then((info) => { if (live) setState({ info }) })
      .catch((e: unknown) => { if (live) setState({ error: e instanceof Error ? e.message : 'Could not read app information.' }) })
    return () => { live = false }
  }, [])
  return state
}

function BuildRow({ state }: { state: BuildInfoState }) {
  const appDisplayName = isStaging() ? 'Kinora Staging' : 'Kinora'
  const envLabel = isStaging() ? 'Staging' : isProduction() ? 'Production' : 'Development'
  const native = inNativeShell()
  const info = state === 'loading' || 'error' in state ? null : state.info
  const buildRow = state === 'loading'
    ? <Row title={appDisplayName}><span className="muted">Reading build details…</span></Row>
    : 'error' in state
      ? <Row title={appDisplayName} hint={state.error}><span className="pending-tag">Unavailable</span></Row>
      : !info
        ? native
          ? <Row title={appDisplayName}><span className="pending-tag">Build details unavailable</span></Row>
          : <Row title={appDisplayName} hint={`Running in web browser (${envLabel}). Release maturity: ${getBundledBuildMaturity(APP_VERSION, 'preview')}. App updates are unavailable in a browser preview. Native revision and data directory are not available here.`}>
              <span className="muted tnum">v{APP_VERSION} ({envLabel} Preview)</span>
            </Row>
        : <Row title={info.name || appDisplayName} hint={`Native shell: Tauri ${info.tauriVersion} on ${info.os} (${info.arch}). Release maturity: ${getBundledBuildMaturity(info.version, info.profile)}.${info.commitHash ? ` Commit short ID: ${info.commitHash.slice(0, 8)}.` : ' Commit short ID: unavailable.'} Build mode: ${envLabel}.`}>
            <span className="muted tnum">v{info.version} ({info.profile}) [{envLabel}]{info.profile === 'debug' ? ' [Source / Development Build]' : ''}</span>
          </Row>
  // Native information can arrive after a search opens this route. Keep
  // the exact focusable owner mounted while its receipt is pending/refused.
  return (
    <>
      {buildRow}
      {(native || info) && (
        <Row title="Active data directory" hint="Storage location for sources, cached guides, and credentials.">
          {info?.dataDir
            ? <span className="muted tnum" style={{ fontSize: '0.8125rem', wordBreak: 'break-all' }}>{info.dataDir}</span>
            : <span className="muted" role="status">{state === 'loading' ? 'Reading data directory…' : 'Unavailable'}</span>}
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

export function UpdatesRow({ onOpenWhatsNew }: { onOpenWhatsNew?: () => void }) {
  const sharedUpdater = useOptionalUpdater()
  const [localUpd, setLocalUpd] = useState<UpdaterState>(() => createInitialUpdaterState(APP_VERSION))
  const clientSync = useClientSync()
  const toast = useToast()

  if (isStaging()) {
    return (
      <Row id="set-updates" title="Software updates" hint={STAGING_UPDATES_DISABLED_MESSAGE}>
        <span className="muted" role="status">{STAGING_UPDATES_DISABLED_MESSAGE}</span>
      </Row>
    )
  }

  const upd = sharedUpdater ? sharedUpdater.state : localUpd
  const androidUpdates = !isStaging() && typeof window !== 'undefined' ? (window as Window & { KinoraAndroidUpdates?: { isStoreManaged: () => boolean; check: (manual: boolean) => void } }).KinoraAndroidUpdates : undefined
  const androidStoreManaged = androidUpdates?.isStoreManaged() ?? false
  const nativeUpdateAvailable = inNativeShell()
  const updatePercent = upd.percent === null ? null : normalizeProgressPercent(upd.percent)

  const serverCompat = clientSync.serverInfo
    ? evaluateServerCompatibility(APP_VERSION, clientSync.serverInfo)
    : null

  const onChannelChange = (channel: UpdateChannel) => {
    if (isStaging()) return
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
    if (androidUpdates) { if (!androidStoreManaged) androidUpdates.check(true); return }
    if (sharedUpdater) {
      await sharedUpdater.checkNow({ force: true, silent: false })
      return
    }
    setLocalUpd((prev) => ({
      ...prev,
      stage: 'checking',
      error: null,
      message: isStaging() ? 'Checking the isolated Kinora staging channel...' : 'Checking official Kinora release channel...',
    }))
    try {
      const res = await checkForUpdates(null, isStaging() || upd.channel === 'prerelease', true)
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
    if (!upd.targetVersion || !validUpdateCommit(upd.buildCommit)) {
      const err = 'Refused to install update: missing exact release version or build commit. Check for updates again.'
      toast(err)
      setLocalUpd((prev) => ({ ...prev, stage: 'failed', error: err, message: err }))
      return
    }
    const expectedVersion = upd.targetVersion
    const expectedCommit = upd.buildCommit
    const allowPrereleases = isStaging() || upd.channel === 'prerelease'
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
            return { ...prev, stage: 'installing', signatureVerified: true, message: 'Waiting for the exact native installation receipt...' }
          }
          return prev
        })
      }, upd.manifestUrl, expectedVersion, expectedCommit, allowPrereleases)
      if (res.success && res.restartRequired === true && res.installedVersion === expectedVersion && res.installedBuildCommit === expectedCommit) {
        const receiptSaved = savePendingUpdateVersion({ kind: upd.sameVersionRefresh ? 'build' : 'version', version: expectedVersion, commit: expectedCommit })
        recordUpdateHistory({
          fromVersion: upd.currentVersion,
          toVersion: expectedVersion,
          stage: 'restartRequired',
          note: receiptSaved ? 'Verified and installed via Tauri updater; restart required.' : UPDATE_RECEIPT_WARNING,
        })
        toast(receiptSaved ? 'Update verified and installed. Restart Kinora to apply.' : UPDATE_RECEIPT_WARNING)
        setLocalUpd((prev) => ({
          ...prev,
          stage: 'restartRequired',
          signatureVerified: true,
          message: receiptSaved ? 'Update installed. Restart Kinora to apply the new version.' : UPDATE_RECEIPT_WARNING,
        }))
      } else {
        const err = res.error ?? (res.success ? 'Installation receipt did not match the selected release.' : 'Unknown installation error.')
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
          message: `Update installation could not be confirmed: ${err}`,
        }))
      }
    } catch (e) {
      const err = e instanceof Error ? e.message : 'Unknown error'
      toast(`Update installation failed: ${err}`)
      setLocalUpd((prev) => ({
        ...prev,
        stage: 'failed',
        error: err,
        message: `Update installation could not be confirmed: ${err}`,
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
        id="set-updates"
        title="Software updates"
        hint={androidUpdates ? (androidStoreManaged ? "Updates are managed by your app store." : "Stable signed Android updates use Android’s confirmation dialog.") : nativeUpdateAvailable ? `${describeUpdaterStage(upd.stage)}: ${upd.message} (Installed v${upd.currentVersion}. Last checked: ${lastCheckedText}.)` : "Update checks are available in the installed app, not in this browser preview."}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {nativeUpdateAvailable && isStaging() && <span className="muted" role="status">Staging channel (isolated from production)</span>}
            {nativeUpdateAvailable && !isStaging() && !androidUpdates && <select
              aria-label="Update release channel"
              className="select"
              value={upd.channel}
              disabled={isBusy}
              onChange={(e) => onChannelChange(e.target.value as UpdateChannel)}
              style={{ fontSize: '0.8125rem' }}
            >
              <option value="stable">Stable Channel</option>
              <option value="prerelease">Pre-release Channel</option>
            </select>}
            {!androidUpdates && upd.stage === 'restartRequired' && inNativeShell() && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => void onRestart()}
              >
                Restart Now to Apply
              </button>
            )}
            {!androidUpdates && upd.stage === 'available' && inNativeShell() && canSelfInstall && upd.hasSignature && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={isBusy}
                onClick={() => void onInstall()}
              >
                Download &amp; Install
              </button>
            )}
            {!androidUpdates && upd.stage === 'available' && externalUpdateUrl && (!inNativeShell() || !canSelfInstall) && (
              <a href={externalUpdateUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-small">
                {upd.installKind === 'android-apk'
                  ? 'Download APK'
                  : upd.installKind === 'linux-flatpak' || upd.installKind === 'linux-package'
                    ? 'View Release'
                    : 'Download update'}
              </a>
            )}
            {nativeUpdateAvailable && !androidStoreManaged && <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={isBusy}
              onClick={() => void onCheck()}
            >
              {upd.stage === 'checking' ? 'Checking...' : upd.stage === 'failed' ? 'Retry check' : 'Check for updates'}
            </button>}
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
          {!androidUpdates && (upd.stage === 'downloading' || upd.stage === 'verifying' || upd.stage === 'installing') && updatePercent !== null && (
            <div style={{ width: '240px', height: '6px', borderRadius: '4px', background: 'var(--surface-3, rgba(255,255,255,0.1))', overflow: 'hidden' }} role="progressbar" aria-valuenow={Math.round(updatePercent)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${updatePercent}%`, height: '100%', background: 'var(--accent)' }} />
            </div>
          )}
        </div>
      </Row>
      {!androidUpdates && upd.stage === 'available' && upd.targetVersion && (
        <Row
          recordKind="available-update"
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
      {nativeUpdateAvailable && !androidStoreManaged && <Row
        title="Automatic update checks"
        hint="Check the official Kinora GitHub release manifest at startup and periodically in the background. Updates are never installed without your confirmation."
      >
        <Switch
          label="Automatic update checks"
          checked={upd.autoCheckEnabled}
          onChange={onAutoCheckChange}
        />
      </Row>}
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

export function LabsSection() {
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
      <div id="set-feature-flags" tabIndex={-1} role="group" aria-label="Feature flags" data-preserve-route-focus style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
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

export function About() {
  const store = useStore()
  const sharedUpdater = useOptionalUpdater()
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const buildInfo = useBuildInfo()
  const appVersion = buildInfo === 'loading' || 'error' in buildInfo
    ? null : buildInfo.info?.version ?? APP_VERSION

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
            <Icon name="sparkles" size={14} /> What's New{appVersion ? ` in v${appVersion}` : ''}
          </button>
        </div>
        <ContextualTip>Open What's New to review exact bundled notes for this build, or browse history if those notes are unavailable. Development snapshots are not published releases, and feature tours start only when you choose them.</ContextualTip>
      </div>

      <Group title="This build">
        <BuildRow state={buildInfo} />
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
        key={store.activeProfile.id}
        open={whatsNewOpen}
        onClose={() => setWhatsNewOpen(false)}
        canStartFeatureTours={store.setupDone}
        profileId={store.activeProfile.id}
        version={appVersion}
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
