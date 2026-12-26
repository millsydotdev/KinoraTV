// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdaterProvider, useUpdater } from './updater'
import { NotificationProvider } from '../components/Notifications'
import { UpdateNotificationBanner } from '../components/UpdateNotificationBanner'
import { WhatsNewModal, hasPendingWhatsNew, hasSeenWhatsNew, prepareWhatsNewForStartup } from '../components/WhatsNewModal'
import {
  UPDATE_AUTO_CHECK_KEY,
  UPDATE_CHANNEL_KEY,
  UPDATE_DISMISSED_KEY,
  UPDATE_HISTORY_KEY,
  UPDATE_PENDING_VERSION_KEY,
  loadUpdateHistory,
} from '../lib/updaterState'
import { APP_VERSION, type UpdateCheckResult, type UpdateInstallProgress, type UpdateInstallResult } from '../lib/native'
import changelogData from '../data/changelog.json'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const nativeMocks = vi.hoisted(() => ({
  inside: true,
  checkForUpdates: vi.fn<
    (endpoint?: string | null, allowPrereleases?: boolean, force?: boolean) => Promise<UpdateCheckResult | null>
  >(),
  installUpdate: vi.fn<
    (onProgress?: (p: UpdateInstallProgress) => void, manifestUrl?: string | null) => Promise<UpdateInstallResult>
  >(),
  restartApp: vi.fn<() => Promise<void>>(),
}))

vi.mock('../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/native')>()
  return {
    ...actual,
    inNativeShell: () => nativeMocks.inside,
    checkForUpdates: (...args: [string | null | undefined, boolean | undefined, boolean | undefined]) =>
      nativeMocks.checkForUpdates(...args),
    installUpdate: (...args: [((p: UpdateInstallProgress) => void) | undefined, string | null | undefined]) =>
      nativeMocks.installUpdate(...args),
    restartApp: () => nativeMocks.restartApp(),
  }
})

let root: Root | null = null
let host: HTMLDivElement | null = null

async function mount(node: ReactNode) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(node)
  })
}

