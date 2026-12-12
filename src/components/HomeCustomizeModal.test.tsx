// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeCustomizeModal } from './HomeCustomizeModal'
import { ToastProvider } from './Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { normalizeHomeSections } from '../state/userPreferences'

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

      const read = (id: string) => JSON.parse(localStorage.getItem(`kinora.home_sections.v1.${id}`) ?? '[]') as { id: string; visible: boolean }[]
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

  it('shows a save failure when the section layout cannot be written', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('kinora.home_sections.v1.')) throw new Error('Storage unavailable')
      nativeSetItem(key, value)
    })
    try {
      await act(async () => {
        root.render(
          <ProfileProvider>
            <StoreProvider>
              <ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider>
            </StoreProvider>
          </ProfileProvider>,
        )
      })

      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="Hide Continue Watching"]')!.click()
      })

      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(setItem).toHaveBeenCalled()
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
