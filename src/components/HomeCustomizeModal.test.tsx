// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeCustomizeModal } from './HomeCustomizeModal'
import { ToastProvider } from './Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { loadUserPreferences, normalizeHomeSections } from '../state/userPreferences'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Home customization persistence feedback', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('recovers corrupt rail shapes without dropping a valid hidden ordered section', () => {
    const film = { id: 'trending-popular', title: 'Movies', visible: false, order: 3 }
    const recent = { id: 'recently-added', title: 'Recently Added', visible: true, order: 1 }
    expect(normalizeHomeSections({ rails: [] })).toBeUndefined()
    expect(normalizeHomeSections([null, { id: 'trending-popular', order: 5 }])).toBeUndefined()
    expect(normalizeHomeSections([null, film, recent, { ...film, visible: true }])).toEqual([film, recent])
  })

  it('reopens with the active profile rails instead of copying another profile’s changes', async () => {
    const profiles = ['default', 'guest'].map((id) => ({
      id, name: id, avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1,
    }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
    localStorage.setItem('kinora.active_profile.v1', 'default')

    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    function SwitchAndEdit() {
      const { switchProfile } = useProfiles()
      return <>
        <button id="switch-profile" onClick={() => switchProfile('guest')}>Switch to guest</button>
        <HomeCustomizeModal open onClose={() => {}} />
      </>
    }

    try {
      await act(async () => root.render(
        <ProfileProvider><StoreProvider><ToastProvider><SwitchAndEdit /></ToastProvider></StoreProvider></ProfileProvider>,
      ))
      const press = async (selector: string) => {
        const control = host.querySelector<HTMLButtonElement>(selector)
        expect(control).not.toBeNull()
        await act(async () => control!.click())
      }

      await press('button[aria-label="Hide Movies"]')
      await press('#switch-profile')
      expect(host.querySelector('button[aria-label="Hide Movies"]')).not.toBeNull()
      await press('button[aria-label="Hide Explore Genres"]')

      const read = (id: string) => loadUserPreferences(id).homeSectionsConfig
      expect(read('default').find((section) => section.id === 'trending-popular')?.visible).toBe(false)
      expect(read('guest').find((section) => section.id === 'trending-popular')?.visible).toBe(true)
      expect(read('guest').find((section) => section.id === 'explore-genres')?.visible).toBe(false)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('keeps focus on the moved rail when its original movement button becomes disabled', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => root.render(
        <ProfileProvider><StoreProvider><ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider></StoreProvider></ProfileProvider>,
      ))
      const rail = host.querySelectorAll('.customize-rail-item')[1]!
      const moveUp = rail.querySelector<HTMLButtonElement>('[data-move-direction="up"]')!
      const moveDown = rail.querySelector<HTMLButtonElement>('[data-move-direction="down"]')!
      moveUp.focus()
      await act(async () => moveUp.click())
      expect(moveUp.disabled).toBe(true)
      expect(document.activeElement).toBe(moveDown)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('keeps an old saved layout through refused toggle, move and reset, then commits each explicit retry', async () => {
    const name = 'kinora.userPreferences.v1.default'
    const legacyName = 'kinora.home_sections.v1.default'
    const legacy = [{ id: 'continue-watching', title: 'Continue Watching', visible: true, order: 1 },
      { id: 'explore-genres', title: 'Explore Genres', visible: false, order: 2 }]
    const original = JSON.stringify({ version: 1, cardDensity: 'spacious', hiddenItems: ['owned-title'] })
    localStorage.setItem(name, original)
    const legacyBytes = JSON.stringify(legacy)
    localStorage.setItem(legacyName, legacyBytes)
    expect(loadUserPreferences().homeSectionsConfig).toEqual(legacy)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    let refuse = true
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === name && refuse) throw new Error('Storage unavailable')
      nativeSetItem(key, value)
    })
    const control = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
    const density = () => host.querySelector('.density-btn.is-active strong')?.textContent
    const rails = () => [...host.querySelectorAll('.customize-rail-title')].map(el => el.textContent)
    const press = (button: HTMLButtonElement) => act(async () => { button.click() })
    try {
      await act(async () => {
        root.render(<ProfileProvider><StoreProvider><ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider></StoreProvider></ProfileProvider>)
      })
      const before = rails()
      await press(control('Hide Continue Watching')!)
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(control('Hide Continue Watching')).not.toBeNull()
      expect(localStorage.getItem(name)).toBe(original)
      expect(localStorage.getItem(legacyName)).toBe(legacyBytes)

      refuse = false
      await press(control('Hide Continue Watching')!)
      expect(control('Show Continue Watching')).not.toBeNull()
      expect(loadUserPreferences().homeSectionsCommitted).toBe(true)
      expect(loadUserPreferences().hiddenItems).toEqual(['owned-title'])
      expect(loadUserPreferences().homeSectionsConfig[0]?.visible).toBe(false)
      const toggled = localStorage.getItem(name)
      const move = control('Move Explore Genres up')!
      move.focus()
      refuse = true
      await press(move)
      expect(rails()).toEqual(before)
      expect(document.activeElement).toBe(move)
      expect(localStorage.getItem(name)).toBe(toggled)

      refuse = false
      await press(move)
      expect(rails().slice(0, 2)).toEqual(['Explore Genres', 'Continue Watching'])
      expect(document.activeElement).toBe(control('Move Explore Genres down'))
      const moved = localStorage.getItem(name)
      const reset = [...host.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent === 'Reset Default')!
      refuse = true
      await press(reset)
      expect(localStorage.getItem(name)).toBe(moved)
      expect(density()).toBe('Spacious')
      expect(control('Show Continue Watching')).not.toBeNull()
      refuse = false
      await press(reset)
      expect(density()).toBe('Comfortable')
      expect(control('Hide Continue Watching')).not.toBeNull()
      expect(loadUserPreferences().homeSectionsConfig[0]?.id).toBe('continue-watching')
      expect(localStorage.getItem(legacyName)).toBe(legacyBytes)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
