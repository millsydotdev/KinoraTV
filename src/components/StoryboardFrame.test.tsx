// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { StoryboardFrame } from './StoryboardFrame'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('reveals only a decoded frame with an in-bounds sprite crop; failed artwork stays hidden', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const cue = { url: '/sheet.jpg', startSec: 0, endSec: 10, x: 160, y: 0, w: 160, h: 90 }
  try {
    await act(async () => root.render(<StoryboardFrame cue={cue} src={cue.url} />))
    const image = host.querySelector('img')!
    expect(image.parentElement?.hidden).toBe(true)
    Object.defineProperty(image, 'naturalWidth', { value: 320 })
    Object.defineProperty(image, 'naturalHeight', { value: 90 })
    await act(async () => { image.dispatchEvent(new Event('load')) })
    expect(image.parentElement?.hidden).toBe(false)
    expect(image.style.left).toBe('-132px')
    await act(async () => root.render(<StoryboardFrame cue={{ ...cue, x: 300 }} src={cue.url} />))
    expect(image.parentElement?.hidden).toBe(true)
    await act(async () => root.render(<StoryboardFrame cue={cue} src={cue.url} />))
    await act(async () => { image.dispatchEvent(new Event('error')) })
    expect(image.parentElement?.hidden).toBe(true)
  } finally {
    await act(async () => root.unmount())
  }
})
