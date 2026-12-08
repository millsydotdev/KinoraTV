// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channels as demoChannels, scheduleFor } from '../data/channels'
import { BroadcastHub } from './BroadcastHub'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('BroadcastHub (progressive 30-state channel and programme hub)', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('browses other channels without interrupting playback until explicit Tune is clicked', async () => {
    const onTuneChannel = vi.fn()
    const onSetLevel = vi.fn()
    const now = Date.now()
    const active = demoChannels[0]!
    const second = demoChannels[1]!

    await act(async () => {
      root.render(
        <BroadcastHub
          level="now-next"
          activeChannel={active}
          channels={demoChannels.slice(0, 6)}
          recentChannelIds={[active.id]}
          favouriteIds={[`channel:${active.id}`]}
          now={now}
          timeFormat="24h"
          programmeAt={(ch, at) => scheduleFor(ch, at).find((p) => p.start <= at && p.stop > at)}
          nextProgramme={(ch, at) => scheduleFor(ch, at).find((p) => p.start >= at)}
          scheduleFor={(ch, dayStart) => scheduleFor(ch, dayStart)}
          onTuneChannel={onTuneChannel}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={onSetLevel}
          onClose={vi.fn()}
        />,
      )
    })

    // Initially watching active channel
    expect(host.querySelector('[data-testid="bh-watching-badge"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-tune-btn"]')).toBeNull()

    // Step preview to next channel -> does NOT tune yet!
    const nextBtn = host.querySelector('[aria-label="Preview next channel"]') as HTMLButtonElement
    await act(async () => {
      nextBtn.click()
    })
    expect(onTuneChannel).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="bh-preview-badge"]')).not.toBeNull()
    expect(host.textContent).toContain('(undisturbed)')

    // Explicit click on Tune confirms tuning to second channel
    const tuneBtn = host.querySelector('[data-testid="bh-tune-btn"]') as HTMLButtonElement
    expect(tuneBtn).not.toBeNull()
    await act(async () => {
      tuneBtn.click()
    })
    expect(onTuneChannel).toHaveBeenCalledWith(second)
  })

  it('renders Browse search/filters and proportional Mini Grid views cleanly', async () => {
    const now = Date.now()
    const active = demoChannels[0]!

    await act(async () => {
      root.render(
        <BroadcastHub
          level="browse"
          activeChannel={active}
          channels={demoChannels.slice(0, 6)}
          recentChannelIds={[active.id]}
          favouriteIds={[`channel:${active.id}`]}
          now={now}
          timeFormat="24h"
          programmeAt={(ch, at) => scheduleFor(ch, at).find((p) => p.start <= at && p.stop > at)}
          nextProgramme={(ch, at) => scheduleFor(ch, at).find((p) => p.start >= at)}
          scheduleFor={(ch, dayStart) => scheduleFor(ch, dayStart)}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })
    expect(host.querySelector('.bh-search-box input')).not.toBeNull()
    expect(host.querySelectorAll('.bh-ch-card').length).toBe(6)

    await act(async () => {
      root.render(
        <BroadcastHub
          level="mini-grid"
          activeChannel={active}
          channels={demoChannels.slice(0, 6)}
          recentChannelIds={[active.id]}
          favouriteIds={[`channel:${active.id}`]}
          now={now}
          timeFormat="24h"
          programmeAt={(ch, at) => scheduleFor(ch, at).find((p) => p.start <= at && p.stop > at)}
          nextProgramme={(ch, at) => scheduleFor(ch, at).find((p) => p.start >= at)}
          scheduleFor={(ch, dayStart) => scheduleFor(ch, dayStart)}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })
    expect(host.querySelector('.bh-grid-now-line')).not.toBeNull()
    expect(host.querySelectorAll('.bh-grid-row').length).toBeGreaterThanOrEqual(2)
  })

  it('distinguishes the scheduled on-air programme from confirmed playback', async () => {
    const now = Date.UTC(2026, 0, 1, 12)
    const channel = demoChannels[0]!
    const programme = { id: 'current', channelId: channel.id, title: 'Fixture Now', start: now - 10 * 60_000, stop: now + 20 * 60_000, desc: '', category: '', episode: '' }
    const render = async (streamStatus: 'playing' | 'connecting') => act(async () => {
      root.render(
        <BroadcastHub
          level="mini-grid"
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          streamStatus={streamStatus}
          now={now}
          timeFormat="24h"
          programmeAt={() => programme}
          nextProgramme={() => undefined}
          scheduleFor={() => [programme]}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    await render('playing')
    const slot = host.querySelector('.bh-grid-slot:not(.is-empty)') as HTMLButtonElement
    expect(slot.className).toContain('is-on-air')
    expect(slot.className).toContain('is-playing')
    expect(slot.getAttribute('aria-label')).toContain('currently playing')

    await render('connecting')
    const scheduledSlot = host.querySelector('.bh-grid-slot:not(.is-empty)') as HTMLButtonElement
    expect(scheduledSlot.className).toContain('is-on-air')
    expect(scheduledSlot.className).not.toContain('is-playing')
    expect(scheduledSlot.getAttribute('aria-label')).not.toContain('currently playing')
  })

  it.each(['paused', 'buffering'] as const)('labels %s playback in the Mini Guide without claiming Live', async (streamStatus) => {
    const now = Date.UTC(2026, 0, 1, 12)
    const channel = demoChannels[0]!
    const programme = { id: 'current', channelId: channel.id, title: 'Fixture Now', start: now - 10 * 60_000, stop: now + 20 * 60_000, desc: '', category: '', episode: '' }
    await act(async () => {
      root.render(
        <BroadcastHub
          level="mini-grid"
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          streamStatus={streamStatus}
          now={now}
          timeFormat="24h"
          programmeAt={() => programme}
          nextProgramme={() => undefined}
          scheduleFor={() => [programme]}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const slot = host.querySelector('.bh-grid-slot:not(.is-empty)') as HTMLButtonElement
    expect(host.textContent).toContain(streamStatus === 'paused' ? 'Paused' : 'Buffering')
    expect(host.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    expect(slot.getAttribute('aria-label')).toContain(`playback ${streamStatus}`)
    expect(slot.className).not.toContain('is-playing')
    expect(slot.className).toContain(`is-${streamStatus}`)

    await act(async () => (host.querySelector('[data-testid="bh-guide-mode-list"]') as HTMLButtonElement).click())
    expect(host.querySelector('.bh-list-row-main')?.textContent?.toLowerCase()).toContain(streamStatus)
  })

  it('keeps the clicked Mini Guide programme when opening its synopsis', async () => {
    const now = Date.UTC(2026, 0, 1, 12, 20)
    const channel = demoChannels[0]!
    const programmes = [
      { id: 'past', channelId: channel.id, title: 'Earlier Show', start: now - 50 * 60_000, stop: now - 10 * 60_000, desc: 'Earlier details', category: '', episode: '' },
      { id: 'current', channelId: channel.id, title: 'Current Show', start: now - 10 * 60_000, stop: now + 30 * 60_000, desc: 'Current details', category: '', episode: '' },
      { id: 'upcoming', channelId: channel.id, title: 'Evening Show', start: now + 40 * 60_000, stop: now + 80 * 60_000, desc: 'Evening details', category: '', episode: '' },
    ]
    const onOpenFullGuide = vi.fn()
    const Hub = () => {
      const [level, setLevel] = useState<'mini-grid' | 'synopsis'>('mini-grid')
      return (
        <BroadcastHub
          level={level}
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          now={now}
          timeFormat="24h"
          programmeAt={() => programmes[1]}
          nextProgramme={() => programmes[2]}
          scheduleFor={() => programmes}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={onOpenFullGuide}
          onOpenSources={vi.fn()}
          onSetLevel={(nextLevel) => setLevel(nextLevel === 'synopsis' ? 'synopsis' : 'mini-grid')}
          onClose={vi.fn()}
        />
      )
    }

    await act(async () => root.render(<Hub />))
    await act(async () => {
      const past = [...host.querySelectorAll<HTMLButtonElement>('.bh-grid-slot:not(.is-empty)')]
        .find((slot) => slot.textContent?.includes('Earlier Show'))
      past?.click()
    })
    expect(host.querySelector('.bh-synopsis-title')?.textContent).toBe('Earlier Show')
    expect(host.querySelector('.bh-synopsis-layout')?.textContent).toContain('Past')

    await act(async () => (host.querySelector('[data-testid="bh-mode-mini-grid"]') as HTMLButtonElement).click())
    await act(async () => {
      const upcoming = [...host.querySelectorAll<HTMLButtonElement>('.bh-grid-slot:not(.is-empty)')]
        .find((slot) => slot.textContent?.includes('Evening Show'))
      upcoming?.click()
    })
    expect(host.querySelector('.bh-synopsis-title')?.textContent).toBe('Evening Show')
    expect(host.querySelector('.bh-synopsis-layout')?.textContent).toContain('Upcoming')
    const eveningChip = [...host.querySelectorAll<HTMLButtonElement>('.bh-up-chip')]
      .find((chip) => chip.textContent?.includes('Evening Show'))
    expect(eveningChip?.getAttribute('aria-pressed')).toBe('true')
    const fullGuide = [...host.querySelectorAll<HTMLButtonElement>('.bh-footer button')]
      .find((button) => button.textContent?.trim() === 'Full Guide')!
    await act(async () => fullGuide.click())
    expect(onOpenFullGuide).toHaveBeenCalledWith(channel, programmes[2], '')
  })

  it('does not invent a seven-day archive when catch-up duration is not reported', async () => {
    const now = Date.now()
    const channel = {
      ...demoChannels[0]!,
      sourceId: 'fixture-source',
      streamUrl: 'https://fixture.invalid/live.m3u8',
      catchupType: 'default',
      tvArchive: 1,
      tvArchiveDuration: 0,
    }
    await act(async () => {
      root.render(
        <BroadcastHub
          level="context"
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          now={now}
          timeFormat="24h"
          programmeAt={() => undefined}
          nextProgramme={() => undefined}
          scheduleFor={() => []}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })
    expect(host.textContent).toContain('Catch-up supported; window not reported')
    expect(host.textContent).not.toContain('7 days available')
  })
})
