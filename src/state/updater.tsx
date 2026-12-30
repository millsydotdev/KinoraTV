import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { APP_VERSION, getAppInfo, checkForUpdates, inNativeShell, installUpdate, isStaging, restartApp } from '../lib/native'
import { useNotifications } from '../components/Notifications'
import {
  createInitialUpdaterState,
  loadDismissedUpdateVersion,
  readPendingUpdateRaw,
  parsePendingUpdate,
  validUpdateCommit,
  recordUpdateHistory,
  reduceUpdateCheckResult,
  saveAutoCheckEnabled,
  saveDismissedUpdateVersion,
  savePendingUpdateVersion,
  UPDATE_RECEIPT_WARNING,
  saveUpdateChannel,
  shouldShowUpdateNotification,
  updateDismissalKey,
  type UpdateChannel,
  type UpdaterState,
} from '../lib/updaterState'

const STARTUP_CHECK_DELAY_MS = 12_000
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours
export const STAGING_UPDATES_DISABLED_MESSAGE = 'Staging updates are disabled until a signed staging manifest is available.'

function openUpdatesView() {
  if (typeof window === 'undefined') return
  const nav = (window as unknown as { __kinora_navigate?: (to: string) => void }).__kinora_navigate
  if (typeof nav === 'function') {
    nav('/settings/about')
  } else {
    window.dispatchEvent(new CustomEvent('kinora:open-whats-new'))
  }
}

export interface UpdaterContextValue {
  state: UpdaterState
  notificationVisible: boolean
  isBusy: boolean
  setChannel: (channel: UpdateChannel) => void
  setAutoCheckEnabled: (enabled: boolean) => void
  checkNow: (opts?: { force?: boolean; silent?: boolean }) => Promise<void>
  downloadAndInstall: () => Promise<{ success: boolean; error?: string }>
  restartNow: () => Promise<void>
  dismissNotification: () => void
  /** For tests or diagnostics: clears any prior dismissal for the current available version. */
  resetDismissal: () => void
}

const UpdaterContext = createContext<UpdaterContextValue | null>(null)