async function clickButton(textOrLabel: string) {
  const buttons = Array.from(document.querySelectorAll('button'))
  const btn = buttons.find(
    (b) => b.textContent?.trim() === textOrLabel || b.getAttribute('aria-label') === textOrLabel,
  )
  if (!btn) {
    throw new Error(`Button "${textOrLabel}" not found. Found: ${buttons.map((b) => b.textContent?.trim()).join(', ')}`)
  }
  await act(async () => {
    btn.click()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function textOf(testId: string): string {
  return document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? ''
}

function UpdaterHarness({ onViewReleaseNotes }: { onViewReleaseNotes?: () => void }) {
  const upd = useUpdater()
  return (
    <div>
      <UpdateNotificationBanner onViewReleaseNotes={onViewReleaseNotes ?? (() => {})} />
      <div data-testid="stage">{upd.state.stage}</div>
      <div data-testid="message">{upd.state.message}</div>
      <div data-testid="channel">{upd.state.channel}</div>
      <div data-testid="targetVersion">{upd.state.targetVersion ?? ''}</div>
      <div data-testid="autocheck">{String(upd.state.autoCheckEnabled)}</div>
      <div data-testid="visible">{String(upd.notificationVisible)}</div>
      <button type="button" onClick={() => void upd.checkNow({ force: true, silent: false })}>
        Manual Check
      </button>
      <button type="button" onClick={() => void upd.checkNow({ force: false, silent: true })}>
        Silent Check
      </button>
      <button type="button" onClick={() => upd.setChannel('prerelease')}>
        Switch Prerelease
      </button>
      <button type="button" onClick={() => upd.setAutoCheckEnabled(false)}>
        Disable Auto Check
      </button>
      <button type="button" onClick={() => void upd.downloadAndInstall()}>
        Trigger Install
      </button>
    </div>
  )
}

const SIGNED_AVAILABLE: UpdateCheckResult = {
  status: 'available',
  currentVersion: APP_VERSION,
  latestVersion: '0.6.5',
  releaseDate: '2026-12-01T10:00:00Z',
  releaseNotes: 'Signed desktop release with performance and reliability fixes.',
  downloadUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.5/Kinora_0.6.5_amd64.AppImage',
  hasSignature: true,
  platformKey: 'linux-x86_64',
  platformSupported: true,
  error: null,
  manifestUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.5/latest.json',
  assetSizeBytes: 52_428_800,
  releaseUrl: 'https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.5',
  cached: false,
}

beforeEach(() => {
  localStorage.clear()
  nativeMocks.inside = true
  nativeMocks.checkForUpdates.mockReset()
  nativeMocks.installUpdate.mockReset()
  nativeMocks.restartApp.mockReset()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
    root = null
  }
  host?.remove()
  host = null
})

describe('UpdaterProvider and UpdateNotificationBanner lifecycle', () => {
  it('shows notification banner on signed update, persists dismissal, and re-shows on newer version or manual check', async () => {
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    const onViewNotes = vi.fn()

    await mount(
      <UpdaterProvider>
        <UpdaterHarness onViewReleaseNotes={onViewNotes} />
      </UpdaterProvider>,
    )

    await clickButton('Silent Check')

    const banner = document.querySelector('[data-testid="update-notification-banner"]')
    expect(banner).not.toBeNull()
    expect(banner?.textContent).toContain('Update available: Kinora v0.6.5')
    expect(banner?.textContent).toContain('50.0 MB')
    expect(banner?.textContent).toContain('Signed')

    await clickButton('Release Notes')
    expect(onViewNotes).toHaveBeenCalledTimes(1)

    await clickButton('Dismiss update notification')
    expect(document.querySelector('[data-testid="update-notification-banner"]')).toBeNull()
    expect(localStorage.getItem(UPDATE_DISMISSED_KEY)).toBe('0.6.5')

    // Another silent check for the same version remains dismissed
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    await clickButton('Silent Check')
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-testid="update-notification-banner"]')).toBeNull()

    // Manual check clears dismissal so user sees the update immediately
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    await clickButton('Manual Check')
    expect(document.querySelector('[data-testid="update-notification-banner"]')).not.toBeNull()

    // Dismiss again, then a newer version (0.6.6) surfaces the notification again
    await clickButton('Dismiss update notification')
    expect(document.querySelector('[data-testid="update-notification-banner"]')).toBeNull()

    nativeMocks.checkForUpdates.mockResolvedValueOnce({
      ...SIGNED_AVAILABLE,
      latestVersion: '0.6.6',
    })
    await clickButton('Silent Check')
    const nextBanner = document.querySelector('[data-testid="update-notification-banner"]')
    expect(nextBanner?.textContent).toContain('Update available: Kinora v0.6.6')
  })

  it('refuses installation if signature is missing and never calls native installUpdate', async () => {
    nativeMocks.checkForUpdates.mockResolvedValueOnce({
      ...SIGNED_AVAILABLE,
      hasSignature: false,
    })

    await mount(
      <UpdaterProvider>
        <UpdaterHarness />
      </UpdaterProvider>,
    )

    await clickButton('Manual Check')
    expect(textOf('stage')).toBe('available')

    // Banner must not expose Download & Install when unsigned
    const allBtns = Array.from(document.querySelectorAll('button')).map((b) => b.textContent?.trim())
    expect(allBtns).not.toContain('Download & Install')

    // Direct install invocation refuses unsigned update
    await clickButton('Trigger Install')
    expect(textOf('stage')).toBe('failed')
    expect(textOf('message')).toContain('missing cryptographic Minisign signature')
    expect(nativeMocks.installUpdate).not.toHaveBeenCalled()
  })

  it('tracks download, verification, installation, restart prompt, and pending upgrade version', async () => {
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    nativeMocks.installUpdate.mockImplementationOnce(async (onProgress, manifestUrl) => {
      expect(manifestUrl).toBe(SIGNED_AVAILABLE.manifestUrl)
      onProgress?.({ stage: 'downloading', percent: 45, downloadedBytes: 22_000_000, totalBytes: 52_428_800 })
      onProgress?.({ stage: 'verifying', percent: 100, downloadedBytes: 52_428_800, totalBytes: 52_428_800 })
      onProgress?.({ stage: 'verified', percent: 100, downloadedBytes: 52_428_800, totalBytes: 52_428_800 })
      onProgress?.({ stage: 'installing', percent: 100, downloadedBytes: 52_428_800, totalBytes: 52_428_800 })
      onProgress?.({ stage: 'restartRequired', percent: 100, downloadedBytes: 52_428_800, totalBytes: 52_428_800 })
      return { success: true, restartRequired: true, installedVersion: '0.6.5' }
    })
    nativeMocks.restartApp.mockResolvedValueOnce()

    await mount(
      <UpdaterProvider>
        <UpdaterHarness />
      </UpdaterProvider>,
    )

    await clickButton('Manual Check')
    await clickButton('Download & Install')

    expect(textOf('stage')).toBe('restartRequired')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBe('0.6.5')
    const history = loadUpdateHistory()
    expect(history[0]?.stage).toBe('restartRequired')
    expect(history[0]?.toVersion).toBe('0.6.5')

    await clickButton('Restart Now')
    expect(nativeMocks.restartApp).toHaveBeenCalledTimes(1)
  })

  it('keeps installed version intact and records failure history when installation fails', async () => {
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    nativeMocks.installUpdate.mockResolvedValueOnce({
      success: false,
      error: 'Minisign signature mismatch on downloaded archive.',
    })

    await mount(
      <UpdaterProvider>
        <UpdaterHarness />
      </UpdaterProvider>,
    )

    await clickButton('Manual Check')
    await clickButton('Download & Install')

    expect(textOf('stage')).toBe('failed')
    expect(textOf('message')).toContain(`current version v${APP_VERSION} remains intact`)
    expect(textOf('message')).toContain('Minisign signature mismatch')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBeNull()
    const history = loadUpdateHistory()
    expect(history[0]?.stage).toBe('failed')
  })

  it('confirms post-restart upgrade when pending version matches running APP_VERSION', async () => {
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, APP_VERSION)
    localStorage.setItem(UPDATE_DISMISSED_KEY, APP_VERSION)

    await mount(
      <UpdaterProvider>
        <UpdaterHarness />
      </UpdaterProvider>,
    )

    expect(textOf('stage')).toBe('updated')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBeNull()
    expect(localStorage.getItem(UPDATE_DISMISSED_KEY)).toBeNull()
    const history = JSON.parse(localStorage.getItem(UPDATE_HISTORY_KEY) ?? '[]')
    expect(history[0]?.stage).toBe('updated')
    expect(history[0]?.toVersion).toBe(APP_VERSION)
  })

  it('deduplicates concurrent checks, persists channel & auto-check settings, and handles offline state', async () => {
    let resolveFirst: ((val: UpdateCheckResult) => void) | null = null
    nativeMocks.checkForUpdates.mockImplementationOnce(
      () =>
        new Promise<UpdateCheckResult>((resolve) => {
          resolveFirst = resolve
        }),
    )

    await mount(
      <UpdaterProvider>
        <UpdaterHarness />
      </UpdaterProvider>,
    )

    await clickButton('Switch Prerelease')
    await clickButton('Disable Auto Check')
    expect(localStorage.getItem(UPDATE_CHANNEL_KEY)).toBe('prerelease')
    expect(localStorage.getItem(UPDATE_AUTO_CHECK_KEY)).toBe('false')

    // Trigger two concurrent checks; second must be ignored while first is in flight
    await clickButton('Manual Check')
    await clickButton('Manual Check')
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledWith(null, true, true)

    await act(async () => {
      resolveFirst?.({
        ...SIGNED_AVAILABLE,
        status: 'upToDate',
        latestVersion: APP_VERSION,
      })
      await Promise.resolve()
    })

    expect(textOf('stage')).toBe('upToDate')

    // Offline check fails cleanly without calling IPC
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    await clickButton('Manual Check')
    expect(textOf('stage')).toBe('failed')
    expect(textOf('message')).toContain('offline')
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('discards update results after the selected release channel changes', async () => {
    let resolveCheck: ((value: UpdateCheckResult) => void) | null = null
    nativeMocks.checkForUpdates.mockImplementationOnce(() => new Promise((resolve) => { resolveCheck = resolve }))
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)

    await clickButton('Manual Check')
    await clickButton('Switch Prerelease')
    await act(async () => {
      resolveCheck?.(SIGNED_AVAILABLE)
      await Promise.resolve()
    })

    expect(textOf('channel')).toBe('prerelease')
    expect(textOf('stage')).toBe('idle')
    expect(textOf('targetVersion')).toBe('')
    expect(textOf('message')).toContain('channel changed')
  })

  it('does not start installation while a newer update check is unresolved', async () => {
    let resolveCheck: ((value: UpdateCheckResult) => void) | null = null
    nativeMocks.checkForUpdates
      .mockResolvedValueOnce(SIGNED_AVAILABLE)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveCheck = resolve }))
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)

    await clickButton('Manual Check')
    await clickButton('Manual Check')
    await clickButton('Trigger Install')
    expect(nativeMocks.installUpdate).not.toHaveBeenCalled()

    await act(async () => {
      resolveCheck?.(SIGNED_AVAILABLE)
      await Promise.resolve()
    })
  })

  it('renders What\'s New history without acknowledging the release until the user closes it', async () => {
    expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default')).toMatchObject({ open: true, canRecordInstalledVersion: true })
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(true)
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(false)
    await mount(
      <WhatsNewModal
        open={true}
        onClose={() => {}}
        onlineReleaseNotice={{
          version: '0.6.5',
          releaseDate: '2026-12-01T10:00:00Z',
          notes: 'Signed desktop release ready to install.',
        }}
      />,
    )

    const bodyText = document.body.textContent ?? ''
    const latestEntryTitle = changelogData.releases[0]?.entries[0]?.title ?? ''
    expect(bodyText).toContain('Newer release available online: v0.6.5')
    expect(bodyText).toContain('Signed desktop release ready to install.')
    expect(latestEntryTitle.length).toBeGreaterThan(0)
    expect(bodyText).toContain(latestEntryTitle)
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(false)
    await clickButton('Got It')
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(true)
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'default')).toMatchObject({ open: false, canRecordInstalledVersion: true })
  })

  it('opens release notes in a native modal and focuses its close button', async () => {
    await mount(<WhatsNewModal open onClose={() => {}} />)
    const dialog = document.querySelector<HTMLDialogElement>('dialog.whats-new-backdrop')
    expect(dialog?.open).toBe(true)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close release notes')
  })

  it('defers the installed release when the user chooses Remind me later', async () => {
    expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default').open).toBe(true)
    const onClose = vi.fn()
    await mount(<WhatsNewModal open onClose={onClose} />)

    await clickButton('Remind me later')

    expect(onClose).toHaveBeenCalledOnce()
    expect(hasSeenWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'default').open).toBe(false)
  })

  it('acknowledges the installed release even when browsing older release notes', async () => {
    expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default').open).toBe(true)
    await mount(<WhatsNewModal open onClose={() => {}} />)

    const olderRelease = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((button) => button.textContent?.trim() === 'v0.6.1')
    expect(olderRelease).toBeDefined()
    await act(async () => olderRelease!.click())
    await clickButton('Got It')

    expect(hasSeenWhatsNew(APP_VERSION, 'default')).toBe(true)
    expect(hasSeenWhatsNew('0.6.1', 'default')).toBe(false)
  })

  it.each(['close', 'backdrop', 'escape'] as const)('does not acknowledge What\'s New when dismissed by %s', async (dismissal) => {
    expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default').open).toBe(true)
    const onClose = vi.fn()
    await mount(<WhatsNewModal open onClose={onClose} />)

    await act(async () => {
      if (dismissal === 'close') {
        document.querySelector<HTMLButtonElement>('[aria-label="Close release notes"]')?.click()
      } else if (dismissal === 'backdrop') {
        document.querySelector<HTMLElement>('.whats-new-backdrop')?.click()
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }
    })

    expect(onClose).toHaveBeenCalledOnce()
    expect(hasSeenWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(true)
  })

  it('emits unified toasts for available updates, up-to-date checks, install failures, restart prompts, and post-restart confirmation', async () => {
    nativeMocks.checkForUpdates
      .mockResolvedValueOnce({ ...SIGNED_AVAILABLE, status: 'upToDate', latestVersion: APP_VERSION })
      .mockResolvedValueOnce(SIGNED_AVAILABLE)
    nativeMocks.installUpdate
      .mockResolvedValueOnce({ success: false, error: 'Network dropped during download.' })
      .mockResolvedValueOnce({ success: true, restartRequired: true, installedVersion: '0.6.5' })

    await mount(
      <NotificationProvider>
        <UpdaterProvider>
          <UpdaterHarness />
        </UpdaterProvider>
      </NotificationProvider>,
    )

    // 1. Manual up-to-date check fires a success toast
    await clickButton('Manual Check')
    expect(document.querySelector('.ds-toast-success')?.textContent).toContain(`up to date (v${APP_VERSION})`)

    // 2. Manual check finding an update fires an info toast
    await clickButton('Manual Check')
    expect(document.querySelector('.ds-toast-info')?.textContent).toContain('Kinora v0.6.5 is ready')

    // 3. Banner install failure hides the banner but surfaces an error toast (never vanishes silently)
    await clickButton('Download & Install')
    expect(document.querySelector('[data-testid="update-notification-banner"]')).toBeNull()
    expect(document.querySelector('.ds-toast-error')?.textContent).toContain('Network dropped during download.')

    // 4. Successful install emits a restartRequired toast with Restart Now action
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    await clickButton('Manual Check')
    await clickButton('Download & Install')
    const successToasts = Array.from(document.querySelectorAll('.ds-toast-success')).map((el) => el.textContent ?? '')
    expect(successToasts.some((t) => t.includes('Update ready to apply') && t.includes('Restart Now'))).toBe(true)
  })

  it('emits a confirmation toast after restart when pending version matches APP_VERSION', async () => {
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, APP_VERSION)
    await mount(
      <NotificationProvider>
        <UpdaterProvider>
          <UpdaterHarness />
        </UpdaterProvider>
      </NotificationProvider>,
    )

    const toast = document.querySelector('.ds-toast-success')
    expect(toast?.textContent).toContain('Kinora updated')
    expect(toast?.textContent).toContain(`v${APP_VERSION}`)
    expect(toast?.textContent).toContain("What's New")
  })

  it('shows honest external update guidance for Linux Flatpak and Android APK builds without attempting self-install', async () => {
    nativeMocks.checkForUpdates
      .mockResolvedValueOnce({
        ...SIGNED_AVAILABLE,
        installKind: 'linux-flatpak',
        canSelfInstall: false,
        installHint: 'Installed via Flatpak. Update in your software center or run: flatpak update io.github.millsydotdev.kinora',
      })
      .mockResolvedValueOnce({
        ...SIGNED_AVAILABLE,
        platformKey: 'android-universal',
        hasSignature: false,
        installKind: 'android-apk',
        canSelfInstall: false,
        downloadUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.5/KinoraTV_0.6.5_android-universal.apk',
        installHint: 'Download the signed APK from GitHub Releases or update through your app store.',
      })

    await mount(
      <NotificationProvider>
        <UpdaterProvider>
          <UpdaterHarness />
        </UpdaterProvider>
      </NotificationProvider>,
    )

    // Flatpak: View Release link, no Download & Install button
    await clickButton('Manual Check')
    const flatpakBanner = document.querySelector('[data-testid="update-notification-banner"]')
    expect(flatpakBanner?.textContent).toContain('flatpak update io.github.millsydotdev.kinora')
    expect(flatpakBanner?.querySelector('a')?.textContent).toBe('View Release')
    expect(Array.from(document.querySelectorAll('button')).map((b) => b.textContent?.trim())).not.toContain('Download & Install')
    await clickButton('Trigger Install')
    expect(nativeMocks.installUpdate).not.toHaveBeenCalled()

    // Android KinoraTV: Download APK link, Signed APK label, no Download & Install button
    await clickButton('Manual Check')
    const androidBanner = document.querySelector('[data-testid="update-notification-banner"]')
    expect(androidBanner?.textContent).toContain('Signed APK')
    expect(androidBanner?.querySelector('a')?.textContent).toBe('Download APK')
    expect(androidBanner?.querySelector('a')?.getAttribute('href')).toContain('KinoraTV_0.6.5_android-universal.apk')
  })

  it('provides actionable Retry on failed check/install toasts and auto-checks on network reconnect', async () => {
    vi.useFakeTimers()
    const tick = async (ms: number) => { await act(async () => vi.advanceTimersByTime(ms)) }
    try {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      nativeMocks.checkForUpdates
        .mockResolvedValueOnce(SIGNED_AVAILABLE)
        .mockResolvedValueOnce(SIGNED_AVAILABLE)
      nativeMocks.installUpdate
        .mockResolvedValueOnce({ success: false, error: 'Transient download timeout.' })
        .mockResolvedValueOnce({ success: true, restartRequired: true, installedVersion: '0.6.5' })

      await mount(
        <NotificationProvider>
          <UpdaterProvider>
            <UpdaterHarness />
          </UpdaterProvider>
        </NotificationProvider>,
      )

      const assertive = host!.querySelector<HTMLDivElement>('[data-notification-announcer="assertive"]')!
      const polite = host!.querySelector<HTMLDivElement>('[data-notification-announcer="polite"]')!
      const stack = host!.querySelector('.ds-toast-stack')!
      const errorToast = () => stack.querySelector('.ds-toast-error')
      expect(assertive.getAttribute('aria-live')).toBe('assertive')
      expect(assertive.getAttribute('aria-atomic')).toBe('true')
      expect(assertive.closest('.ds-toast-stack')).toBeNull()
      expect(assertive.querySelector('button')).toBeNull()
      expect(host!.querySelectorAll('[data-notification-announcer="assertive"]')).toHaveLength(1)
      expect(assertive.textContent).toBe('')

      // 1. Offline check has one persistent assertive announcement owner
      // and a distinct real Retry button in the visible toast, not two live
      // copies of the error or interactive controls in a live region.
      await clickButton('Manual Check')
      expect(stack.querySelectorAll('.ds-toast-error')).toHaveLength(1)
      expect(errorToast()?.textContent).toContain('Device is currently offline.')
      expect(errorToast()?.querySelector('button.ds-toast-action-btn')?.textContent).toBe('Retry Check')
      expect(stack.querySelectorAll('[aria-live], [role="alert"], [role="status"]')).toHaveLength(0)
      await tick(100)
      expect(assertive.textContent).toBe('Update check failed. Device is currently offline.')
      expect(polite.textContent).toBe('')
      await tick(1200)
      expect(assertive.textContent).toBe('')

      // 2. Network reconnect automatically checks, clears the stale visible
      // error, and leaves no repeated assertive announcement.
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
      await act(async () => {
        window.dispatchEvent(new Event('online'))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(nativeMocks.checkForUpdates).toHaveBeenCalledTimes(1)
      expect(textOf('stage')).toBe('available')
      expect(errorToast()).toBeNull()
      expect(host!.querySelector('[data-notification-announcer="assertive"]')).toBe(assertive)
      await tick(100)
      expect(polite.textContent).toContain('Update available.')
      expect(assertive.textContent).toBe('')
      await tick(1200)
      expect(polite.textContent).toBe('')

      // 3. Actual failed install publishes the exact error in the same lane
      // and a single real Retry Install action, which succeeds on retry.
      await clickButton('Download & Install')
      expect(textOf('stage')).toBe('failed')
      expect(stack.querySelectorAll('.ds-toast-error')).toHaveLength(1)
      expect(errorToast()?.querySelector('button.ds-toast-action-btn')?.textContent).toBe('Retry Install')
      await tick(100)
      expect(assertive.textContent).toBe(`Update failed. Transient download timeout. (v${APP_VERSION} remains intact).`)
      expect(polite.textContent).toBe('')
      await clickButton('Retry Install')
      expect(nativeMocks.installUpdate).toHaveBeenCalledTimes(2)
      expect(textOf('stage')).toBe('restartRequired')
      expect(errorToast()).toBeNull()
      await tick(1200)
      expect(assertive.textContent).toBe('')
      await tick(100)
      expect(polite.textContent).toContain('Update ready to apply.')
      expect(assertive.textContent).toBe('')
      await tick(1200)
      expect(polite.textContent).toBe('')
      expect(assertive.textContent).toBe('')
    } finally {
      if (root) {
        await act(async () => root!.unmount())
        root = null
      }
      vi.useRealTimers()
    }
  })
})
