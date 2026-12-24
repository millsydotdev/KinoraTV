// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { ToastProvider } from './Toast'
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
      const undoLatest = async () => act(async () => {
        const undos = Array.from(host.querySelectorAll<HTMLButtonElement>('.toast button')).filter((button) => button.textContent === 'Undo')
        expect(undos.length).toBeGreaterThan(0)
        undos.at(-1)!.click()
      })

      await click('Like this')
      expect(host.querySelector('button[aria-label="Remove like"]')).toBeTruthy()
      await undoLatest()
      expect(host.querySelector('button[aria-label="Like this"]')).toBeTruthy()

      await click('Like this')
      await click('Love this')
      expect(host.querySelector('button[aria-label="Remove love"]')).toBeTruthy()
      await undoLatest()
      expect(host.querySelector('button[aria-label="Remove like"]')).toBeTruthy()
      expect(host.querySelector('button[aria-label="Love this"]')).toBeTruthy()
    } finally {
      await act(async () => { root.unmount() })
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
