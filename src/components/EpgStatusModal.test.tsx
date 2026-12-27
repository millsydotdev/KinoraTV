// @vitest-environment happy-dom
// Unit tests for EpgStatusModal: EPG guide health, coverage metrics, and channel mapping diagnostics.
// Adheres strictly to typography standards: zero em-dashes.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EpgStatusModal, type EpgStatusModalProps } from './EpgStatusModal'
import { guideChannels, type GuideChannel } from '../lib/native'
import type { Channel } from '../data/types'
import type { GuideSource, GuideMatch, Mapping } from '../state/guides'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/native', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/native')>(), guideChannels: vi.fn(),
}))

function heldIndex() {
  let resolve!: (rows: GuideChannel[]) => void
  const promise = new Promise<GuideChannel[]>((done) => { resolve = done })
  return { promise, resolve }
}

const mockChannels: Channel[] = [
  {
    id: 'ch-1',
    number: 1,
    name: 'BBC One HD',
    cleanName: 'BBC One',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: null,
    mark: { text: 'BBC', tone: '#1e3a8a' },
    streamUrl: 'https://example.com/1.m3u8',
    hd: true,
    sourceId: null,
    tvgId: 'bbcone.uk',
    badges: [],
  },
  {
    id: 'ch-2',
    number: 2,
    name: 'BBC Two HD',
    cleanName: 'BBC Two',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: null,
    mark: { text: 'BBC', tone: '#1e3a8a' },
    streamUrl: 'https://example.com/2.m3u8',
    hd: true,
    sourceId: null,
    tvgId: null,
    badges: [],
  },
  {
    id: 'ch-3',
    number: 3,
    name: 'ITV 1',
    cleanName: 'ITV 1',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: null,
    mark: { text: 'ITV', tone: '#065f46' },
    streamUrl: 'https://example.com/3.m3u8',
    hd: false,
    sourceId: null,
    tvgId: 'itv1.uk',
    badges: [],
  },
]

const mockGuides: GuideSource[] = [
  {
    id: 'gd-1',
    name: 'UK Freeview EPG',
    origin: 'url',
    url: 'https://example.com/epg.xml',
    label: 'https://example.com/…',
    addedAt: 1000,
    lastSuccess: Date.now(),
    playlists: [],
    status: 'ready',
    op: 1,
    error: null,
    summary: {
      channels: 120,
      programmes: 4500,
      first: 1000,
      last: 2000,
      fetchedAt: Date.now(),
      skipped: 0,
      duplicates: 0,
      warnings: [],
    },
  },
]

const mockMappings: Mapping[] = [
  { channel: 'ch-3', guide: 'gd-1', xmltvId: 'itv1.uk' },
]

