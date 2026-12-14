import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { APP_VERSION, checkForUpdates, inNativeShell, installUpdate, restartApp } from '../lib/native'
import { useNotifications } from '../components/Notifications'
import {
  createInitialUpdaterState,
  loadDismissedUpdateVersion,
  loadPendingUpdateVersion,
  recordUpdateHistory,
  reduceUpdateCheckResult,
  saveAutoCheckEnabled,
  saveDismissedUpdateVersion,
  savePendingUpdateVersion,
  saveUpdateChannel,
  shouldShowUpdateNotification,
  updateDismissalKey,
  type UpdateChannel,
  type UpdaterState,
} from '../lib/updaterState'

const STARTUP_CHECK_DELAY_MS = 12_000
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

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
  const [state, setState] = useState<UpdaterState>(() => createInitialUpdaterState(APP_VERSION))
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

  const confirmInstalledVersion = useCallback((versionLabel: string, note: string) => {
    recordUpdateHistory({
      fromVersion: 'previous',
      toVersion: versionLabel,
      stage: 'updated',
      note,
    })
    savePendingUpdateVersion(null)
    saveDismissedUpdateVersion(null)
    setState((prev) => ({
      ...prev,
      stage: 'updated',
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

  // Confirm post-restart installation on startup when running the newly installed version
  useEffect(() => {
    const pending = loadPendingUpdateVersion()
    if (pending && pending === APP_VERSION) {
      confirmInstalledVersion(APP_VERSION, `Verified restart on Kinora v${APP_VERSION}.`)
    }
  }, [confirmInstalledVersion])

  const checkNow = useCallback(async (opts?: { force?: boolean; silent?: boolean }) => {
    if (!inNativeShell() || checkInFlightRef.current || installInFlightRef.current) return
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
    const allowPrereleases = channelRef.current === 'prerelease'
    const dismissedBefore = loadDismissedUpdateVersion()

    if (!opts?.silent) {
      setState((prev) => ({
        ...prev,
        stage: 'checking',
        error: null,
        message:
          allowPrereleases
            ? 'Checking official Kinora pre-release and stable channels...'
            : 'Checking official Kinora stable release channel...',
      }))
    }

    try {
      const res = await checkForUpdates(null, allowPrereleases, force)
      if (generation !== checkGenerationRef.current) return

      // Confirm same-version maintenance refresh after restart once Rust reports the running commit
      const pending = loadPendingUpdateVersion()
      if (
        pending &&
        res?.currentBuildCommit &&
        pending === `${APP_VERSION}+${res.currentBuildCommit}`
      ) {
        confirmInstalledVersion(
          `${APP_VERSION} (${res.currentBuildCommit})`,
          `Verified restart on Kinora v${APP_VERSION} build ${res.currentBuildCommit}.`,
        )
      }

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
  }, [confirmInstalledVersion])
  checkNowRef.current = checkNow

  // Startup delayed check + periodic 6-hour background check + automatic reconnect recovery
  useEffect(() => {
    if (!state.autoCheckEnabled || !inNativeShell()) return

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
    if (channel === channelRef.current) return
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
                stage: 'restartRequired',
                signatureVerified: true,
                message: 'Update verified and installed. Restart Kinora to apply the new version.',
              }
            }
            return prev
          })
        },
        state.manifestUrl,
      )

      if (res.success) {
        const installedVer = res.installedVersion ?? state.targetVersion ?? 'latest'
        const pendingKey =
          state.sameVersionRefresh && state.buildCommit
            ? `${installedVer}+${state.buildCommit}`
            : installedVer
        savePendingUpdateVersion(pendingKey)
        recordUpdateHistory({
          fromVersion: state.currentVersion,
          toVersion: installedVer,
          stage: 'restartRequired',
          note: 'Verified Minisign signature and installed via Tauri updater; restart required.',
        })
        setState((prev) => ({
          ...prev,
          stage: 'restartRequired',
          signatureVerified: true,
          message: `Kinora v${installedVer} verified and installed. Restart Kinora to complete the upgrade.`,
        }))
        notificationsRef.current.push(
          'Update ready to apply',
          `Kinora v${installedVer} verified and installed. Restart to complete the upgrade.`,
          {
            level: 'success',
            category: 'system',
            duration: 9000,
            dedupeKey: `update-restart:${pendingKey}`,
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

      const err = res.error ?? 'Unknown installation error.'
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
    await restartApp()
  }, [])

  const isBusy =
    state.stage === 'checking' ||
    state.stage === 'downloading' ||
    state.stage === 'verifying' ||
    state.stage === 'installing'

  const notificationVisible = useMemo(() => shouldShowUpdateNotification(state), [state])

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
