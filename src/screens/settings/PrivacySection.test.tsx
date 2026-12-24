// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as native from '../../lib/native'
import { PrivacySection } from './SettingsSystemSections'

afterEach(() => vi.restoreAllMocks())

describe('Privacy & Security capability labels', () => {
  it('does not claim desktop capabilities are active in the browser', () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(false)
    const html = renderToStaticMarkup(<MemoryRouter><PrivacySection /></MemoryRouter>)
    expect(html.match(/Requires the desktop app/g)).toHaveLength(3)
    expect(html).not.toMatch(/Active \(Rust Enforced\)|Active \(kstream:\/\/\)|AES-256-GCM Vault/)
    expect(html).toContain('Application Telemetry')
  })

  it('describes desktop features without suggesting the browser has them', () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const html = renderToStaticMarkup(<MemoryRouter><PrivacySection /></MemoryRouter>)
    expect(html).toContain('Desktop resolver')
    expect(html).toContain('Native stream handles')
    expect(html).toContain('Local encrypted vault')
    expect(html).not.toContain('Requires the desktop app')
  })
})
