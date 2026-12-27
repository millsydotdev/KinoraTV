// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdaterProvider, useUpdater } from './updater'
import { NotificationProvider } from '../components/Notifications'
import { UpdateNotificationBanner } from '../components/UpdateNotificationBanner'
import { WhatsNewModal, hasPendingWhatsNew, hasSeenFeature, hasSeenWhatsNew, isWhatsNewAnnouncementResolved, prepareWhatsNewForStartup } from '../components/WhatsNewModal'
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
  staging: false,
  checkForUpdates: vi.fn<
    (endpoint?: string | null, allowPrereleases?: boolean, force?: boolean) => Promise<UpdateCheckResult | null>
  >(),
  installUpdate: vi.fn<
    (onProgress?: (p: UpdateInstallProgress) => void, manifestUrl?: string | null, expectedVersion?: string | null, expectedCommit?: string | null, allowPrereleases?: boolean) => Promise<UpdateInstallResult>
  >(),
  restartApp: vi.fn<() => Promise<void>>(),
  getAppInfo: vi.fn(),
}))

vi.mock('../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/native')>()
  return {
    ...actual,
    inNativeShell: () => nativeMocks.inside,
    isStaging: () => nativeMocks.staging,
    checkForUpdates: (...args: [string | null | undefined, boolean | undefined, boolean | undefined]) =>
      nativeMocks.checkForUpdates(...args),
    getAppInfo: () => nativeMocks.getAppInfo(),
    installUpdate: (...args: Parameters<typeof nativeMocks.installUpdate>) =>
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
  buildCommit: 'abcdef12',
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
  nativeMocks.staging = false
  nativeMocks.checkForUpdates.mockReset()
  nativeMocks.installUpdate.mockReset()
  nativeMocks.restartApp.mockReset()
  nativeMocks.getAppInfo.mockReset().mockResolvedValue({ version: APP_VERSION, commitHash: "12345678" })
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
  it('keeps staging fixed to its installed lane without persisting production channel selections', async () => {
    nativeMocks.staging = true
    let complete!: (value:UpdateCheckResult) => void
    nativeMocks.checkForUpdates.mockReturnValueOnce(new Promise(resolve => { complete=resolve }))
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)
    const initial = localStorage.getItem(UPDATE_CHANNEL_KEY)
    await clickButton('Switch Prerelease')
    expect(localStorage.getItem(UPDATE_CHANNEL_KEY)).toBe(initial)
    await clickButton('Manual Check')
    expect(textOf('message')).toContain('isolated Kinora staging channel')
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledWith(null, true, true)
    await act(async()=>complete({...SIGNED_AVAILABLE,
      latestVersion:'0.7.1',manifestUrl:'https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json',
      downloadUrl:'https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/Kinora.AppImage',
      releaseUrl:'https://github.com/millsydotdev/KinoraTV/releases/tag/staging-latest',
    }))
    expect(textOf('targetVersion')).toBe('0.7.1')
    expect(nativeMocks.installUpdate).not.toHaveBeenCalled()
  })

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
      return { success: true, restartRequired: true, installedVersion: '0.6.5', installedBuildCommit: 'abcdef12' }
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
    expect(JSON.parse(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)!)).toEqual({ kind: 'version', version: '0.6.5', commit: 'abcdef12' })
    const history = loadUpdateHistory()
    expect(history[0]?.stage).toBe('restartRequired')
    expect(history[0]?.toVersion).toBe('0.6.5')

    await clickButton('Restart Now')
    expect(nativeMocks.restartApp).toHaveBeenCalledTimes(1)
  })

  it.each(['throws', 'ignores'] as const)('warns when receipt storage %s the write', async (failure) => {
    nativeMocks.checkForUpdates.mockResolvedValueOnce(SIGNED_AVAILABLE)
    nativeMocks.installUpdate.mockResolvedValueOnce({
      success: true, restartRequired: true, installedVersion: '0.6.5', installedBuildCommit: 'abcdef12',
    })
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)
    await clickButton('Manual Check')
    const storage = localStorage
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.getItem(key),
      setItem: (key: string, value: string) => {
        if (key === UPDATE_PENDING_VERSION_KEY) {
          if (failure === 'throws') throw new Error('Storage unavailable')
          return
        }
        storage.setItem(key, value)
      },
      removeItem: (key: string) => storage.removeItem(key),
    })
    try {
      await clickButton('Download & Install')
      expect(textOf('stage')).toBe('restartRequired')
      expect(textOf('message')).toContain('could not be saved')
      expect(storage.getItem(UPDATE_PENDING_VERSION_KEY)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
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

  it('confirms post-restart upgrade when typed receipt matches native app_info', async () => {
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, JSON.stringify({ kind: 'version', version: APP_VERSION, commit: '12345678' }))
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

  it.each<[boolean, string, string, string]>([
    [false, APP_VERSION, APP_VERSION, '12345678'],
    [true, APP_VERSION, '1.0.0', '12345678'],
    [true, APP_VERSION, APP_VERSION, '12345678'],
    [true, `${APP_VERSION}+12345678`, APP_VERSION, '12345678'],
    [true, JSON.stringify({ kind: 'build', version: APP_VERSION, commit: 'aaaaaaaa' }), APP_VERSION, '12345678'],
  ])('retains unmatched or ambiguous receipts without recording success (%s %s)', async (inside, receipt, version, commitHash) => {
    nativeMocks.inside = inside
    nativeMocks.getAppInfo.mockResolvedValue({ version, commitHash })
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, receipt)
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)
    expect(textOf('stage')).not.toBe('updated')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBe(receipt)
    expect(loadUpdateHistory()).toHaveLength(0)
  })

  it('retains the newer pending receipt if native startup readback returns late', async () => {
    let resolveInfo: ((info: { version: string; commitHash: string }) => void) | undefined
    nativeMocks.getAppInfo.mockImplementationOnce(() => new Promise(resolve => { resolveInfo = resolve }))
    const first = JSON.stringify({kind: 'build', version: APP_VERSION, commit: '12345678'})
    const second = JSON.stringify({kind: 'build', version: APP_VERSION, commit: 'deadbeef'})
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, first)
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, second)
    await act(async () => { resolveInfo?.({version: APP_VERSION, commitHash: '12345678'}) })
    expect(textOf('stage')).not.toBe('updated')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBe(second)
    expect(loadUpdateHistory()).toHaveLength(0)
  })

  it('confirms a typed same-version build only from exact native app_info', async () => {
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, JSON.stringify({ kind: 'build', version: APP_VERSION, commit: '12345678' }))
    await mount(<UpdaterProvider><UpdaterHarness /></UpdaterProvider>)
    expect(textOf('stage')).toBe('updated')
    expect(localStorage.getItem(UPDATE_PENDING_VERSION_KEY)).toBeNull()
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
    const nextVersion = APP_VERSION.split(/[+-]/)[0]!.split('.').map(Number)
    nextVersion[2] = nextVersion[2]! + 1
    const onlineVersion = nextVersion.join('.')
    await mount(
      <WhatsNewModal
        open={true}
        onClose={() => {}}
        onlineReleaseNotice={{
          version: onlineVersion,
          releaseDate: '2026-12-01T10:00:00Z',
          notes: 'Signed desktop release ready to install.',
        }}
      />,
    )

    const bodyText = document.body.textContent ?? ''
    const latestEntryTitle = changelogData.releases[0]?.entries[0]?.title ?? ''
    expect(bodyText).toContain(`Newer release available online: v${onlineVersion}`)
    expect(bodyText).toContain('Signed desktop release ready to install.')
    expect(latestEntryTitle.length).toBeGreaterThan(0)
    const latestRelease = changelogData.releases.find((entry) => entry.version === APP_VERSION)!
    expect(bodyText).toContain(latestRelease.summary)
    if (latestRelease.channel === 'development') {
      expect(bodyText).toContain(`Unreleased development snapshot: ${latestRelease.releaseDate}`)
      expect(bodyText).not.toContain(`Released ${latestRelease.releaseDate} (development)`)
    }
    if (latestRelease.entries[0]?.audience === 'developer') {
      expect(bodyText).not.toContain(latestEntryTitle)
      const engineering = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
        .find((input) => input.parentElement?.textContent?.includes('Engineering notes'))
      expect(engineering).toBeDefined()
      await act(async () => engineering!.click())
      expect(document.body.textContent).toContain(latestEntryTitle)
    } else {
      expect(bodyText).toContain(latestEntryTitle)
    }
    expect(bodyText).toContain('Release notes between those versions: v0.6.2.')
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(false)
    await clickButton('Got It')
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(true)
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'default')).toMatchObject({ open: false, canRecordInstalledVersion: true })
  })

  it.each([null, '999.8.7'])('browses unknown version history without claiming or acknowledging an installed release (%s)', async (version) => {
    const onClose = vi.fn()
    await mount(<WhatsNewModal open version={version} onClose={onClose} />)
    expect(document.body.textContent).toContain('Browsing bundled history only.')
    expect(document.querySelector('[title="Installed version"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Remind me later')
    await clickButton('Close history')
    expect(onClose).toHaveBeenCalledOnce()
    expect(hasSeenWhatsNew(APP_VERSION)).toBe(false)
    expect(hasPendingWhatsNew(APP_VERSION)).toBe(false)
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

  it.each([
    ['Continue', 'versions'],
    ['Remind me later', 'deferredVersions'],
    ['Dismiss', 'dismissedVersions'],
  ])('keeps release notes open and retries a refused %s for only the active profile', async (label, receiptField) => {
    const profile = 'profile_receipt'
    prepareWhatsNewForStartup('0.6.1', APP_VERSION, profile)
    prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'profile_peer')
    const key = 'kinora.whats_new_seen.v2.' + profile
    const peerBefore = localStorage.getItem('kinora.whats_new_seen.v2.profile_peer')
    const onClose = vi.fn()
    await mount(<WhatsNewModal open returningPresentation profileId={profile} onClose={onClose} />)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    let refused = true
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (refused && name === key && (JSON.parse(value)[receiptField] ?? []).includes(APP_VERSION)) throw new Error('Fixture storage refusal')
      originalSetItem(name, value)
    })
    try {
      const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label)!
      await act(async () => button.focus())
      await clickButton(label)
      expect(onClose).not.toHaveBeenCalled()
      expect(document.querySelector<HTMLDialogElement>('dialog.whats-new-backdrop')?.open).toBe(true)
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('Could not confirm saving your release notes choice')
      expect(document.activeElement).toBe(button)
      expect(button.getAttribute('aria-describedby')).toBe('whats-new-choice-error')
      expect(hasPendingWhatsNew(APP_VERSION, profile)).toBe(true)
      expect(hasSeenWhatsNew(APP_VERSION, profile)).toBe(false)
      refused = false
      await clickButton(label)
      expect(onClose).toHaveBeenCalledOnce()
      expect(document.querySelector('#whats-new-choice-error')).toBeNull()
      expect(hasPendingWhatsNew(APP_VERSION, profile)).toBe(false)
      expect(isWhatsNewAnnouncementResolved(APP_VERSION, profile)).toBe(true)
      expect(hasSeenWhatsNew(APP_VERSION, profile)).toBe(label === 'Continue')
      expect(JSON.parse(localStorage.getItem(key)!)[receiptField]).toContain(APP_VERSION)
      expect(localStorage.getItem('kinora.whats_new_seen.v2.profile_peer')).toBe(peerBefore)
    } finally { write.mockRestore() }
  })

  it.each([
    ['Continue', 'versions'],
    ['Remind me later', 'deferredVersions'],
    ['Dismiss', 'dismissedVersions'],
  ])('accepts an existing canonical %s receipt without a redundant write', async (label, receiptField) => {
    const profile = 'profile_existing'
    const key = 'kinora.whats_new_seen.v2.' + profile
    const bytes = JSON.stringify({ [receiptField]: [APP_VERSION], futureField: { keep: true } })
    localStorage.setItem(key, bytes)
    const onClose = vi.fn()
    await mount(<WhatsNewModal open returningPresentation profileId={profile} onClose={onClose} />)
    const denied = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Storage quota') })
    try {
      await clickButton(label)
      expect(onClose).toHaveBeenCalledOnce()
      expect(document.querySelector('#whats-new-choice-error')).toBeNull()
      expect(denied).not.toHaveBeenCalled()
      expect(localStorage.getItem(key)).toBe(bytes)
    } finally { denied.mockRestore() }
  })

  it('keeps a refused feature read visible and retries its exact receipt without closing or losing focus', async () => {
    const currentFeature = changelogData.releases.find(release => release.version === APP_VERSION)?.entries.find(entry => entry.audience === 'user' && Boolean(entry.details))
    if (!currentFeature) throw new Error('Current release must contain a user-facing detailed entry')
    const feature = currentFeature.id
    const profile = 'profile_feature'
    prepareWhatsNewForStartup('0.6.1', APP_VERSION, profile)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const key = 'kinora.whats_new_seen.v2.' + profile
    let refused = true
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (refused && name === key && JSON.parse(value).features?.includes(APP_VERSION + ':' + feature)) throw new Error('Fixture storage refusal')
      originalSetItem(name, value)
    })
    const onClose = vi.fn()
    try {
      await mount(<WhatsNewModal open profileId={profile} onClose={onClose} />)
      const card = document.querySelector<HTMLElement>('[data-feature-id="' + feature + '"]')!
      const details = [...card.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'More details')!
      await act(async () => details.focus())
      expect(card.querySelector('[role="status"]')?.textContent).toContain('Could not confirm saving this feature as read')
      const statusBadge = card.querySelector('.whats-new-new-label')!
      expect(statusBadge.textContent).toBe('New for this profile')
      expect(hasSeenFeature(feature, APP_VERSION, profile)).toBe(false)
      const retry = card.querySelector<HTMLButtonElement>('[data-feature-retry="true"]')!
      refused = false
      await act(async () => retry.click())
      expect(card.querySelector('[data-feature-retry="true"]')).toBeNull()
      expect(card.querySelector('.whats-new-new-label')).toBe(statusBadge)
      expect(statusBadge.textContent).toBe('Read for this profile')
      expect(card.textContent).not.toContain('New for this profile')
      expect(hasSeenFeature(feature, APP_VERSION, profile)).toBe(true)
      expect(hasPendingWhatsNew(APP_VERSION, profile)).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(card.querySelector('h4'))
    } finally { write.mockRestore() }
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
      .mockResolvedValueOnce({ success: true, restartRequired: true, installedVersion: '0.6.5', installedBuildCommit: 'abcdef12' })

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
    localStorage.setItem(UPDATE_PENDING_VERSION_KEY, JSON.stringify({ kind: 'version', version: APP_VERSION, commit: '12345678' }))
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
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    nativeMocks.checkForUpdates
      .mockResolvedValueOnce(SIGNED_AVAILABLE)
      .mockResolvedValueOnce(SIGNED_AVAILABLE)
    nativeMocks.installUpdate
      .mockResolvedValueOnce({ success: false, error: 'Transient download timeout.' })
      .mockResolvedValueOnce({ success: true, restartRequired: true, installedVersion: '0.6.5', installedBuildCommit: 'abcdef12' })

    await mount(
      <NotificationProvider>
        <UpdaterProvider>
          <UpdaterHarness />
        </UpdaterProvider>
      </NotificationProvider>,
    )

    // 1. Offline manual check fails with assertive error toast + Retry Check button
    await clickButton('Manual Check')
    const errToast = document.querySelector('.ds-toast-error')
    expect(errToast?.getAttribute('role')).toBe('alert')
    expect(errToast?.textContent).toContain('Retry Check')

    // 2. Network reconnect automatically triggers a silent background check, clears the stale offline error toast, and surfaces update
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(nativeMocks.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(textOf('stage')).toBe('available')
    expect(document.querySelector('.ds-toast-error')).toBeNull()

    // 3. Install failure toast offers Retry Install which re-runs installUpdate and succeeds
    await clickButton('Download & Install')
    expect(textOf('stage')).toBe('failed')
    await clickButton('Retry Install')
    expect(nativeMocks.installUpdate).toHaveBeenCalledTimes(2)
    expect(textOf('stage')).toBe('restartRequired')
  })
})
