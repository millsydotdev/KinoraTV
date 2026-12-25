import { describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  AUTHORITATIVE_VERSION,
  formatChannelName,
  getVersionChannel,
} from './native'
import packageJson from '../../package.json'
import { normalizeReleaseVersion } from './strictVersion'

describe('Centralised Versioning System (Frontend)', () => {
  it('exposes the authoritative version from package.json', () => {
    expect(AUTHORITATIVE_VERSION).toBe(packageJson.version)
    expect(APP_VERSION).toBe(packageJson.version)
  })

  it('validates semantic version format (MAJOR.MINOR.PATCH)', () => {
    const semverRegex = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
    expect(APP_VERSION).toMatch(semverRegex)
  })

  it('classifies release channels correctly according to semver tags', () => {
    expect(getVersionChannel('1.0.0', 'release')).toBe('stable')
    expect(getVersionChannel('1.0.0-rc.1', 'release')).toBe('rc')
    expect(getVersionChannel('1.0.0-beta.2', 'release')).toBe('beta')
    expect(getVersionChannel('1.0.0-alpha.5', 'release')).toBe('alpha')
    expect(getVersionChannel('1.0.0-dev.12', 'release')).toBe('development')
    // Debug profile always marks build as development
    expect(getVersionChannel('1.0.0', 'debug')).toBe('development')
  })

  it('rejects malformed versions without misclassifying arbitrary prerelease or build identifiers', () => {
    for (const invalid of ['', 'v', 'vv1.2.3', '1.2', '1.2.3.4', '01.2.3', '1.02.3', '1.2.03',
      '1.2.3-', '1.2.3+', '1.2.3-alpha..1', '1.2.3-alpha.01', '1.2.3+build..1',
      '1.2.3+one+two', '1.2.3-α', '4294967296.0.0', '1\n.2.3', '1.2.3-foo\n+build']) {
      expect(normalizeReleaseVersion(invalid)).toBeNull()
      expect(getVersionChannel(invalid, 'release')).toBe('unknown')
    }
    expect(normalizeReleaseVersion('V1.2.3-alpha-1.0+001')).toBe('1.2.3-alpha-1.0+001')
    expect(normalizeReleaseVersion('4294967295.0.0')).toBe('4294967295.0.0')
    expect(getVersionChannel('1.2.3+build-rc', 'release')).toBe('stable')
    expect(getVersionChannel('1.2.3-preview', 'release')).toBe('prerelease')
    expect(getVersionChannel('1.2.3-rcother', 'release')).toBe('prerelease')
    expect(getVersionChannel('1.2.3-devtool', 'release')).toBe('prerelease')
  })

  it('formats channel names appropriately for presentation', () => {
    expect(formatChannelName('stable')).toBe('Stable')
    expect(formatChannelName('rc')).toBe('Release Candidate')
    expect(formatChannelName('beta')).toBe('Beta')
    expect(formatChannelName('alpha')).toBe('Alpha')
    expect(formatChannelName('development')).toBe('Development')
  })

  it('evaluates v0.5.9 validation release to v0.6.0 update compatibility', () => {
    expect(getVersionChannel('0.5.9', 'release')).toBe('stable')
    expect(getVersionChannel('0.6.0', 'release')).toBe('stable')
  })
})