describe('EpgStatusModal component', () => {
  let root: Root | null = null
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount()
      })
      root = null
    }
    document.body.replaceChildren()
    vi.mocked(guideChannels).mockReset()
  })

  const firstPublication = 'a'.repeat(32)
  const secondPublication = 'b'.repeat(32)
  function diagnostics(firstCount = 1, secondCount = 0) {
    const apply = vi.fn()
    const props: EpgStatusModalProps = {
      open: true, onClose: vi.fn(), channels: mockChannels, guides: [
        { ...mockGuides[0]!, summary: { ...mockGuides[0]!.summary!, channels: firstCount, publication: firstPublication } },
        { ...mockGuides[0]!, id: 'gd-2', summary: { ...mockGuides[0]!.summary!, channels: secondCount, publication: secondPublication } },
      ],
      mappings: [], getMatch: () => ({ state: 'unmatched' }), onApplyBulkMappings: apply,
    }
    const render = async (changes: Partial<EpgStatusModalProps> = {}) => {
      await act(async () => { root!.render(<EpgStatusModal {...props} {...changes} />) })
    }
    const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(text))
    const scan = async () => { await act(async () => { button('Preview Auto-Match')!.click() }) }
    return { props, render, button, scan, apply }
  }

  it('reads one guide at a time while preserving name priority, guide order and channel order', async () => {
    const first = heldIndex()
    vi.mocked(guideChannels).mockReturnValueOnce(first.promise).mockResolvedValueOnce([
      { id: 'later-one', name: 'BBC One' }, { id: 'later-two', name: 'BBC Two' },
    ])
    const { render, scan, button, apply } = diagnostics(2, 2)
    await render({ channels: mockChannels.map((ch) => ch.id === 'ch-2' ? { ...ch, tvgId: 'alternate.feed' } : ch) })
    await scan()
    expect(guideChannels).toHaveBeenCalledExactlyOnceWith('gd-1', firstPublication)
    await act(async () => { first.resolve([
      { id: 'early-one', name: 'BBC One' }, { id: 'alternate.feed', name: 'Alternative' },
    ]) })
    expect(guideChannels).toHaveBeenNthCalledWith(2, 'gd-2', secondPublication)
    act(() => button('Apply All (2)')!.click())
    expect(apply).toHaveBeenCalledExactlyOnceWith([
      { channelId: 'ch-1', guideId: 'gd-1', guideChannelId: 'early-one' },
      { channelId: 'ch-2', guideId: 'gd-2', guideChannelId: 'later-two' },
    ])
  })

  it('skips an importing guide and stops after the only requested key is resolved', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'first', name: 'BBC One' }])
    const { props, render, scan, button } = diagnostics()
    await render({
      channels: [{ ...mockChannels[0]!, tvgId: null }],
      guides: [{ ...mockGuides[0]!, id: 'updating', status: 'importing' }, ...props.guides],
      getMatch: () => ({ state: 'no-id' }),
    })
    await scan()
    expect(guideChannels).toHaveBeenCalledExactlyOnceWith('gd-1', firstPublication)
    expect(button('Apply All (1)')).toBeDefined()
  })

  it('retires a closed scan without starting its next read or replacing the reopened preview', async () => {
    const old = heldIndex()
    const current = heldIndex()
    vi.mocked(guideChannels).mockReturnValueOnce(old.promise)
      .mockRejectedValueOnce(new Error('Index unavailable'))
      .mockReturnValueOnce(current.promise)
    const { render, scan, button, apply } = diagnostics(1, 1)
    await render()
    await scan()
    await render({ open: false })
    await render()
    await scan()
    await act(async () => { old.resolve([{ id: 'retired', name: 'BBC One' }]) })
    expect(vi.mocked(guideChannels).mock.calls).toEqual([['gd-1', firstPublication], ['gd-1', firstPublication], ['gd-2', secondPublication]])
    expect(container.textContent).not.toContain('retired')
    expect(button('Scanning guides')?.disabled).toBe(true)
    await act(async () => { current.resolve([{ id: 'current', name: 'BBC Two' }]) })
    expect(container.textContent).toContain('Scan incomplete')
    act(() => button('Apply All (1)')!.click())
    expect(apply).toHaveBeenCalledExactlyOnceWith([{ channelId: 'ch-2', guideId: 'gd-2', guideChannelId: 'current' }])
  })

  it('drops held results after a same-ID refresh and removes reviewed pairs when editing is disabled', async () => {
    const old = heldIndex()
    vi.mocked(guideChannels).mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce([{ id: 'fresh', name: 'BBC One' }]).mockResolvedValueOnce([])
    const { props, render, scan, button, apply } = diagnostics()
    await render()
    await scan()
    const guides = [{ ...props.guides[0]!, op: 2 }, props.guides[1]!]
    await render({ guides })
    await act(async () => { old.resolve([{ id: 'expired', name: 'BBC One' }]) })
    expect(guideChannels).toHaveBeenCalledTimes(1)
    expect(button('Apply All')).toBeUndefined()
    await scan()
    expect(button('Apply All (1)')).toBeDefined()
    await render({ guides, onApplyBulkMappings: undefined })
    expect(button('Apply All')).toBeUndefined()
    await render({ guides })
    expect(button('Apply All')).toBeUndefined()
    expect(apply).not.toHaveBeenCalled()
  })

  it('excludes newly matched and unavailable channels before applying a preview', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([
      { id: 'one', name: 'BBC One' }, { id: 'two', name: 'BBC Two' }, { id: 'three', name: 'ITV 1' },
    ]).mockResolvedValueOnce([])
    const { render, scan, button, apply } = diagnostics(3)
    await render({ getMatch: (ch) => ch.id === 'ch-3' ? { state: 'no-data' } : { state: 'unmatched' } })
    await scan()
    expect(button('Apply All (2)')).toBeDefined()
    await render({ getMatch: (ch) => ch.id === 'ch-1'
      ? { state: 'matched', guide: 'gd-2', channel: 'actual', manual: false }
      : { state: 'unmatched' } })
    act(() => button('Apply All (1)')!.click())
    expect(apply).toHaveBeenCalledExactlyOnceWith([{ channelId: 'ch-2', guideId: 'gd-1', guideChannelId: 'two' }])
  })

  it('refuses unbound and partial indexes and distinguishes a failed scan from verified empty', async () => {
    const { props, render, scan, button, apply } = diagnostics(2)
    const guide = props.guides[0]!
    const unbound = { ...guide, summary: { ...guide.summary!, publication: undefined } }
    await render({ guides: [unbound] })
    await scan()
    expect(guideChannels).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Scan incomplete')
    vi.mocked(guideChannels).mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce([{ id: 'partial', name: 'BBC One' }]).mockResolvedValueOnce([])
    await render({ guides: [guide] })
    for (let attempt = 0; attempt < 2; attempt++) {
      await scan()
      expect(button('Apply All')).toBeUndefined()
      expect(button('Scanning guides')).toBeUndefined()
      expect(container.textContent).toContain('Scan incomplete')
      expect(container.textContent).not.toContain('No additional')
    }
    await render({ guides: [props.guides[1]!] })
    await scan()
    expect(container.textContent).toContain('No additional')
    expect(container.textContent).not.toContain('Scan incomplete')
    expect(apply).not.toHaveBeenCalled()
  })

  it('retires a reviewed preview before a close callback can re-enter Apply All', async () => {
    const { props, render, scan, button, apply } = diagnostics()
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'first', name: 'BBC One' }])
    const close = vi.fn(() => button('Apply All')!.click())
    await render({ guides: [props.guides[0]!], onClose: close })
    await scan()
    expect(button('Apply All (1)')).toBeDefined()
    act(() => container.querySelector<HTMLButtonElement>('.epg-status-close-btn')!.click())
    expect(close).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
  })

  it('renders nothing when closed', () => {
    act(() => {
      root!.render(
        <EpgStatusModal
          open={false}
          onClose={vi.fn()}
          channels={mockChannels}
          guides={mockGuides}
          mappings={mockMappings}
          getMatch={() => ({ state: 'matched', guide: 'gd-1', channel: 'bbcone.uk', manual: false })}
        />,
      )
    })

    expect(document.querySelector('.epg-status-backdrop')).toBeNull()
  })

  it('calculates coverage percentage and metric totals accurately', () => {
    const getMatch = (ch: Channel): GuideMatch => {
      if (ch.id === 'ch-1') return { state: 'matched', guide: 'gd-1', channel: 'bbcone.uk', manual: false }
      if (ch.id === 'ch-2') return { state: 'no-id' }
      return { state: 'matched', guide: 'gd-1', channel: 'itv1.uk', manual: true }
    }

    act(() => {
      root!.render(
        <EpgStatusModal
          open={true}
          onClose={vi.fn()}
          channels={mockChannels}
          guides={mockGuides}
          mappings={mockMappings}
          getMatch={getMatch}
        />,
      )
    })

    const backdrop = document.querySelector('.epg-status-backdrop')
    expect(backdrop).not.toBeNull()
    // 2 out of 3 = 67%
    expect(backdrop?.textContent).toContain('67%')
    expect(backdrop?.textContent).toContain('2 of 3 channels')
    expect(backdrop?.textContent).toContain('UK Freeview EPG')
    expect(backdrop?.textContent).toContain('120 channels')
  })

  it('filters channel list when switching tabs', () => {
    const getMatch = (ch: Channel): GuideMatch => {
      if (ch.id === 'ch-1') return { state: 'matched', guide: 'gd-1', channel: 'bbcone.uk', manual: false }
      if (ch.id === 'ch-2') return { state: 'no-id' }
      return { state: 'matched', guide: 'gd-1', channel: 'itv1.uk', manual: true }
    }

    act(() => {
      root!.render(
        <EpgStatusModal
          open={true}
          onClose={vi.fn()}
          channels={mockChannels}
          guides={mockGuides}
          mappings={mockMappings}
          getMatch={getMatch}
        />,
      )
    })

    expect(document.querySelectorAll('.epg-channel-row').length).toBe(3)

    // Switch to Unmatched tab
    const unmatchedTab = Array.from(document.querySelectorAll('.epg-tab-btn')).find(
      (btn) => btn.textContent?.includes('Unmatched'),
    ) as HTMLButtonElement | undefined
    expect(unmatchedTab).toBeDefined()

    act(() => {
      unmatchedTab!.click()
    })

    // Only ch-2 should be visible
    expect(document.querySelectorAll('.epg-channel-row').length).toBe(1)
    expect(document.querySelector('[data-testid="epg-row-ch-2"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="epg-row-ch-1"]')).toBeNull()
  })

  it('triggers manual mapping callback when Map button is clicked', () => {
    const onOpenManualMap = vi.fn()
    const getMatch = (ch: Channel): GuideMatch => {
      if (ch.id === 'ch-2') return { state: 'no-id' }
      return { state: 'matched', guide: 'gd-1', channel: 'bbcone.uk', manual: false }
    }

    act(() => {
      root!.render(
        <EpgStatusModal
          open={true}
          onClose={vi.fn()}
          channels={mockChannels}
          guides={mockGuides}
          mappings={mockMappings}
          getMatch={getMatch}
          onOpenManualMap={onOpenManualMap}
        />,
      )
    })

    const mapBtn = document.querySelector('[data-testid="epg-row-ch-2"] .epg-row-action-btn') as HTMLButtonElement | null
    expect(mapBtn).not.toBeNull()

    act(() => {
      mapBtn!.click()
    })

    expect(onOpenManualMap).toHaveBeenCalledWith(mockChannels[1])
  })
})
