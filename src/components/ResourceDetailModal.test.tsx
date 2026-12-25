// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import type { MediaResource, ResourceEndpointCheck } from '../data/personalLibrary'
import { ResourceDetailModal } from './ResourceDetailModal'
import { getRoleLabel } from './ResourceCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
async function mount(
  onVerifyNow: (id: string) => void | Promise<void>,
  resource = DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!,
  onPlay?: (resource: MediaResource) => void,
  inLibrary = false,
  onSaveNotes: (notes: string) => boolean = () => true,
  endpointCheck?: ResourceEndpointCheck,
) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(
    <MemoryRouter><ResourceDetailModal
      resource={resource}
      inLibrary={inLibrary}
      isFavourite={false}
      userNotes=""
      onClose={() => {}}
      onToggleLibrary={() => {}}
      onToggleFavourite={() => {}}
      onSaveNotes={onSaveNotes}
      onVerifyNow={onVerifyNow}
      endpointCheck={endpointCheck}
      onPlay={onPlay}
    /></MemoryRouter>,
  ))
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  document.body.replaceChildren()
})

describe('ResourceDetailModal availability checks', () => {
  it.each([
    ['api', false], ['directory', false], ['archive', false], ['rss', true], ['stream', true],
  ] as const)('limits podcast %s availability to supported endpoints', async (resourceType, allowed) => {
    const check = vi.fn()
    const resource: MediaResource = {
      ...DISCOVERED_RESOURCES[0]!,
      category: 'podcasts',
      resourceType,
      playbackUrl: resourceType === 'stream' ? 'https://example.test/stream.mp3' : undefined,
      playbackType: resourceType === 'stream' ? 'audio' : undefined,
    }
    await mount(check, resource)
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Check Availability'))
    expect(Boolean(button)).toBe(allowed)
    if (allowed) await act(async () => button!.click())
    expect(check).toHaveBeenCalledTimes(allowed ? 1 : 0)
  })

  it('keeps historical status, actual endpoint result and entitlement separate', async () => {
    const reference = DISCOVERED_RESOURCES.find(item => item.id === 'res-meta-fanart-tv')!
    const check = vi.fn()
    await mount(check, reference)
    expect(document.body.textContent).toContain('Recorded catalogue status:')
    expect(document.body.textContent).toContain('External / Catalog Reference')
    expect(document.body.textContent).not.toContain('Directly Supported')
    expect([...document.querySelectorAll('button')].find(item => item.textContent?.includes('Check Availability'))).toBeUndefined()
    expect(check).not.toHaveBeenCalled()
  })

  it('shows actual endpoint response without turning it into a playback or rights claim', async () => {
    const feed = DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!
    await mount(vi.fn(), feed, undefined, false, () => true, { status: 'responded', checkedAt: 1 })
    expect(document.body.textContent).toContain('Recorded catalogue status:')
    expect(document.body.textContent).toContain('Endpoint responded; playback, entitlement and rights not tested.')
    expect(document.body.textContent).toContain(feed.lastVerified)
  })

  it('stays pending until the actual check completes', async () => {
    let resolve!: () => void
    const check = vi.fn(() => new Promise<void>((done) => { resolve = done }))
    await mount(check)
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Check Availability'))!

    await act(async () => button.click())
    expect(button.disabled).toBe(true)
    expect(button.textContent).toContain('Checking...')
    expect(check).toHaveBeenCalledWith(DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!.id)

    await act(async () => resolve())
    expect(button.disabled).toBe(false)
    expect(button.textContent).toContain('Check Availability')
  })

  it('shows a retryable error when the check rejects', async () => {
    await mount(async () => { throw new Error('private endpoint detail') })
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Check Availability'))!

    await act(async () => button.click())
    expect(await document.querySelector('[role="alert"]')?.textContent).toBe('Availability check failed. Try again.')
    expect(button.disabled).toBe(false)
  })
})