export function UpdaterProvider({ children }: { children: ReactNode }) {
  const notifications = useNotifications()
  const notificationsRef = useRef(notifications)
  notificationsRef.current = notifications
  const [state, setState] = useState<UpdaterState>(() => createInitialUpdaterState(inNativeShell() ? 'unknown' : APP_VERSION))
  const checkInFlightRef = useRef(false)
  const installInFlightRef = useRef(false)
  const checkGenerationRef = useRef(0)
  const channelRef = useRef<UpdateChannel>(state.channel)
  channelRef.current = state.channel
  const announcedKeysRef = useRef(new Set<string>())
  const stateStageRef = useRef(state.stage)
  stateStageRef.current = state.stage
  const lastSuccessfulCheckRef = useRef(state.lastSuccessfulCheckAt)
  lastSuccessfulCheckRef.current = state.lastSuccessfulCheckAt
  const checkNowRef = useRef<(opts?: { force?: boolean; silent?: boolean }) => Promise<void>>(async () => {})
  const downloadAndInstallRef = useRef<() => Promise<{ success: boolean; error?: string }>>(async () => ({ success: false }))

  const confirmInstalledVersion = useCallback((versionLabel: string, note: string, version: string) => {
    recordUpdateHistory({
      fromVersion: 'previous',
      toVersion: version,
      stage: 'updated',
      note,
    })
    savePendingUpdateVersion(null)
    saveDismissedUpdateVersion(null)
    setState((prev) => ({
      ...prev,
      stage: 'updated',
      currentVersion: version,
      message: `Successfully updated to Kinora v${versionLabel}.`,
      dismissedVersion: null,
    }))
    notificationsRef.current.push(
      'Kinora updated',
      `Successfully updated to Kinora v${versionLabel}.`,
      {
        level: 'success',
        category: 'system',
        duration: 7000,
        dedupeKey: `update-confirmed:${versionLabel}`,
        action: {
          label: "What's New",
          run: () => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('kinora:open-whats-new'))
            }
          },
        },
      },
    )
  }, [])

  // Only fresh native app_info can confirm a post-restart receipt. No browser preview writes.
  useEffect(() => {
    if (!inNativeShell() || isStaging()) return
    const receipt = readPendingUpdateRaw()
    let active = true
    const generation = checkGenerationRef.current
    void getAppInfo().then((info) => {
      if (!active || !info || generation !== checkGenerationRef.current || installInFlightRef.current || checkInFlightRef.current) return
      setState((prev) => ({ ...prev, currentVersion: info.version }))
      if (!receipt || readPendingUpdateRaw() !== receipt) return
      const pending = parsePendingUpdate(receipt)
      if (!pending || pending.version !== info.version || !validUpdateCommit(pending.commit) || pending.commit !== info.commitHash) return
      const label = pending.commit ? `${info.version} (${pending.commit})` : info.version
      confirmInstalledVersion(label, `Verified native restart on Kinora v${label}.`, info.version)
    }).catch(() => { /* Keep an unavailable or ambiguous receipt for recovery. */ })
    return () => { active = false }
  }, [confirmInstalledVersion])

  const checkNow = useCallback(async (opts?: { force?: boolean; silent?: boolean }) => {
    if (!inNativeShell() || isStaging() || checkInFlightRef.current || installInFlightRef.current) return
    const android = !isStaging() && typeof window !== 'undefined' ? (window as Window & { KinoraAndroidUpdates?: { isStoreManaged: () => boolean; check: (manual: boolean) => void } }).KinoraAndroidUpdates : undefined
    if (android) {
      if (!android.isStoreManaged()) android.check(!opts?.silent)
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!opts?.silent) {
        setState((prev) => ({
          ...prev,
          stage: 'failed',
          error: 'Device is offline.',
          message: 'Update check failed: device is currently offline.',
          lastCheckedAt: new Date().toISOString(),
        }))
        notificationsRef.current.push(
          'Update check failed',
          'Device is currently offline.',
          {
            level: 'error',
            category: 'system',
            inAppOnly: true,
            dedupeKey: 'update-check-status',
            action: {
              label: 'Retry Check',
              run: () => {
                void checkNowRef.current({ force: true, silent: false })
              },
            },
          },
        )
      }
      return
    }

    checkInFlightRef.current = true
    const generation = checkGenerationRef.current
    const force = Boolean(opts?.force)
    const allowPrereleases = isStaging() || channelRef.current === 'prerelease'
    const dismissedBefore = loadDismissedUpdateVersion()

    if (!opts?.silent) {
      setState((prev) => ({
        ...prev,
        stage: 'checking',
        error: null,
        message:
          isStaging()
            ? 'Checking the isolated Kinora staging channel...'
            : allowPrereleases
              ? 'Checking official Kinora pre-release and stable channels...'
              : 'Checking official Kinora stable release channel...',
      }))
    }

    try {
      const res = await checkForUpdates(null, allowPrereleases, force)
      if (generation !== checkGenerationRef.current) return

      setState((prev) => {
        const next = reduceUpdateCheckResult(prev, res)
        // Manual check clears dismissal so user sees the update immediately
        if (!opts?.silent && next.stage === 'available') {
          saveDismissedUpdateVersion(null)
          return { ...next, dismissedVersion: null }
        }
        return next
      })

      if (!res) {
        if (!opts?.silent) {
          notificationsRef.current.push(
            'Update check failed',
            'No response received from the update service.',
            {
              level: 'error',
              category: 'system',
              inAppOnly: true,
              dedupeKey: 'update-check-status',
              action: {
                label: 'Retry',
                run: () => {
                  void checkNowRef.current({ force: true, silent: false })
                },
              },
            },
          )
        }
        return
      }

      if (res.status === 'available' && res.latestVersion) {
        notificationsRef.current.dismissByKey('update-check-status')
        const key = updateDismissalKey(res.latestVersion, res.buildCommit, res.sameVersionRefresh) ?? res.latestVersion
        const shouldToast = !opts?.silent || (dismissedBefore !== key && !announcedKeysRef.current.has(key))
        if (shouldToast) {
          announcedKeysRef.current.add(key)
          const label = res.sameVersionRefresh && res.buildCommit
            ? `Kinora v${res.latestVersion} (build ${res.buildCommit})`
            : `Kinora v${res.latestVersion}`
          const detail = res.canSelfInstall === false && res.installHint
            ? `${label} is available. ${res.installHint}`
            : `${label} is ready to download and install.`
          notificationsRef.current.push('Update available', detail, {
            level: 'info',
            category: 'system',
            duration: 7500,
            dedupeKey: `update-available:${key}`,
            action: {
              label: 'View Update',
              run: openUpdatesView,
            },
          })
        }
      } else if (!opts?.silent) {
        if (res.status === 'upToDate') {
          notificationsRef.current.dismissByKey('update-check-status')
          notificationsRef.current.push(
            'Software updates',
            `Kinora is up to date (v${res.currentVersion}).`,
            { level: 'success', category: 'system', inAppOnly: true, dedupeKey: 'update-check-status' },
          )
        } else if (res.status === 'unsupportedPlatform') {
          notificationsRef.current.push(
            'Update notice',
            res.error ?? `Release v${res.latestVersion ?? ''} does not include a package for ${res.platformKey}.`,
            { level: 'warning', category: 'system', inAppOnly: true, dedupeKey: 'update-check-status' },
          )
        } else if (res.status === 'error') {
          notificationsRef.current.push(
            'Update check failed',
            res.error ?? 'Could not reach update service.',
            {
              level: 'error',
              category: 'system',
              inAppOnly: true,
              dedupeKey: 'update-check-status',
              action: {
                label: 'Retry',
                run: () => {
                  void checkNowRef.current({ force: true, silent: false })
                },
              },
            },
          )
        }
      }
    } catch (err) {
      if (generation !== checkGenerationRef.current) return
      const msg = err instanceof Error ? err.message : 'Could not reach release server.'
      if (!opts?.silent) {
        setState((prev) => ({
          ...prev,
          stage: 'failed',
          error: msg,
          message: `Update check failed: ${msg}`,
          lastCheckedAt: new Date().toISOString(),
        }))
        notificationsRef.current.push(
          'Update check failed',
          msg,
          {
            level: 'error',
            category: 'system',
            inAppOnly: true,
            dedupeKey: 'update-check-status',
            action: {
              label: 'Retry Check',
              run: () => {
                void checkNowRef.current({ force: true, silent: false })
              },
            },
          },
        )
      }
    } finally {
      checkInFlightRef.current = false
    }
  }, [])
  checkNowRef.current = checkNow

  // Startup delayed check + periodic 6-hour background check + automatic reconnect recovery
  useEffect(() => {
    if (!state.autoCheckEnabled || !inNativeShell() || isStaging()) return

    const startupTimer = window.setTimeout(() => {
      void checkNow({ force: false, silent: true })
    }, STARTUP_CHECK_DELAY_MS)

    const periodicTimer = window.setInterval(() => {
      void checkNow({ force: false, silent: true })
    }, PERIODIC_CHECK_INTERVAL_MS)

    const onOnline = () => {
      if (stateStageRef.current === 'failed' || !lastSuccessfulCheckRef.current) {
        void checkNow({ force: false, silent: true })
      }
    }
    window.addEventListener('online', onOnline)

    return () => {
      window.clearTimeout(startupTimer)
      window.clearInterval(periodicTimer)
      window.removeEventListener('online', onOnline)
    }
  }, [state.autoCheckEnabled, state.channel, checkNow])

  const setChannel = useCallback((channel: UpdateChannel) => {
    if (isStaging() || channel === channelRef.current || installInFlightRef.current) return
    checkGenerationRef.current++
    saveUpdateChannel(channel)
    channelRef.current = channel
    setState((prev) => ({
      ...prev,
      channel,
      stage: 'idle',
      targetVersion: null,
      releaseDate: null,
      releaseNotes: null,
      downloadUrl: null,
      manifestUrl: null,
      releaseUrl: null,
      assetSizeBytes: null,
      hasSignature: false,
      signatureVerified: false,
      error: null,
      message: 'Release channel changed. Check for updates again.',
    }))
  }, [])

  const setAutoCheckEnabled = useCallback((enabled: boolean) => {
    if (isStaging()) return
    saveAutoCheckEnabled(enabled)
    setState((prev) => ({ ...prev, autoCheckEnabled: enabled }))
  }, [])

  const dismissNotification = useCallback(() => {
    setState((prev) => {
      const key = updateDismissalKey(prev.targetVersion, prev.buildCommit, prev.sameVersionRefresh)
      if (key) {
        saveDismissedUpdateVersion(key)
        notificationsRef.current.dismissByKey(`update-available:${key}`)
        return { ...prev, dismissedVersion: key }
      }
      return prev
    })
  }, [])

  const resetDismissal = useCallback(() => {
    saveDismissedUpdateVersion(null)
    setState((prev) => ({ ...prev, dismissedVersion: null }))
  }, [])

  const downloadAndInstall = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    if (isStaging()) return { success: false, error: STAGING_UPDATES_DISABLED_MESSAGE }
    if (installInFlightRef.current) {
      return { success: false, error: 'An update installation is already in progress.' }
    }
    if (checkInFlightRef.current) {
      return { success: false, error: 'Wait for the update check to finish before installing.' }
    }
    if (state.canSelfInstall === false) {
      const err =
        state.installHint ??
        'In-app self-update is not available for this package format. Download the latest release from GitHub.'
      notificationsRef.current.push('External update required', err, {
        level: 'info',
        category: 'system',
        duration: 7000,
        dedupeKey: 'update-install-external',
      })
      return { success: false, error: err }
    }
    if (!state.hasSignature) {
      const err = 'Refused to install update: missing cryptographic Minisign signature in release manifest.'
      setState((prev) => ({ ...prev, stage: 'failed', error: err, message: err }))
      notificationsRef.current.push('Update blocked', err, {
        level: 'error',
        category: 'system',
        duration: 7500,
        dedupeKey: 'update-install-error',
      })
      return { success: false, error: err }
    }

    if (!state.targetVersion || !validUpdateCommit(state.buildCommit)) {
      const err = 'Refused to install update: missing exact release version or build commit. Check for updates again.'
      setState((prev) => ({ ...prev, stage: 'failed', error: err, message: err }))
      return { success: false, error: err }
    }
    const expectedVersion = state.targetVersion
    const expectedCommit = state.buildCommit
    const allowPrereleases = isStaging() || channelRef.current === 'prerelease'
    installInFlightRef.current = true
    notificationsRef.current.dismissByKey('update-install-error')
    setState((prev) => ({
      ...prev,
      stage: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: prev.assetSizeBytes ?? 0,
      error: null,
      message: 'Downloading signed update package...',
    }))

    try {
      const res = await installUpdate(
        (progress) => {
          setState((prev) => {
            if (progress.stage === 'downloading') {
              return {
                ...prev,
                stage: 'downloading',
                percent: progress.percent ?? prev.percent,
                downloadedBytes: progress.downloadedBytes ?? prev.downloadedBytes,
                totalBytes: progress.totalBytes ?? prev.totalBytes,
                message:
                  progress.percent !== undefined
                    ? `Downloading update (${progress.percent}%)...`
                    : 'Downloading update...',
              }
            }
            if (progress.stage === 'downloaded') {
              return { ...prev, stage: 'downloaded', percent: 100, message: 'Download completed. Preparing verification...' }
            }
            if (progress.stage === 'verifying') {
              return { ...prev, stage: 'verifying', percent: 100, message: 'Verifying Minisign cryptographic signature...' }
            }
            if (progress.stage === 'verified') {
              return { ...prev, stage: 'verified', signatureVerified: true, message: 'Signature verified. Preparing installation...' }
            }
            if (progress.stage === 'installing') {
              return { ...prev, stage: 'installing', message: 'Installing verified update package...' }
            }
            if (progress.stage === 'restartRequired' || progress.stage === 'done') {
              return {
                ...prev,
                stage: 'installing',
                signatureVerified: true,
                message: 'Waiting for the exact native installation receipt...',
              }
            }
            return prev
          })
        },
        state.manifestUrl,
        expectedVersion,
        expectedCommit,
        allowPrereleases,
      )

      if (res.success && res.restartRequired === true && res.installedVersion && res.installedVersion === expectedVersion && res.installedBuildCommit === expectedCommit) {
        const installedVer = res.installedVersion
        const receiptSaved = savePendingUpdateVersion({
          kind: state.sameVersionRefresh ? 'build' : 'version',
          version: installedVer,
          commit: expectedCommit,
        })
        recordUpdateHistory({
          fromVersion: state.currentVersion,
          toVersion: installedVer,
          stage: 'restartRequired',
          note: receiptSaved ? 'Verified Minisign signature and installed via Tauri updater; restart required.' : UPDATE_RECEIPT_WARNING,
        })
        setState((prev) => ({
          ...prev,
          stage: 'restartRequired',
          signatureVerified: true,
          message: receiptSaved ? `Kinora v${installedVer} verified and installed. Restart Kinora to complete the upgrade.` : UPDATE_RECEIPT_WARNING,
        }))
        notificationsRef.current.push(
          'Update ready to apply',
          receiptSaved ? `Kinora v${installedVer} verified and installed. Restart to complete the upgrade.` : UPDATE_RECEIPT_WARNING,
          {
            level: receiptSaved ? 'success' : 'warning',
            category: 'system',
            duration: 9000,
            dedupeKey: `update-restart:${JSON.stringify([installedVer, state.buildCommit ?? null])}`,
            action: {
              label: 'Restart Now',
              run: () => {
                void restartApp()
              },
            },
          },
        )
        return { success: true }
      }

      const err = res.error ?? (res.success ? 'Installation receipt did not match the selected release.' : 'Unknown installation error.')
      recordUpdateHistory({
        fromVersion: state.currentVersion,
        toVersion: state.targetVersion ?? 'unknown',
        stage: 'failed',
        note: err,
      })
      setState((prev) => ({
        ...prev,
        stage: 'failed',
        error: err,
        message: `Update failed (current version v${prev.currentVersion} remains intact): ${err}`,
      }))
      notificationsRef.current.push(
        'Update failed',
        `${err} (v${state.currentVersion} remains intact).`,
        {
          level: 'error',
          category: 'system',
          duration: 7500,
          dedupeKey: 'update-install-error',
          action: {
            label: 'Retry Install',
            run: () => {
              void downloadAndInstallRef.current()
            },
          },
        },
      )
      return { success: false, error: err }
    } catch (e) {
      const err = e instanceof Error ? e.message : 'Update installation failed.'
      recordUpdateHistory({
        fromVersion: state.currentVersion,
        toVersion: state.targetVersion ?? 'unknown',
        stage: 'failed',
        note: err,
      })
      setState((prev) => ({
        ...prev,
        stage: 'failed',
        error: err,
        message: `Update failed (current version v${prev.currentVersion} remains intact): ${err}`,
      }))
      notificationsRef.current.push(
        'Update failed',
        `${err} (v${state.currentVersion} remains intact).`,
        {
          level: 'error',
          category: 'system',
          duration: 7500,
          dedupeKey: 'update-install-error',
          action: {
            label: 'Retry Install',
            run: () => {
              void downloadAndInstallRef.current()
            },
          },
        },
      )
      return { success: false, error: err }
    } finally {
      installInFlightRef.current = false
    }
  }, [
    state.canSelfInstall,
    state.installHint,
    state.hasSignature,
    state.manifestUrl,
    state.currentVersion,
    state.targetVersion,
    state.assetSizeBytes,
    state.sameVersionRefresh,
    state.buildCommit,
  ])
  downloadAndInstallRef.current = downloadAndInstall

  const restartNow = useCallback(async () => {
    if (isStaging()) return
    await restartApp()
  }, [])

  const isBusy =
    state.stage === 'checking' ||
    state.stage === 'downloading' ||
    state.stage === 'verifying' ||
    state.stage === 'installing'

  const notificationVisible = useMemo(() => !isStaging() && shouldShowUpdateNotification(state), [state])

  const value = useMemo<UpdaterContextValue>(
    () => ({
      state,
      notificationVisible,
      isBusy,
      setChannel,
      setAutoCheckEnabled,
      checkNow,
      downloadAndInstall,
      restartNow,
      dismissNotification,
      resetDismissal,
    }),
    [
      state,
      notificationVisible,
      isBusy,
      setChannel,
      setAutoCheckEnabled,
      checkNow,
      downloadAndInstall,
      restartNow,
      dismissNotification,
      resetDismissal,
    ],
  )

  return <UpdaterContext.Provider value={value}>{children}</UpdaterContext.Provider>
}

export function useUpdater(): UpdaterContextValue {
  const ctx = useContext(UpdaterContext)
  if (!ctx) {
    throw new Error('useUpdater must be used inside UpdaterProvider')
  }
  return ctx
}

/** Optional variant for isolated component/screen unit tests rendered without UpdaterProvider. */
export function useOptionalUpdater(): UpdaterContextValue | null {
  return useContext(UpdaterContext)
}
