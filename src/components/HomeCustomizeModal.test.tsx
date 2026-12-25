// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeCustomizeModal } from './HomeCustomizeModal'
import { ToastProvider } from './Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import {
  homeHubScheduleSize, homeHubScheduleVisible, loadUserPreferences, normalizeHomeSections,
  withHomeHubScheduleSize, withHomeHubScheduleVisibility, withHomeWidgetVisibility,
} from '../state/userPreferences'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Happy DOM's Storage proxy can retain a vi.spyOn replacement after global
// restoreAllMocks. Capture the real methods once and explicitly replace and
// restore fixture adapters, as the local music favourites tests do.
const originalSetItem=localStorage.setItem.bind(localStorage)
const originalGetItem=localStorage.getItem.bind(localStorage)
const fixtureSetItem=(writer:typeof localStorage.setItem)=>Object.defineProperty(localStorage,'setItem',{value:writer,configurable:true,writable:true})
const fixtureGetItem=(reader:typeof localStorage.getItem)=>Object.defineProperty(localStorage,'getItem',{value:reader,configurable:true,writable:true})
const restoreStorageFixture=()=>{fixtureSetItem(originalSetItem);fixtureGetItem(originalGetItem)}

describe('Home customization persistence feedback', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    restoreStorageFixture()
    localStorage.clear()
  })

  it('recovers corrupt rail shapes without dropping a valid hidden ordered section', () => {
    const film = { id: 'trending-popular', title: 'Movies', visible: false, order: 3 }
    const recent = { id: 'recently-added', title: 'Recently Added', visible: true, order: 1 }
    expect(normalizeHomeSections({ rails: [] })).toBeUndefined()
    expect(normalizeHomeSections([null, { id: 'trending-popular', order: 5 }])).toBeUndefined()
    expect(normalizeHomeSections([null, film, recent, { ...film, visible: true }])).toEqual([film, recent])
  })

  it('admits the independent boolean only for the known EPG rail and preserves other layout records', () => {
    const films = { id: 'trending-popular', title: 'Saved Films caption', visible: true, order: 3 }
    const epg = { id: 'live-tv-right-now', title: 'Saved Live caption', visible: false, order: 8 }
    const original = [films, epg]
    const removed = withHomeHubScheduleVisibility(original, false)
    expect(homeHubScheduleVisible(original)).toBe(true)
    expect(normalizeHomeSections(removed)).toEqual([films, { ...epg, sideHubVisible: false }])
    expect(removed[0]).toBe(films)
    expect(withHomeHubScheduleVisibility(removed, false)).toBe(removed)
    expect(normalizeHomeSections([{ ...films, sideHubVisible: false }, { ...epg, sideHubVisible: 'false' }])).toEqual(original)
    const partial = withHomeHubScheduleVisibility([films], false)
    expect(partial.map(section => [section.id, section.visible])).toEqual([['trending-popular', true], ['live-tv-right-now', false]])
    expect(homeHubScheduleVisible(partial)).toBe(false)
  })

  it('keeps supported size and placement independent without populating a partial layout', () => {
    const films = { id: 'trending-popular', title: 'Owned Films', visible: true, order: 3 }
    const original = [films]
    const sized = withHomeHubScheduleSize(original, 'compact')
    expect(homeHubScheduleSize(original)).toBe('standard')
    expect(sized[1]).toMatchObject({ id: 'live-tv-right-now', visible: false, sideHubSize: 'compact' })
    expect(withHomeHubScheduleSize(sized, 'unbounded')).toBe(sized)
    expect(withHomeWidgetVisibility(sized, 'recently-added', true)).toBe(sized)
    expect(withHomeWidgetVisibility(sized, 'live-tv-right-now', true)).toEqual([films, { ...sized[1], visible: true }])
    expect(normalizeHomeSections([{ ...films, sideHubSize: 'compact' }])).toEqual(original)
  })

  it('refuses a panel-only write, then explicitly retries without enabling a missing Home rail or affecting Guest', async () => {
    const key = 'kinora.userPreferences.v1.default'
    const guestKey = 'kinora.userPreferences.v1.guest'
    const profiles = ['default', 'guest'].map(id => ({
      id, name: id, avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1,
    }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    const onlyFilms = [{ id: 'trending-popular', title: 'Saved Films caption', visible: true, order: 9 }]
    const original = JSON.stringify({ version: 1, homeSectionsConfig: onlyFilms })
    localStorage.setItem(key, original)
    localStorage.setItem(guestKey, original)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    let refuse = true
    fixtureSetItem((storageKey, value) => {
      if (storageKey === key && refuse) throw new Error('Storage unavailable')
      nativeSetItem(storageKey, value)
    })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    function Ctl() {
      const { switchProfile } = useProfiles()
      return <>
        <button id="switch-guest" onClick={() => switchProfile('guest')}>Switch to guest</button>
        <HomeCustomizeModal open onClose={() => {}} />
      </>
    }
    const panelButton = (enabled: boolean) => host.querySelector<HTMLButtonElement>(enabled
      ? '[aria-label="Remove from Live & Library: Channel schedules"]'
      : '[aria-label="Add to Live & Library: Channel schedules"]')
    try {
      await act(async () => root.render(<ProfileProvider><StoreProvider><ToastProvider><Ctl /></ToastProvider></StoreProvider></ProfileProvider>))
      const gallery = host.querySelector('section[aria-label="Widget gallery"]')!
      expect([...gallery.querySelectorAll('[role="group"]')].map(group => group.getAttribute('aria-label')))
        .toEqual(['Continue Watching', 'Live TV Right Now', 'Current activity'])
      const size = gallery.querySelector<HTMLSelectElement>('select')!
      const choose = () => act(async () => {
        size.value = 'compact'
        size.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(size.value).toBe('standard')
      await choose()
      expect(size.value).toBe('standard')
      expect(localStorage.getItem(key)).toBe(original)
      refuse = false
      await choose()
      expect(size.value).toBe('compact')
      const compactBytes = localStorage.getItem(key)
      refuse = true
      expect(panelButton(true)).not.toBeNull()
      await act(async () => panelButton(true)!.click())
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(panelButton(true)).not.toBeNull()
      expect(localStorage.getItem(key)).toBe(compactBytes)
      refuse = false
      await act(async () => panelButton(true)!.click())
      expect(panelButton(false)).not.toBeNull()
      expect(size.disabled).toBe(true)
      expect(loadUserPreferences().homeSectionsConfig).toEqual([
        ...onlyFilms, { id: 'live-tv-right-now', title: 'Live TV Right Now', visible: false, order: 10, sideHubVisible: false, sideHubSize: 'compact' },
      ])
      await act(async () => panelButton(false)!.click())
      expect(panelButton(true)).not.toBeNull()
      expect(loadUserPreferences().homeSectionsConfig[1]).toMatchObject({ visible: false, sideHubVisible: true, sideHubSize: 'compact' })
      expect(size.disabled).toBe(false)
      expect(size.value).toBe('compact')
      await act(async () => panelButton(true)!.click())
      const activityButton = (part: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${part} summary"]`)!
      const activityBefore = localStorage.getItem(key)
      refuse = true
      await act(async () => activityButton('Show Background tasks').click())
      expect(activityButton('Show Background tasks').getAttribute('aria-pressed')).toBe('true')
      expect(localStorage.getItem(key)).toBe(activityBefore)
      refuse = false
      await act(async () => activityButton('Show Background tasks').click())
      expect(activityButton('Show Background tasks').getAttribute('aria-pressed')).toBe('false')
      expect(activityButton('Show Live TV playback').getAttribute('aria-pressed')).toBe('true')
      expect(loadUserPreferences().homeHubActivityVisibility).toEqual({ playback: true, tasks: false })
      expect(loadUserPreferences().homeSectionsConfig).toEqual(JSON.parse(activityBefore!).homeSectionsConfig)
      refuse = true
      await act(async () => activityButton('Show Background tasks').click())
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      await act(async () => host.querySelector<HTMLButtonElement>('#switch-guest')!.click())
      expect(host.querySelector('[role="status"]')?.textContent ?? '').not.toContain('Save failed')
      expect(activityButton('Show Background tasks').getAttribute('aria-pressed')).toBe('true')
      expect(loadUserPreferences('default').homeHubActivityVisibility?.tasks).toBe(false)
      expect(panelButton(true)).not.toBeNull()
      expect(localStorage.getItem(guestKey)).toBe(original)
      expect(host.querySelector<HTMLSelectElement>('section[aria-label="Widget gallery"] select')?.value).toBe('standard')
      expect(homeHubScheduleVisible(loadUserPreferences('default').homeSectionsConfig)).toBe(false)
    } finally {
      try { await act(async () => root.unmount()) }
      finally { restoreStorageFixture();host.remove() }
    }
  })

  it('locks Home edits after an unconfirmed durable attempt, then reloads the canonical result', async () => {
    const key = 'kinora.userPreferences.v1.default'
    const initial = JSON.stringify({ version: 1, ratings: { 'movie:keep': 'like' } })
    // Existing preference bytes require a valid admitted profile registry.
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{
      id: 'default', name: 'Default', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1,
    }]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem(key, initial)
    const get = localStorage.getItem.bind(localStorage)
    const set = localStorage.setItem.bind(localStorage)
    let failReadback = false
    let armWrite = false
    let writes = 0
    fixtureGetItem(storageKey => {
      if (storageKey === key && failReadback) throw new Error('Readback unavailable')
      return get(storageKey)
    })
    fixtureSetItem((storageKey, value) => {
      set(storageKey, value)
      if (storageKey === key && armWrite) { writes++; failReadback = true }
    })
    const host = document.body.appendChild(document.createElement('div'))
    let root = createRoot(host)
    const mount = () => act(async () => root.render(<ProfileProvider><StoreProvider><ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider></StoreProvider></ProfileProvider>))
    const button = () => host.querySelector<HTMLButtonElement>('[aria-label="Show Background tasks summary"]')!
    try {
      await mount()
      expect(button()).not.toBeNull()
      expect(button().disabled).toBe(false)
      expect(button().getAttribute('aria-pressed')).toBe('true')
      expect(writes).toBe(0)
      armWrite = true
      await act(async () => button().click())
      expect(host.textContent).toContain('Save not confirmed')
      expect(button().disabled).toBe(true)
      expect(button().getAttribute('aria-pressed')).toBe('true')
      await act(async () => button().click())
      expect(writes).toBe(1)
      armWrite = false
      failReadback = false
      expect(JSON.parse(get(key)!)).toMatchObject({ ratings: { 'movie:keep': 'like' }, homeHubActivityVisibility: { tasks: false } })
      await act(async () => root.unmount())
      root = createRoot(host)
      await mount()
      expect(button().disabled).toBe(false)
      expect(button().getAttribute('aria-pressed')).toBe('false')
    } finally {
      try { await act(async () => root.unmount()) }
      finally { restoreStorageFixture();host.remove() }
    }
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
      try { await act(async () => root.unmount()) }
      finally { restoreStorageFixture();host.remove() }
    }
  })

  it('moves only saved members of a legacy partial layout through refusal and retry', async () => {
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Primary User',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const key = 'kinora.userPreferences.v1.default'
    const legacyKey = 'kinora.home_sections.v1.default'
    const movies = { id: 'trending-popular', title: 'Owned Movies', visible: true, order: 10 }
    const archives = { id: 'cultural-vault', title: 'Saved Archives', visible: false, order: 30 }
    const original = JSON.stringify({ version: 1, cardDensity: 'spacious' })
    const legacy = JSON.stringify([movies, archives])
    localStorage.setItem(key, original)
    localStorage.setItem(legacyKey, legacy)
    const set = localStorage.setItem.bind(localStorage)
    let refuse = true
    fixtureSetItem((target, value) => {
      if (target === key && refuse) throw new Error('Storage unavailable')
      set(target, value)
    })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const button = (name: string) => host.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]')!
    const press = (name: string) => act(async () => button(name).click())
    const names = () => [...host.querySelectorAll('.customize-rail-title')].map(node => node.textContent)
    try {
      await act(async () => root.render(
        <ProfileProvider><StoreProvider><ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider></StoreProvider></ProfileProvider>,
      ))
      expect(names().slice(0, 2)).toEqual(['Owned Movies', 'Saved Archives'])
      expect(button('Move Continue Watching up').disabled).toBe(true)
      expect(button('Move Continue Watching down').disabled).toBe(true)
      expect(button('Move Saved Archives down').disabled).toBe(true)
      button('Move Saved Archives up').focus()
      await press('Move Saved Archives up')
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(names().slice(0, 2)).toEqual(['Owned Movies', 'Saved Archives'])
      expect(document.activeElement).toBe(button('Move Saved Archives up'))
      expect(localStorage.getItem(key)).toBe(original)

      refuse = false
      await press('Move Saved Archives up')
      expect(names().slice(0, 2)).toEqual(['Saved Archives', 'Owned Movies'])
      expect(document.activeElement).toBe(button('Move Saved Archives down'))
      expect(button('Move Owned Movies down').disabled).toBe(true)
      expect(loadUserPreferences().homeSectionsConfig).toEqual([
        { ...archives, order: 10 }, { ...movies, order: 30 },
      ])
      expect(loadUserPreferences().cardDensity).toBe('spacious')
      expect(localStorage.getItem(legacyKey)).toBe(legacy)
      expect(button('Add to Home: Continue Watching')).not.toBeNull()
    } finally {
      try { await act(async () => root.unmount()) }
      finally { restoreStorageFixture();host.remove() }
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
      try { await act(async () => root.unmount()) }
      finally { restoreStorageFixture();host.remove() }
    }
  })

  it('keeps an old saved layout through refused toggle, move and reset, then commits each explicit retry', async () => {
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Primary User',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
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
    fixtureSetItem((key, value) => {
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
      await press(control('Remove from Home: Continue Watching')!)
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(control('Remove from Home: Continue Watching')).not.toBeNull()
      expect(localStorage.getItem(name)).toBe(original)
      expect(localStorage.getItem(legacyName)).toBe(legacyBytes)

      refuse = false
      await press(control('Remove from Home: Continue Watching')!)
      expect(control('Add to Home: Continue Watching')).not.toBeNull()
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
      expect(control('Add to Home: Continue Watching')).not.toBeNull()
      refuse = false
      await press(reset)
      expect(density()).toBe('Comfortable')
      expect(control('Remove from Home: Continue Watching')).not.toBeNull()
      expect(loadUserPreferences().homeSectionsConfig[0]?.id).toBe('continue-watching')
      expect(localStorage.getItem(legacyName)).toBe(legacyBytes)
    } finally {
      try { await act(async () => { root.unmount() }) }
      finally { restoreStorageFixture();host.remove() }
    }
  })
})
