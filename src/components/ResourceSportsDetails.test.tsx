// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SPORTS_PUBLISHER_FEED, type MediaResource } from '../data/personalLibrary'
import { ResourceDetailModal } from './ResourceDetailModal'
import { getRoleLabel } from './ResourceCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const podcastMount = vi.hoisted(() => vi.fn())
vi.mock('./PodcastFeedModal', () => ({
  PodcastFeedModal: ({ podcast }: { podcast: MediaResource }) => {
    podcastMount(podcast.id)
    return <div data-testid="podcast-feed-control" />
  },
}))

const sports: MediaResource = {
  id: 'local-sport', name: 'Sports Report', description: 'Sports desk', resourceType: 'rss',
  category: 'sports', subcategory: 'sports-news', url: 'https://sports.example/feed?key=PRIVATE-MARKER',
  provider: 'Sports editorial', discoveryUrl: 'https://sports.example/feed?key=PRIVATE-MARKER',
  dateDiscovered: '2026-12-11', lastVerified: '2026-12-11', verificationStatus: 'verified',
  provides: 'Publisher notes', supportedByKinora: true, tags: [SPORTS_PUBLISHER_FEED],
}

describe('Sports publisher source details', () => {
  let root: Root
  let host: HTMLDivElement
  const save = vi.fn<(updates: Partial<MediaResource>) => boolean>()
  const verify = vi.fn()
  const play = vi.fn()
  const button = (label: string) => [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === label)
  const press = (label: string) => act(async () => { button(label)!.click() })
  const render = (resource: MediaResource) => act(async () => root.render(<MemoryRouter>
    <ResourceDetailModal resource={resource} inLibrary isCustomResource isFavourite={false} userNotes=""
      onClose={() => {}} onToggleLibrary={() => {}} onToggleFavourite={() => {}} onSaveNotes={() => true}
      onSaveConfig={save} onVerifyNow={verify} onPlay={play} />
  </MemoryRouter>))

  beforeEach(() => {
    save.mockReset().mockReturnValue(true)
    verify.mockClear()
    play.mockClear()
    podcastMount.mockClear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => { await act(async () => root.unmount()); host.remove() })

  it('labels only the validated feed, never opens the private endpoint, and never mounts the Podcast path', async () => {
    const corruptLegacy = { ...sports, playbackUrl: 'https://media.example/sample.mp3', playbackType: 'audio' as const }
    await render(corruptLegacy)
    expect(getRoleLabel(corruptLegacy)).toBe('Sports Publisher Feed')
    expect(document.body.textContent).toContain('Recorded feed status: Verified (not independently checked this session)')
    expect(document.body.textContent).toContain('Publisher host:')
    expect(document.body.textContent).toContain('sports.example')
    expect(document.body.innerHTML).not.toContain('PRIVATE-MARKER')
    expect(document.body.innerHTML).not.toContain('sample.mp3')
    for (const action of ['Browse Episodes', 'Open Resource Portal', 'Check Availability', 'Play Stream']) expect(button(action)).toBeUndefined()
    expect(document.querySelector('a[href="/sports"]')?.textContent).toBe('Open Sports reports')
    expect(document.querySelector('[data-testid="podcast-feed-control"]')).toBeNull()
    expect(verify).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
    await render({ ...sports, verificationStatus: 'discovered', lastVerified: 'Not checked' })
    expect(document.body.textContent).toContain('Recorded feed status: Discovered (not independently checked this session)')
  })

  it('uses no pre-filled value and never submits a private address to keep it unchanged', async () => {
    await render(sports)
    await press('Edit Source Config')
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Replace feed address"]')!
    expect(input.value).toBe('')
    expect(document.body.innerHTML).not.toContain('PRIVATE-MARKER')
    expect(document.body.textContent).not.toContain('Direct Playback Stream URL')
    await press('Save Changes')
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: sports.name, provider: sports.provider })
  })

  it.each(['news', 'podcasts'])('does not hide normal RSS actions for %s records', async (category) => {
    await render({ ...sports, category, tags: [category] })
    expect([...document.querySelectorAll('button')].some(item => item.textContent?.includes('Open Resource Portal'))).toBe(true)
    await press('Browse Episodes')
    expect(podcastMount).toHaveBeenCalledWith(sports.id)
    await render(sports)
    expect(document.querySelector('[data-testid="podcast-feed-control"]')).toBeNull()
    expect(document.body.innerHTML).not.toContain('PRIVATE-MARKER')
  })
})
