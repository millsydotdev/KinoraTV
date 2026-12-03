// @vitest-environment happy-dom
import { act } from 'react'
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
})