describe('ResourceDetailModal media and provider boundary', () => {
  const sample: MediaResource = {
    id: 'synthetic-station-index',
    name: 'Station Index',
    description: 'Directory of stations with a sample URL',
    resourceType: 'directory',
    category: 'radio',
    subcategory: 'directories',
    url: 'https://example.test/directory',
    provider: 'Example',
    discoveryUrl: 'https://example.test/about',
    dateDiscovered: '2026-12-07',
    lastVerified: '2026-12-07',
    verificationStatus: 'discovered',
    provides: 'Station catalogue',
    supportedByKinora: true,
    playbackUrl: 'https://example.test/sample.mp3',
    playbackType: 'audio',
    tags: [],
  }

  const buttonWithLabel = (text: string) => [...document.querySelectorAll('button')]
    .find((button) => button.textContent?.includes(text))

  it('keeps legacy catalogue capability prose out of the displayed provider property', async () => {
    const source = DISCOVERED_RESOURCES.find(item => item.id === 'res-edu-oxford-podcasts')!
    await mount(vi.fn(), {...source,provider:source.provides,artworkUrl:undefined},vi.fn())
    const provider = [...document.querySelectorAll('.res-detail-prop')]
      .find(item => item.querySelector('.res-detail-prop-label')?.textContent === 'Provider')
    expect(provider?.querySelector('.res-detail-prop-val')?.textContent).toBe('Not listed')
    expect(document.querySelector('.res-detail-desc')?.textContent).toBe(source.description)
  })

  it.each([
    ['directory', 'External Web Resource', 'Directory'],
    ['api', 'Metadata Database', 'Metadata API'],
    ['dataset', 'Metadata Database', 'Metadata Dataset'],
    ['rss', 'Podcast Show', 'Podcast Show'],
  ] as const)('does not promote a %s that links to a sample to a direct stream', async (resourceType, badge, cardLabel) => {
    const resource = { ...sample, resourceType }
    await mount(vi.fn(), resource, vi.fn())
    expect(getRoleLabel(resource)).toBe(cardLabel)

    expect(document.querySelector('.res-cap-pill')?.textContent).toBe(badge)
    expect(buttonWithLabel('Play Stream')).toBeUndefined()
    expect(buttonWithLabel('Open Resource Portal')).toBeTruthy()
    if (resourceType === 'rss') expect(buttonWithLabel('Browse Episodes')).toBeTruthy()
  })

  it.each(['res-pod-podcast-index', 'res-podcasts-podcast-index', 'res-podcasts-listen-notes', 'res-podcasts-ia-old-time-radio', 'res-podcasts-mercury-theatre-on-the-air', 'res-podcasts-pacifica-radio-archives'])('does not send podcast directory reference %s to the RSS reader', async (id) => {
    const resource = DISCOVERED_RESOURCES.find((item) => item.id === id)!
    const launch = vi.fn()
    await mount(vi.fn(), resource, launch)
    expect(resource.supportedByKinora).toBe(false)
    if (resource.resourceType === 'api') expect(document.querySelector('.res-cap-pill')?.textContent).toBe('Metadata Database')
    expect(document.body.textContent).toContain('External / Catalog Reference')
    expect(buttonWithLabel('Browse Episodes')).toBeUndefined()
    expect(buttonWithLabel('Play Stream')).toBeUndefined()
    expect(buttonWithLabel('Open Resource Portal')).toBeTruthy()
    expect(launch).not.toHaveBeenCalled()
  })

  it('routes a connected News RSS feed to the News desk, never podcast episodes', async () => {
    const news: MediaResource = { ...sample, name: 'Owned News fixture', category: 'news', resourceType: 'rss',
      tags: ['news-feed', 'personal'], supportedByKinora: true }
    const verify = vi.fn()
    const play = vi.fn()
    await mount(verify, news, play, true)
    expect(getRoleLabel(news)).toBe('News Publisher Feed')
    expect(document.querySelector('.res-cap-pill')?.textContent).toBe('News Publisher Feed')
    expect(document.body.textContent).toContain('Headlines and summaries only')
    expect(buttonWithLabel('Browse Episodes')).toBeUndefined()
    expect(buttonWithLabel('Open Resource Portal')).toBeUndefined()
    expect(buttonWithLabel('Play Stream')).toBeUndefined()
    expect(buttonWithLabel('Check Availability')).toBeUndefined()
    expect(document.querySelector('a[href="/news"]')?.textContent).toBe('Open News desk')
    expect(verify).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })

  it('still plays an individual direct audio stream', async () => {
    const resource: MediaResource = { ...sample, resourceType: 'stream', name: 'Example FM' }
    const onPlay = vi.fn()
    await mount(vi.fn(), resource, onPlay)

    expect(document.querySelector('.res-cap-pill')?.textContent).toBe('Live Audio Stream')
    await act(async () => { buttonWithLabel('Play Stream')!.click() })
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(resource)
  })
})


describe('ResourceDetailModal notes save', () => {
  it('keeps the editor and announces refusal until a successful explicit retry', async () => {
    const save = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    await mount(() => {}, DISCOVERED_RESOURCES[0]!, undefined, true, save)
    const named = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!
    await act(async () => named('Edit notes').click())
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Personal notes"]')!
    expect(field).toBeTruthy()
    await act(async () => named('Save Notes').click())
    expect(document.querySelector('textarea[aria-label="Personal notes"]')).toBe(field)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Your draft is still here')
    await act(async () => named('Save Notes').click())
    expect(document.querySelector('textarea[aria-label="Personal notes"]')).toBeNull()
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })
})
