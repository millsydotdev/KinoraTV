// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { classifyPreviewAddress, TrailerPlayerModal } from './TrailerPlayerModal'
import { inNativeShell } from '../lib/native'

vi.mock('../lib/native', () => ({ inNativeShell: vi.fn(() => false) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const origin = 'http://127.0.0.1:5199'
const videoId = 'abCDeF12345'

describe('preview addresses', () => {
  it.each([
    ['https://www.youtube.com/watch?v=' + videoId + '&autoplay=1', 'https://www.youtube.com/watch?v=' + videoId],
    ['https://youtu.be/' + videoId, 'https://www.youtube.com/watch?v=' + videoId],
    ['https://www.youtube-nocookie.com/embed/' + videoId, 'https://www.youtube.com/watch?v=' + videoId],
    ['https://player.vimeo.com/video/1234?autoplay=1', 'https://vimeo.com/1234'],
    ['https://archive.org/embed/authored-item', 'https://archive.org/details/authored-item'],
  ])('offers only a canonical external address for %s in both runtimes', (raw, url) => {
    for (const native of [true, false]) expect(classifyPreviewAddress(raw, native, origin)).toEqual({ kind: 'external', url })
  })

  it.each([
    'https://fixture.invalid/embed/' + videoId,
    'https://player.fixture.invalid/page',
    'https://youtube.com.fixture.invalid/watch?v=' + videoId,
    'https://fixture.invalid/?next=https://youtube.com/watch?v=' + videoId,
    'https://youtube.com@fixture.invalid/watch?v=' + videoId,
    'https://user:pass@youtube.com/watch?v=' + videoId,
    'https://youtube.com:444/watch?v=' + videoId,
    'https://youtube.com/watch?v=' + videoId + '&v=aaa111bb222',
    '//youtube.com/watch?v=' + videoId,
    'http://youtube.com/watch?v=' + videoId,
    'javascript:alert(1)',
    'https://fixture.invalid/portal',
    'kstream://outside.invalid/session',
  ])('does not admit %s as a preview', raw => {
    for (const native of [true, false]) expect(classifyPreviewAddress(raw, native, origin)).toEqual({ kind: 'unavailable', reason: 'unsupported' })
  })

  it('keeps direct video on the applicable transport without widening native CSP', () => {
    expect(classifyPreviewAddress('/owned-preview.mp4', false, origin)).toEqual({ kind: 'direct', url: origin + '/owned-preview.mp4' })
    expect(classifyPreviewAddress(origin + '/owned-preview.mp4', true, origin)).toEqual({ kind: 'unavailable', reason: 'desktop' })
    expect(classifyPreviewAddress('kstream://localhost/owned-preview', true, 'null')).toEqual({ kind: 'direct', url: 'kstream://localhost/owned-preview' })
    expect(classifyPreviewAddress('http://kstream.localhost/owned-preview', true, origin)).toEqual({ kind: 'direct', url: 'http://kstream.localhost/owned-preview' })
  })
})

describe('actual trailer modal', () => {
  let root: Root
  let host: HTMLDivElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    vi.mocked(inNativeShell).mockReturnValue(true)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })
  const render = (root: Root, trailerUrl: string) => act(async () => root.render(
    <MemoryRouter><TrailerPlayerModal open onClose={() => {}} title="Owned source" trailerUrl={trailerUrl} sourcePreview playFullUrl="/watch/other-owner" /></MemoryRouter>,
  ))
  const button = (host: HTMLDivElement, name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!

  it('requires separate confirmation and preserves source boundaries', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await render(root, 'https://youtu.be/' + videoId)
    expect(host.querySelector('iframe, video')).toBeNull()
    expect(host.querySelector('a[href^="/watch/"]')).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('external service')
    await act(async () => button(host, 'Open Preview in Browser').click())
    expect(host.querySelector('dialog')?.textContent).toContain('www.youtube.com')
    expect(open).not.toHaveBeenCalled()
    await act(async () => button(host, 'Cancel').click())
    expect(open).not.toHaveBeenCalled()
    await act(async () => button(host, 'Open Preview in Browser').click())
    await act(async () => button(host, 'Open in Browser').click())
    expect(open).toHaveBeenCalledExactlyOnceWith('https://www.youtube.com/watch?v=' + videoId, '_blank', 'noopener,noreferrer')
  })

  it('shows unavailable status without a false iframe or direct player', async () => {
    await render(root, 'https://fixture.invalid/embed/' + videoId)
    expect(host.querySelector('iframe, video')).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('not a supported video')
    expect(button(host, 'Open Preview in Browser')).toBeUndefined()
    await render(root, origin + '/owned-preview.mp4')
    expect(host.querySelector('iframe, video')).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('desktop player transport')
  })
})
