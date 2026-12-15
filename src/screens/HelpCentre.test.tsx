// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider } from '../state/store'
import { saveGuidedTourProgress } from '../lib/onboardingLearning'
import { HelpCentre } from './HelpCentre'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
function Path() { return <output>{useLocation().pathname}{useLocation().search}</output> }
function Back() {
  const navigate = useNavigate()
  return <button type="button" onClick={() => navigate(-1)}>Back in history</button>
}
let mountCount = 0
async function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(
    <MemoryRouter initialEntries={[{ pathname: '/help', key: `help-fixture-${++mountCount}` }]}>
      <StoreProvider><Back /><Routes>
        <Route path="/help" element={<><HelpCentre /><Path /></>} />
        <Route path="*" element={<Path />} />
      </Routes></StoreProvider>
    </MemoryRouter>,
  ))
}
async function click(label: string) {
  const control = [...document.querySelectorAll<HTMLElement>('button,a')].find((item) => item.getAttribute('aria-label') === label || item.textContent?.includes(label))
  if (!control) throw new Error(`Missing control ${label}`)
  await act(async () => control.click())
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('Help and Learning Centre actions', () => {
  it('opens linked product destinations from guidance articles', async () => {
    await mount()
    await click('Sources and providers')
    expect(document.querySelector('output')?.textContent).toBe('/sources')
  })

  it('opens controller settings rather than sending a controller search to casting', async () => {
    await mount()
    const input = document.querySelector<HTMLInputElement>('#help-centre-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'gamepad')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const route = document.querySelector<HTMLAnchorElement>('.help-guide-list a')
    expect(route?.getAttribute('href')).toBe('/settings/shortcuts')
  })

  it('restores a Help search and its chosen topic when returning to the same history entry', async () => {
    await mount()
    await click('Personalisation')
    const input = document.querySelector<HTMLInputElement>('#help-centre-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'playlist')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('Sources and providers')
    expect(document.querySelector('output')?.textContent).toBe('/sources')
    await click('Back in history')
    expect(document.querySelector<HTMLInputElement>('#help-centre-search')?.value).toBe('playlist')
    await click('Clear search')
    expect(document.querySelector('.help-topic-list [aria-pressed="true"]')?.textContent).toBe('Personalisation')
    expect([...Object.keys(localStorage), ...Object.keys(sessionStorage)].some((key) => key.includes('help-view'))).toBe(false)
  })

  it('shows keyboard guidance when searching Help', async () => {
    await mount()
    const input = document.querySelector<HTMLInputElement>('#help-centre-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'keyboard')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    expect(document.body.textContent).toContain('Enter or Select')
    expect(document.body.textContent).toContain('Ctrl+B or Cmd+B')
  })

  it('returns keyboard focus to Help search after clearing it', async () => {
    await mount()
    const input = document.querySelector<HTMLInputElement>('#help-centre-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'keyboard')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const clear = [...document.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === 'Clear search')!
    clear.focus()
    await click('Clear search')
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })


  it('scopes the index by topic without hiding matches from global search', async () => {
    await mount()
    await click('Personalisation')
    const selected = document.querySelector('.help-topic-list [aria-pressed="true"]')
    expect(selected?.textContent).toBe('Personalisation')
    expect(document.querySelector('.help-guide-list')?.textContent).toContain('Profiles and household')
    expect(document.querySelector('.help-directory')?.textContent).not.toContain('Navigate Kinora')

    const input = document.querySelector<HTMLInputElement>('#help-centre-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'diagnostics')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(document.querySelector('.help-topic-nav')).toBeNull()
    await click('Troubleshooting')
    expect(document.querySelector('output')?.textContent).toBe('/settings/data?highlight=set-diagnostic-report')
  })

  it.each([
    ['Open setup', '/setup'],
    ['Sources', '/sources'],
    ['Diagnostics', '/settings/data?highlight=set-diagnostic-report'],
  ])('opens %s from Quick help', async (label, path) => {
    await mount()
    const shortcuts = document.querySelector('nav[aria-label="Quick help"]')
    const link = [...shortcuts!.querySelectorAll('a')].find((item) => item.textContent === label)!
    expect(link.getAttribute('href')).toBe(path)
    await act(async () => link.click())
    expect(document.querySelector('output')?.textContent).toBe(path)
  })

  it('shows the exact saved tour step only for the active profile and refreshes its affordance', async () => {
    saveGuidedTourProgress('default', 'live-tv', { step: 1, stepId: 'try-channel', status: 'deferred' })
    saveGuidedTourProgress('guest', 'appearance', { step: 1, stepId: 'appearance-environment', status: 'paused' })
    await mount()
    const launch = document.getElementById('help-guide-tour-live-tv')
    expect(launch?.textContent).toBe('Resume Live TV tour')
    expect(document.getElementById('help-guide-tour-live-tv-step')?.textContent).toBe('Deferred. Step 2 of 2: Try a channel')
    expect(document.getElementById('help-guide-tour-appearance')?.textContent).toBe('Guided tour: Appearance and accessibility')
    const callback = vi.fn()
    window.addEventListener('kinora:start-tour', callback)
    await click('Resume Live TV tour')
    expect(callback.mock.calls[0]?.[0].detail).toEqual({ tourId: 'live-tv', profileId: 'default' })
    window.removeEventListener('kinora:start-tour', callback)

    await act(async () => {
      saveGuidedTourProgress('default', 'live-tv', { step: 1, stepId: 'try-channel', status: 'completed' })
      window.dispatchEvent(new CustomEvent('kinora:guided-tour-progress-changed', { detail: { profileId: 'default' } }))
    })
    expect(launch?.textContent).toBe('Replay Live TV tour')
    expect(document.getElementById('help-guide-tour-live-tv-step')?.textContent).toBe('Completed')
    await act(async () => {
      saveGuidedTourProgress('default', 'live-tv', { step: 1, stepId: 'try-channel', status: 'paused', replayOf: 'completed' })
      window.dispatchEvent(new CustomEvent('kinora:guided-tour-progress-changed', { detail: { profileId: 'default' } }))
    })
    expect(launch?.textContent).toBe('Resume Live TV tour')
    expect(document.getElementById('help-guide-tour-live-tv-step')?.textContent).toBe('Paused (replay). Step 2 of 2: Try a channel')
  })

  it('hands version history and tour actions to their owning flows', async () => {
    const versionEvents: Event[] = []
    const tourEvents: Event[] = []
    const versionHandler = (event: Event) => versionEvents.push(event)
    const tourHandler = (event: Event) => tourEvents.push(event)
    window.addEventListener('kinora:open-whats-new', versionHandler)
    window.addEventListener('kinora:start-tour', tourHandler)
    await mount()
    await click('What’s New and version history')
    await click('Guided tour: Appearance and accessibility')

    expect(versionEvents).toHaveLength(1)
    expect((tourEvents[0] as CustomEvent).detail).toMatchObject({ tourId: 'appearance', profileId: 'default' })
    window.removeEventListener('kinora:open-whats-new', versionHandler)
    window.removeEventListener('kinora:start-tour', tourHandler)
  })
})
