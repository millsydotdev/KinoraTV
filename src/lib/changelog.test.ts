// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAllReleases, getReleaseByVersion, getReleaseCategories, getReleaseEntries } from './changelog'
import {
  createInitialUpdaterState,
  describeUpdaterStage,
  reduceUpdateCheckResult,
  saveUpdateChannel,
  loadUpdateChannel,
} from './updaterState'
import { evaluateServerCompatibility } from './clientSync'
import { APP_VERSION } from './native'
import { deferWhatsNew, hasPendingWhatsNew, hasSeenFeature, hasSeenWhatsNew, markFeatureSeen, markWhatsNewSeen, prepareWhatsNewForStartup } from '../components/WhatsNewModal'

describe('Structured changelog, offline history, and updater state machine', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('loads complete offline version history starting with current version, 0.6.0, and 0.5.0', () => {
    const releases = getAllReleases()
    expect(releases.length).toBeGreaterThanOrEqual(10)
    expect(releases[0]?.version).toBe(APP_VERSION)
    expect(releases.some((r) => r.version === '0.6.0')).toBe(true)
    expect(releases.some((r) => r.version === '0.5.0')).toBe(true)

    const v060 = getReleaseByVersion('0.6.0')!
    const userEntries = getReleaseEntries(v060, { includeDeveloper: false })
    const allEntries = getReleaseEntries(v060, { includeDeveloper: true })
    expect(userEntries.length).toBeGreaterThanOrEqual(10)
    expect(allEntries.length).toBeGreaterThan(userEntries.length)

    // Ensure zero em-dashes in bundled release copy
    for (const rel of releases) {
      expect(rel.title).not.toContain('\u2014')
      expect(rel.summary).not.toContain('\u2014')
      for (const e of rel.entries) {
        expect(e.title).not.toContain('\u2014')
        expect(e.description).not.toContain('\u2014')
      }
    }

    const categories = getReleaseCategories(v060)
    expect(categories).toContain('Server and Devices')
    expect(categories).toContain('Security and Privacy')
  })

  it('tracks What is New seen state once per installed release version', () => {
    expect(hasSeenWhatsNew('0.6.0')).toBe(false)
    markWhatsNewSeen('0.6.0')
    expect(hasSeenWhatsNew('0.6.0')).toBe(true)
    expect(hasSeenFeature('v060-changelog-updater', '0.6.0')).toBe(false)
    markFeatureSeen('v060-changelog-updater', '0.6.0')
    expect(hasSeenFeature('v060-changelog-updater', '0.6.0')).toBe(true)
    expect(hasSeenWhatsNew('0.7.0')).toBe(false)
  })

  it('isolates release and feature acknowledgements by profile while preserving the legacy default record', () => {
    const currentFeatureId = getReleaseByVersion(APP_VERSION)?.entries[0]?.id
    if (!currentFeatureId) throw new Error('Current release must have a changelog entry')
    markWhatsNewSeen(APP_VERSION, 'default')
    expect(localStorage.getItem('kinora.whats_new_seen.v1')).toContain(APP_VERSION)
    expect(hasSeenWhatsNew(APP_VERSION, 'default')).toBe(true)
    expect(hasSeenWhatsNew(APP_VERSION, 'guest_profile')).toBe(false)
    expect(hasSeenFeature(currentFeatureId, APP_VERSION, 'default')).toBe(false)
    expect(hasSeenFeature(currentFeatureId, APP_VERSION, 'guest_profile')).toBe(false)
    markFeatureSeen(currentFeatureId, APP_VERSION, 'default')
    expect(hasSeenFeature(currentFeatureId, APP_VERSION, 'default')).toBe(true)
    markWhatsNewSeen(APP_VERSION, 'guest_profile')
    expect(hasSeenWhatsNew(APP_VERSION, 'guest_profile')).toBe(true)
    expect(hasSeenWhatsNew(APP_VERSION, 'default')).toBe(true)
  })

  it('offers the installed release to the current profile after earlier versions were skipped', () => {
    markWhatsNewSeen('0.6.0', 'profile_current')

    expect(hasSeenWhatsNew('0.6.0', 'profile_current')).toBe(true)
    expect(hasSeenWhatsNew(APP_VERSION, 'profile_current')).toBe(false)
    expect(hasSeenWhatsNew(APP_VERSION, 'profile_other')).toBe(false)

    markWhatsNewSeen(APP_VERSION, 'profile_current')
    expect(hasSeenWhatsNew(APP_VERSION, 'profile_current')).toBe(true)
    expect(hasSeenWhatsNew(APP_VERSION, 'profile_other')).toBe(false)
  })

  it('reopens an unacknowledged upgrade announcement on the next startup per profile', () => {
    expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default')).toEqual({ open: true, canRecordInstalledVersion: true })
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(true)

    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'default')).toEqual({ open: true, canRecordInstalledVersion: true })
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'profile_new')).toEqual({ open: true, canRecordInstalledVersion: true })
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(true)
    expect(hasPendingWhatsNew(APP_VERSION, 'profile_new')).toBe(true)

    markWhatsNewSeen(APP_VERSION, 'default')
    expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(false)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'default')).toEqual({ open: false, canRecordInstalledVersion: true })
    expect(hasPendingWhatsNew(APP_VERSION, 'profile_new')).toBe(true)
  })

  it('keeps an announcement deferred for a profile without marking it seen', () => {
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'profile_deferred').open).toBe(true)
    deferWhatsNew(APP_VERSION, 'profile_deferred')
    expect(hasPendingWhatsNew(APP_VERSION, 'profile_deferred')).toBe(false)
    expect(hasSeenWhatsNew(APP_VERSION, 'profile_deferred')).toBe(false)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'profile_deferred')).toEqual({ open: false, canRecordInstalledVersion: true })
  })

  it('keeps the announcement pending if saving an explicit deferral fails', () => {
    prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'profile_deferred')
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.whats_new_seen.v2.profile_deferred') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      deferWhatsNew(APP_VERSION, 'profile_deferred')
    } finally {
      write.mockRestore()
    }

    expect(hasPendingWhatsNew(APP_VERSION, 'profile_deferred')).toBe(true)
    expect(prepareWhatsNewForStartup(APP_VERSION, APP_VERSION, 'profile_deferred').open).toBe(true)
  })

  it('does not advance the installed-version marker when pending state cannot be saved', () => {
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.whats_new_seen.v2.default') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      expect(prepareWhatsNewForStartup('0.6.1', APP_VERSION, 'default')).toEqual({ open: true, canRecordInstalledVersion: false })
      expect(hasPendingWhatsNew(APP_VERSION, 'default')).toBe(false)
    } finally {
      write.mockRestore()
    }
  })

  it('scopes feature acknowledgements to a release and migrates uniquely identified legacy entries', () => {
    markFeatureSeen('shared-feature', '0.6.0')
    expect(hasSeenFeature('shared-feature', '0.6.0')).toBe(true)
    expect(hasSeenFeature('shared-feature', '0.6.1')).toBe(false)

    localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions: [], features: ['v060-changelog-updater'] }))
    expect(hasSeenFeature('v060-changelog-updater', '0.6.0')).toBe(true)
    expect(hasSeenFeature('v060-changelog-updater', '0.6.2')).toBe(false)
  })

  it('transitions updater states accurately without claiming download equals install', () => {
    const initial = createInitialUpdaterState('0.5.0')
    expect(initial.stage).toBe('idle')

    const available = reduceUpdateCheckResult(initial, {
      status: 'available',
      currentVersion: '0.5.0',
      latestVersion: '0.6.0',
      releaseDate: '2026-11-26T00:00:00Z',
      releaseNotes: 'Kinora v0.6.0',
      downloadUrl: 'https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.0/Kinora.AppImage',
      hasSignature: true,
      platformKey: 'linux-x86_64',
      platformSupported: true,
      error: null,
    })
    expect(available.stage).toBe('available')
    expect(available.hasSignature).toBe(true)
    expect(describeUpdaterStage('downloaded')).toBe('Download completed')
    expect(describeUpdaterStage('restartRequired')).toBe('Restart required')
    expect(describeUpdaterStage('downloaded')).not.toBe(describeUpdaterStage('updated'))

    const failed = reduceUpdateCheckResult(initial, {
      status: 'error',
      currentVersion: '0.5.0',
      latestVersion: null,
      releaseDate: null,
      releaseNotes: null,
      downloadUrl: null,
      hasSignature: false,
      platformKey: 'linux-x86_64',
      platformSupported: false,
      error: 'Connection timed out',
    })
    expect(failed.stage).toBe('failed')
    expect(failed.message).toContain('Connection timed out')

    saveUpdateChannel('prerelease')
    expect(loadUpdateChannel()).toBe('prerelease')
  })

  it('evaluates Kinora client and server version compatibility accurately', () => {
    const compat = evaluateServerCompatibility('0.6.0', {
      appName: 'Kinora',
      version: '0.6.0',
      apiVersion: '1.0',
      minCompatibleClientVersion: '0.6.0',
      mode: 'server',
      localIp: '192.168.1.50',
      port: 5198,
      serverUrl: 'http://192.168.1.50:5198',
    })
    expect(compat.status).toBe('compatible')

    const clientOld = evaluateServerCompatibility('0.5.0', {
      appName: 'Kinora',
      version: '0.6.0',
      minCompatibleClientVersion: '0.6.0',
      mode: 'server',
      localIp: '192.168.1.50',
      port: 5198,
      serverUrl: 'http://192.168.1.50:5198',
    })
    expect(clientOld.status).toBe('clientOutdated')

    const serverOld = evaluateServerCompatibility('0.7.0', {
      appName: 'Kinora',
      version: '0.6.0',
      minCompatibleClientVersion: '0.6.0',
      mode: 'server',
      localIp: '192.168.1.50',
      port: 5198,
      serverUrl: 'http://192.168.1.50:5198',
    })
    expect(serverOld.status).toBe('serverOutdated')
  })
})
