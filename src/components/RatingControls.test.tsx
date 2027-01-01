// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastContext, ToastProvider, type ToastPush } from './Toast'
import { RatingControls } from './RatingControls'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { loadUserPreferences } from '../state/userPreferences'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('rating undo feedback', () => {
  afterEach(() => {
    localStorage.clear()
    document.body.replaceChildren()
  })

  it('ignores old dislike reasons when loading saved preferences with newer ratings', () => {
    const current = { reason: 'not-my-type', timestamp: 101 }
    const obsolete = { reason: 'dont-recommend-similar', timestamp: 99 }
    localStorage.setItem('kinora.userPreferences.v1.default', JSON.stringify({
      version: 1,
      ratings: { 'movie:liked-now': 'like', 'movie:still-disliked': 'dislike' },
      dislikeFeedback: { 'movie:liked-now': obsolete, 'movie:cleared': obsolete, 'movie:still-disliked': current },
      hiddenItems: ['movie:hidden'],
    }))
    const saved = loadUserPreferences()
    expect(saved.dislikeFeedback).toEqual({ 'movie:still-disliked': current })
    expect(saved.hiddenItems).toEqual(['movie:hidden'])
    expect(saved.ratings['movie:liked-now']).toBe('like')
  })

  it('clears a new rating and restores the previous rating when Undo is pressed', async () => {
    seedProfileRegistryFixture()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <ProfileProvider>
            <StoreProvider>
              <ToastProvider><RatingControls itemRef="movie:rating-undo-fixture" title="Fixture Film" /></ToastProvider>
            </StoreProvider>
          </ProfileProvider>,
        )
      })

      const click = async (label: string) => act(async () => {
        const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
        expect(button).toBeTruthy()
        button!.click()
      })
      const pressed = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.getAttribute('aria-pressed')
      const undoLatest = async () => act(async () => {
        const undos = Array.from(host.querySelectorAll<HTMLButtonElement>('.toast button')).filter((button) => button.textContent === 'Undo')
        expect(undos.length).toBeGreaterThan(0)
        undos.at(-1)!.click()
      })

      expect(pressed('Dislike this')).toBe('false')
      expect(pressed('Like this')).toBe('false')
      expect(pressed('Love this')).toBe('false')
      expect(pressed('Hide from discovery')).toBe('false')
      await click('Like this')
      expect(pressed('Like this')).toBe('true')
      expect(pressed('Dislike this')).toBe('false')
      await undoLatest()
      expect(pressed('Like this')).toBe('false')

      await click('Like this')
      await click('Love this')
      expect(pressed('Love this')).toBe('true')
      expect(pressed('Like this')).toBe('false')
      await undoLatest()
      expect(pressed('Like this')).toBe('true')
      expect(pressed('Love this')).toBe('false')

      await click('Dislike this')
      const reason = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => button.textContent?.includes('Not my type of content'))
      expect(reason).toBeTruthy()
      await act(async () => reason!.click())
      expect(pressed('Dislike this')).toBe('true')
      expect(pressed('Like this')).toBe('false')
      await click('Hide from discovery')
      expect(pressed('Hide from discovery')).toBe('true')
      await click('Hide from discovery')
      expect(pressed('Hide from discovery')).toBe('false')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('reports refusal without success and escaped undo cannot mutate a remounted owner', async () => {
    seedProfileRegistryFixture()
    const key = 'kinora.userPreferences.v1.default'
    const item = 'movie:rating-lifecycle-fixture'
    const baseline = JSON.stringify({ version: 1, ratings: { [item]: 'dislike' } })
    localStorage.setItem(key, baseline)
    const push = vi.fn<ToastPush>()
    const set = localStorage.setItem.bind(localStorage)
    let refuse = true
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((storageKey, value) => {
      if (storageKey === key && refuse) throw Error('storage refused')
      set(storageKey, value)
    })
    const host = document.body.appendChild(document.createElement('div'))
    let root = createRoot(host)
    const mount = () => act(async () => root.render(
      <ProfileProvider><StoreProvider><ToastContext.Provider value={push}>
        <RatingControls itemRef={item} title="Fixture Film" />
      </ToastContext.Provider></StoreProvider></ProfileProvider>
    ))
    const click = (label: string) => act(async () => {
      const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
      expect(button).not.toBeNull()
      button!.click()
    })
    try {
      await mount()
      await click('Like this')
      expect(localStorage.getItem(key)).toBe(baseline)
      expect(push.mock.calls.some(([message]) => message.includes('Liked'))).toBe(false)
      expect(push).toHaveBeenCalledWith('Rating change could not be confirmed.')
      refuse = false
      await click('Like this')
      expect(loadUserPreferences().ratings[item]).toBe('like')
      const action = push.mock.calls.at(-1)?.[1]
      expect(action && 'run' in action).toBe(true)
      if (!action || !('run' in action)) throw Error('No real Undo action')
      await act(async () => root.unmount())
      root = createRoot(host)
      await mount()
      await click('Love this')
      const current = localStorage.getItem(key)
      expect(loadUserPreferences().ratings[item]).toBe('strong-like')
      action.run()
      expect(localStorage.getItem(key)).toBe(current)
      expect(loadUserPreferences().ratings[item]).toBe('strong-like')
      expect(push).toHaveBeenCalledWith('Rating undo could not be confirmed.')
    } finally {
      spy.mockRestore()
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('exposes star choices with pressed state and reports the selected rating', async () => {
    seedProfileRegistryFixture()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <ProfileProvider>
            <StoreProvider>
              <ToastProvider><RatingControls itemRef="movie:star-rating-fixture" title="Fixture Film" showStars /></ToastProvider>
            </StoreProvider>
          </ProfileProvider>,
        )
      })

      const group = host.querySelector('[role="group"][aria-label="1 to 5 star rating"]')
      const thirdStar = host.querySelector<HTMLButtonElement>('button[aria-label="3 stars"]')
      expect(group).toBeTruthy()
      expect(thirdStar?.getAttribute('aria-pressed')).toBe('false')

      await act(async () => { thirdStar!.click() })
      expect(host.querySelector('button[aria-label="3 stars"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(host.textContent).toContain('Rated Fixture Film 3 out of 5')

      await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="3 stars"]')!.click() })
      expect(host.querySelector('button[aria-label="3 stars"]')?.getAttribute('aria-pressed')).toBe('false')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
