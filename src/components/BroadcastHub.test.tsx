// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channels as demoChannels, scheduleFor } from '../data/channels'
import { BroadcastHub } from './BroadcastHub'
import * as custom from '../state/customArtwork'
import type { Channel, Programme } from '../data/types'
import type { BroadcastHubLevel } from '../lib/playerOverlayController'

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

  it('uses the selected compact timeout without taking away active keyboard focus', () => {
    vi.useFakeTimers()
    try {
      const active = demoChannels[0]!
      const expired = vi.fn()
      const render = (compactDismissMs: 3500 | 8000 | 0, pinned = false) => act(() => root.render(
        <BroadcastHub level="compact" activeChannel={active} channels={[active]}
          recentChannelIds={[]} favouriteIds={[]} now={Date.now()} timeFormat="24h"
          compactDismissMs={compactDismissMs} pinned={pinned} onCompactTimeout={expired}
          programmeAt={() => undefined} nextProgramme={() => undefined} scheduleFor={() => []}
          onTuneChannel={vi.fn()} onOpenFullGuide={vi.fn()} onOpenSources={vi.fn()}
          onSetLevel={vi.fn()} onClose={vi.fn()} />
      ))
      const elapsed = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
      render(0)
      elapsed(12000)
      expect(expired).not.toHaveBeenCalled()
      render(8000, true)
      elapsed(8000)
      expect(expired).not.toHaveBeenCalled()
      render(8000)
      const expand = host.querySelector<HTMLButtonElement>('[data-testid="bh-expand-btn"]')!
      act(() => expand.focus())
      elapsed(8000)
      expect(expired).not.toHaveBeenCalled()
      act(() => expand.blur())
      elapsed(7999)
      expect(expired).not.toHaveBeenCalled()
      elapsed(1)
      expect(expired).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })


  it('provides custom-only exact programme art in the hub when enabled, independently of extras', () => {
    const active = demoChannels[0]!, now = Date.now()
    const programme: Programme = {id:'owned-hub-art',channelId:active.id,title:'Authored programme',category:'Fixture',episode:null,desc:'Owned details',start:now-1000,stop:now+60000}
    const dataUrl='data:image/png;base64,AUTHORED'
    const customArt=vi.spyOn(custom,'getCustomArtwork').mockImplementation((id,type)=>id===programme.id&&type==='epg-programme-artwork'?{
      id:'owned-art',contentId:id,title:programme.title,artworkType:type,aspectRatio:'16:9',dataUrl,fileName:'owned.png',fileSize:10,width:32,height:18,mimeType:'image/png',assignedAt:1,updatedAt:1,
    }:undefined)
    const render=(level:'now-next'|'synopsis',showProgrammeArt:boolean,showExtras:boolean,owner=programme)=>act(()=>root.render(
      <BroadcastHub level={level} activeChannel={active} channels={[active]} recentChannelIds={[]} favouriteIds={[]} now={now} timeFormat="24h" showProgrammeArt={showProgrammeArt} showExtras={showExtras}
        programmeAt={()=>owner} nextProgramme={()=>undefined} scheduleFor={()=>[owner]} onTuneChannel={()=>{}} onOpenFullGuide={()=>{}} onOpenSources={()=>{}} onSetLevel={()=>{}} onClose={()=>{}}/>
    ))
    try {
      render('now-next',true,true)
      expect(host.querySelector('.bh-slot-thumb .programme-art img')?.getAttribute('src')).toBe(dataUrl)
      render('now-next',true,false)
      expect(host.querySelector('.bh-slot-thumb')).toBeNull()
      render('synopsis',true,false)
      expect(host.querySelector('.bh-synopsis-art .programme-art img')?.getAttribute('src')).toBe(dataUrl)
      expect(host.querySelector('.bh-synopsis-layout.has-art')).not.toBeNull()
      render('synopsis',false,true)
      expect(host.querySelector('.bh-synopsis-art')).toBeNull()
      expect(host.querySelector('.bh-synopsis-layout.has-art')).toBeNull()
      render('now-next',false,true)
      expect(host.querySelector('.bh-slot-thumb')).toBeNull()
      render('now-next',true,true,{...programme,channelId:'different-owner'})
      expect(host.querySelector('.bh-slot-thumb')).toBeNull()
    } finally { customArt.mockRestore() }
  })

  it('only displays owned, neutral source ratings in Now & Next and synopsis',()=>{
    const active=demoChannels[0]!, now=Date.now()
    const programme:Programme={id:'rating-owner',channelId:active.id,title:'Same title',category:'Fixture',episode:null,desc:'Owner detail',start:now-1000,stop:now+60_000,rating:'15',ratingSystem:'BBFC'}
    const render=(ratingSystem:string|null, showMediaRatings=true)=>{
      function Fixture(){
        const [level,setLevel]=useState<Exclude<BroadcastHubLevel,'hidden'>>('now-next')
        const current={...programme,ratingSystem}
        return <BroadcastHub level={level} activeChannel={active} channels={[active]} recentChannelIds={[]} favouriteIds={[]} now={now} timeFormat="24h" showMediaRatings={showMediaRatings} programmeAt={()=>current} nextProgramme={()=>undefined} scheduleFor={()=>[current]} onTuneChannel={()=>{}} onOpenFullGuide={()=>{}} onOpenSources={()=>{}} onSetLevel={setLevel} onClose={()=>{}}/>
      }
      act(()=>root.render(<Fixture/>))
    }
    render('BBFC')
    expect(host.querySelector('.age-rating-badge')).toBeNull()
    act(()=>host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')!.click())
    expect(host.querySelector('.age-rating-badge')).toBeNull()
    render(null)
    expect(host.querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')
    act(()=>host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')!.click())
    expect(host.querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')

    render(null, false)
    expect(host.querySelector('.age-rating-badge')).toBeNull()
    expect(host.textContent).toContain('Same title')
    act(()=>host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')!.click())
    expect(host.querySelector('.age-rating-badge')).toBeNull()
    expect(host.textContent).toContain('Owner detail')
    render(null, true)
    expect(host.querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')
    act(()=>host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')!.click())
    expect(host.querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')
  })

  it('hides at-a-glance extras without hiding the selected route or explicit programme detail', () => {
    const active = demoChannels[0]!
    const other = demoChannels[1]!
    const now = Date.now()
    const programme = { id: 'short-guide', title: 'Example schedule', desc: 'Synopsis still available', start: now - 1000, stop: now + 100000 } as Programme
    const tune = vi.fn()
    function Fixture() {
      const [level, setLevel] = useState<Exclude<BroadcastHubLevel, 'hidden'>>('now-next')
      return <BroadcastHub level={level} activeChannel={active} channels={[active, other]}
        recentChannelIds={[]} favouriteIds={[]} now={now} timeFormat="24h" streamStatus="playing" livePositionKnown
        showExtras={false} panelSize="wide" panelPosition="end"
        programmeAt={() => programme} nextProgramme={() => undefined} scheduleFor={() => [programme]}
        onTuneChannel={tune} onOpenFullGuide={vi.fn()} onOpenSources={vi.fn()}
        onSetLevel={setLevel} onClose={vi.fn()} />
    }
    act(() => root.render(<Fixture />))
    const hub = host.querySelector('[data-testid="broadcast-hub"]')!
    expect(hub.getAttribute('data-hub-size')).toBe('wide')
    expect(hub.getAttribute('data-hub-position')).toBe('end')
    expect(host.textContent).toContain('Example schedule')
    expect(host.textContent).not.toContain('Synopsis still available')
    expect(host.querySelector('[data-testid="bh-live-badge"]')).not.toBeNull()
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Preview next channel"]')!.click())
    expect(host.textContent).toContain('Currently watching: Northlight One')
    expect(host.querySelector('[data-testid="bh-preview-badge"]')).not.toBeNull()
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')!.click())
    expect(host.textContent).toContain('Synopsis still available')
    expect(tune).not.toHaveBeenCalled()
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

    // Selecting a channel without a confirmed player is not watching or Live.
    expect(host.querySelector('[data-testid="bh-status-unconfirmed"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    expect(host.querySelector('[data-testid="bh-tune-btn"]')).toBeNull()

    // Step preview to next channel -> does NOT tune yet!
    const nextBtn = host.querySelector('[aria-label="Preview next channel"]') as HTMLButtonElement
    await act(async () => {
      nextBtn.click()
    })
    expect(onTuneChannel).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="bh-preview-badge"]')).not.toBeNull()
    expect(host.textContent).toContain('Selected channel: Northlight One')
    expect(host.textContent).not.toContain('Currently watching: Northlight One')

    // Explicit click on Tune confirms tuning to second channel
    const tuneBtn = host.querySelector('[data-testid="bh-tune-btn"]') as HTMLButtonElement
    expect(tuneBtn).not.toBeNull()
    await act(async () => {
      tuneBtn.click()
    })
    expect(onTuneChannel).toHaveBeenCalledWith(second)
  })

  it('keeps stream controls with the tuned owner and the preview Guide action with its channel', async () => {
    const active = demoChannels[0]!
    const other = demoChannels[1]!
    const openSources = vi.fn()
    const openDiagnostics = vi.fn()
    const openGuide = vi.fn()
    const configureGuide = vi.fn()
    const tune = vi.fn()
    const now = Date.now()
    function Fixture() {
      const [channel, setChannel] = useState(active)
      const [level, setLevel] = useState<Exclude<BroadcastHubLevel, 'hidden'>>('context')
      return <BroadcastHub level={level} activeChannel={channel} channels={[active, other]}
        recentChannelIds={[]} favouriteIds={[]} now={now} timeFormat="24h" streamStatus="playing" livePositionKnown
        programmeAt={() => undefined} nextProgramme={() => undefined} scheduleFor={() => []}
        onTuneChannel={(target) => { tune(target.id); setChannel(target) }}
        onOpenFullGuide={openGuide} onOpenSources={() => openSources(channel.id)}
        onOpenDiagnostics={() => openDiagnostics(channel.id)} onConfigureGuide={configureGuide}
        onSetLevel={setLevel} onClose={vi.fn()} />
    }
    const buttons = (name: RegExp) => [...host.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => name.test(button.textContent?.trim() ?? ''))
    await act(async () => root.render(<Fixture />))
    expect(buttons(/^(Switch Stream Source|Sources(?: \(\d+\))?)$/)).toHaveLength(1)
    expect(buttons(/^Stream Diagnostics$/)).toHaveLength(1)
    expect(buttons(/^(Open )?Full Guide$/)).toHaveLength(1)
    await act(async () => buttons(/^Switch Stream Source$/)[0]!.click())
    expect(openSources).toHaveBeenLastCalledWith(active.id)

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Preview next channel"]')!.click())
    expect(host.querySelector('[data-testid="bh-preview-badge"]')).not.toBeNull()
    expect(host.querySelector('.bh-context-preview-note')?.textContent).toContain('view its stream diagnostics')
    expect(buttons(/^(Switch Stream Source|Sources(?: \(\d+\))?|Stream Diagnostics)$/)).toHaveLength(0)
    expect(buttons(/^Guide & EPG Settings$/)).toHaveLength(1)
    await act(async () => buttons(/^Full Guide$/)[0]!.click())
    expect(openGuide).toHaveBeenCalledWith(other, undefined, '')
    expect(tune).not.toHaveBeenCalled()
    expect(openSources).toHaveBeenCalledTimes(1)
    expect(openDiagnostics).not.toHaveBeenCalled()

    await act(async () => buttons(/^Now & Next$/)[0]!.click())
    expect(buttons(/^Sources(?: \(\d+\))?$/)).toHaveLength(0)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="bh-tune-btn"]')!.click())
    expect(tune).toHaveBeenCalledExactlyOnceWith(other.id)
    expect(buttons(/^Sources(?: \(\d+\))?$/)).toHaveLength(1)
    await act(async () => buttons(/^Channel$/)[0]!.click())
    expect(host.querySelector('.bh-context-preview-note')).toBeNull()
    expect(buttons(/^(Switch Stream Source|Sources(?: \(\d+\))?)$/)).toHaveLength(1)
    await act(async () => buttons(/^Switch Stream Source$/)[0]!.click())
    await act(async () => buttons(/^Stream Diagnostics$/)[0]!.click())
    expect(openSources).toHaveBeenLastCalledWith(other.id)
    expect(openDiagnostics).toHaveBeenCalledExactlyOnceWith(other.id)
  })

  it('opens the exact programme across midnight even without reminder support and focuses its title', async () => {
    const active = demoChannels[0]!
    const now = Date.parse('2026-12-11T23:46:00Z')
    const current: Programme = { id: 'before-midnight', channelId: active.id,
      title: 'Last Light at the Coast', start: now - 600_000, stop: now + 780_000,
      desc: 'Current programme information', category: 'Entertainment', episode: null }
    const upcoming: Programme = { ...current, id: 'after-midnight',
      title: 'After Midnight Special', start: now + 840_000, stop: now + 3_540_000,
      desc: 'Exact next day programme information' }
    const openGuide = vi.fn()
    const tune = vi.fn()

    function Fixture() {
      const [level, setLevel] = useState<Exclude<BroadcastHubLevel, 'hidden'>>('now-next')
      return <BroadcastHub level={level} activeChannel={active} channels={[active]}
        recentChannelIds={[]} favouriteIds={[]} now={now} timeFormat="24h"
        programmeAt={() => current} nextProgramme={() => upcoming} scheduleFor={(_, day) => day === new Date(upcoming.start).setHours(0,0,0,0) ? [current, upcoming] : [current]}
        onTuneChannel={tune} onOpenFullGuide={openGuide} onOpenSources={vi.fn()}
        onSetLevel={setLevel} onClose={vi.fn()} />
    }
    await act(async () => root.render(<Fixture />))

    const next = host.querySelector('.bh-slot-next')
    const details = next?.querySelector('.bh-next-details') as HTMLButtonElement
    expect(next?.textContent).toContain(upcoming.title)
    expect(next?.textContent).not.toContain('Set Reminder')
    expect(details).not.toBeNull()
    await act(async () => details.click())

    const info = host.querySelector('[data-testid="bh-level-synopsis"]')
    const title = info?.querySelector('h3')
    expect(title?.textContent).toBe(upcoming.title)
    expect(info?.textContent).toContain(upcoming.desc)
    expect(info?.textContent).not.toContain(current.title)
    expect(document.activeElement).toBe(title)
    expect(info?.querySelector('.bh-synopsis-art')).toBeNull()

    const fullGuide = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Full Guide')
    expect(fullGuide).toBeDefined()
    await act(async () => fullGuide?.click())
    expect(openGuide).toHaveBeenCalledWith(active, upcoming, '')
    expect(tune).not.toHaveBeenCalled()
  })

  it('offers Stop only on a preview channel that is recording and hides unavailable actions', async () => {
    const onToggleRecord = vi.fn()
    const active = demoChannels[0]!
    const other = demoChannels[1]!
    const now = Date.now()
    await act(async () => {
      root.render(
        <BroadcastHub
          level="now-next"
          activeChannel={active}
          channels={[active, other]}
          recentChannelIds={[]}
          favouriteIds={[]}
          now={now}
          timeFormat="24h"
          programmeAt={() => undefined}
          nextProgramme={() => undefined}
          scheduleFor={() => []}
          recordingActionFor={(channel) => channel.id === other.id ? 'stop' : 'unavailable'}
          onToggleRecord={onToggleRecord}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })
    const recButton = () => [...host.querySelectorAll<HTMLButtonElement>('.bh-footer button')]
      .find((button) => /record|stop rec/i.test(button.textContent ?? ''))
    expect(recButton()).toBeUndefined()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Preview next channel"]')!.click())
    expect(recButton()?.textContent?.trim()).toBe('Stop REC')
    await act(async () => recButton()!.click())
    expect(onToggleRecord).toHaveBeenCalledWith(other, undefined)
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

  it('merges the two local days in a midnight Mini Guide window without a duplicate', async () => {
    const channel = demoChannels[0]!
    const at = (day: number, hour: number, min: number) => new Date(2026, 0, day, hour, min).getTime()
    const opening = { id: 'carry', channelId: channel.id, title: 'Over Midnight', start: at(1, 23, 40), stop: at(2, 0, 10), desc: '', category: '', episode: '' }
    const later = { ...opening, id: 'later', title: 'On the Following Day', start: at(2, 0, 20), stop: at(2, 0, 50) }
    const outside = { ...later, id: 'outside', title: 'Beyond Grid Window', start: at(2, 1, 30), stop: at(2, 2, 30) }
    const schedule = vi.fn((_ch: Channel, day: number) => day === at(1, 0, 0) ? [opening] : [opening, later, outside])
    const tune = vi.fn()
    await act(async () => root.render(<BroadcastHub
      level="mini-grid" activeChannel={channel} channels={[channel]} recentChannelIds={[]} favouriteIds={[]}
      now={at(1, 23, 45)} timeFormat="24h"
      programmeAt={() => opening} nextProgramme={() => later} scheduleFor={schedule}
      onTuneChannel={tune} onOpenFullGuide={vi.fn()} onOpenSources={vi.fn()} onSetLevel={vi.fn()} onClose={vi.fn()}
    />))
    const slots = Array.from(host.querySelectorAll<HTMLButtonElement>('.bh-grid-slot:not(.is-empty)'))
    expect(slots.map(slot => slot.textContent)).toEqual(['Over Midnight', 'On the Following Day'])
    expect(slots[0]?.style.width).toBe('25%')
    expect(slots[1]?.style.width).toBe('25%')
    expect(Number.parseFloat(slots[1]?.style.left ?? '')).toBeCloseTo(100 * 50 / 120)
    expect(tune).not.toHaveBeenCalled()
  })

  it('keeps Mini Guide programme widths proportional to their durations', async () => {
    const now = Date.UTC(2026, 0, 1, 12, 20)
    const channel = demoChannels[0]!
    const programmes = [
      { id: 'short', channelId: channel.id, title: 'Five Minute Show', start: Date.UTC(2026, 0, 1, 12, 5), stop: Date.UTC(2026, 0, 1, 12, 10), desc: '', category: '', episode: '' },
      { id: 'long', channelId: channel.id, title: 'Thirty Minute Show', start: Date.UTC(2026, 0, 1, 12, 20), stop: Date.UTC(2026, 0, 1, 12, 50), desc: '', category: '', episode: '' },
    ]

    await act(async () => {
      root.render(
        <BroadcastHub
          level="mini-grid"
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          now={now}
          timeFormat="24h"
          programmeAt={() => programmes[0]}
          nextProgramme={() => programmes[1]}
          scheduleFor={() => programmes}
          onTuneChannel={vi.fn()}
          onOpenFullGuide={vi.fn()}
          onOpenSources={vi.fn()}
          onSetLevel={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })

    const slots = [...host.querySelectorAll<HTMLButtonElement>('.bh-grid-slot:not(.is-empty)')]
    const shortWidth = slots.find((slot) => slot.textContent?.includes('Five Minute Show'))!.style.width
    const longWidth = slots.find((slot) => slot.textContent?.includes('Thirty Minute Show'))!.style.width
    expect(shortWidth).not.toBe(longWidth)
    const shortPercent = Number.parseFloat(shortWidth.match(/[\d.]+(?=%)/)?.[0] ?? 'NaN')
    const longPercent = Number.parseFloat(longWidth.match(/[\d.]+(?=%)/)?.[0] ?? 'NaN')
    expect(longPercent / shortPercent).toBeCloseTo(6, 5)
  })

  it('keeps groups beyond the initial six available as accessible Browse filters', async () => {
    const now = Date.now()
    const source = demoChannels[0]!
    const channels = Array.from({ length: 8 }, (_, index) => ({
      ...source,
      id: `group-channel-${index + 1}`,
      name: `Group channel ${index + 1}`,
      number: index + 1,
      group: `Category ${index + 1}`,
    }))

    await act(async () => {
      root.render(
        <BroadcastHub
          level="browse"
          activeChannel={channels[0]!}
          channels={channels}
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

    const lastGroup = host.querySelector<HTMLButtonElement>('.bh-filter-pills button:last-child')!
    expect(lastGroup.textContent).toBe('Category 8')
    expect(lastGroup.getAttribute('aria-pressed')).toBe('false')

    await act(async () => lastGroup.click())

    expect(lastGroup.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelectorAll('.bh-ch-card')).toHaveLength(1)
    expect(host.querySelector('.bh-ch-card')?.textContent).toContain('Group channel 8')
  })

  it('keeps provider group names separate from built-in Browse shortcuts without tuning', async () => {
    const source = demoChannels[0]!
    const make = (name: string, group: string, number: number) => ({
      ...source, id: `browse-isolation-${number}`, name, cleanName: name, number, group,
      streamUrl: 'https://fixture.invalid/owned/channel.m3u8',
      tvArchive: 0, catchupSource: undefined, catchupType: undefined,
    })
    const all = make('Group all station', 'all', 1)
    const recent = make('Group recent station', 'recent', 2)
    const favourites = make('Group favourites station', 'favourites', 3)
    const catchup = make('Group catchup station', 'catchup', 4)
    const labelledCatchup = make('Spelled archive label station', 'Catch-Up', 5)
    const saved = make('Saved station', 'Other', 6)
    const history = make('History station', 'Other', 7)
    const replay = { ...make('Replay station', 'Other', 8), tvArchive: 1, catchupType: 'default' }
    const channels = [all, recent, favourites, catchup, labelledCatchup, saved, history, replay]
    const onTuneChannel = vi.fn()
    await act(async () => {
      root.render(
        <BroadcastHub level="browse" activeChannel={all} channels={channels}
          recentChannelIds={[history.id]} favouriteIds={[`channel:${saved.id}`]}
          streamStatus="playing" livePositionKnown now={Date.UTC(2026, 11, 10, 12)} timeFormat="24h"
          programmeAt={() => undefined} nextProgramme={() => undefined} scheduleFor={() => []}
          onTuneChannel={onTuneChannel} onOpenFullGuide={vi.fn()} onOpenSources={vi.fn()}
          onSetLevel={vi.fn()} onClose={vi.fn()}
        />,
      )
    })
    const filter = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.bh-filter-pills button')]
      .find((button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label)!
    const listed = () => [...host.querySelectorAll('.bh-ch-card-select strong')].map((el) => el.textContent)
    const useFilter = async (label: string, names: string[]) => {
      const button = filter(label)
      expect(button).toBeTruthy()
      await act(async () => button.click())
      expect(listed()).toEqual(names)
      expect([...host.querySelectorAll('.bh-filter-pills [aria-pressed="true"]')]).toEqual([button])
    }
    expect(listed()).toEqual(channels.map((channel) => channel.name))
    expect(host.querySelectorAll('.bh-filter-pills [aria-pressed="true"]')).toHaveLength(1)
    for (const channel of [all, recent, favourites, catchup, labelledCatchup]) {
      await useFilter(`Group: ${channel.group}`, [channel.name])
    }
    await useFilter('Recent', [history.name])
    await useFilter('Favourites', [saved.name])
    await useFilter('Catch-Up', [replay.name])
    await useFilter('Group: Other', [saved.name, history.name, replay.name])
    await useFilter('All (8)', channels.map((channel) => channel.name))
    expect(host.querySelector('.bh-ch-card.is-watching .bh-ch-card-top strong')?.textContent).toBe('Group all station')
    expect(host.querySelector('.bh-ch-card.is-watching .bh-pill')?.textContent).toBe('Watching')
    expect(onTuneChannel).not.toHaveBeenCalled()
  })

  it('filters large channel catalogues by favourite and recent membership', async () => {
    const source = demoChannels[0]!
    const channels = Array.from({ length: 20 }, (_, index) => ({
      ...source,
      id: `membership-channel-${index + 1}`,
      name: `Membership channel ${index + 1}`,
      number: index + 1,
    }))

    await act(async () => {
      root.render(
        <BroadcastHub
          level="browse"
          activeChannel={channels[0]!}
          channels={channels}
          recentChannelIds={[channels[18]!.id]}
          favouriteIds={[`channel:${channels[12]!.id}`]}
          now={Date.now()}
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

    const filter = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.bh-filter-pills button')]
      .find((button) => button.textContent?.trim() === label)!
    await act(async () => filter('Favourites').click())
    expect(host.querySelectorAll('.bh-ch-card')).toHaveLength(1)
    expect(host.querySelector('.bh-ch-card')?.textContent).toContain('Membership channel 13')

    await act(async () => filter('Recent').click())
    expect(host.querySelectorAll('.bh-ch-card')).toHaveLength(1)
    expect(host.querySelector('.bh-ch-card')?.textContent).toContain('Membership channel 19')
  })

  it('reveals the next bounded page of channels in Browse', async () => {
    const source = demoChannels[0]!
    const channels = Array.from({ length: 20 }, (_, index) => ({
      ...source,
      id: `browse-channel-${index + 1}`,
      name: `Browse channel ${index + 1}`,
      number: index + 1,
      group: 'Large Group',
    }))

    await act(async () => {
      root.render(
        <BroadcastHub
          level="browse"
          activeChannel={channels[0]!}
          channels={channels}
          recentChannelIds={[]}
          favouriteIds={[]}
          now={Date.now()}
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

    expect(host.querySelectorAll('.bh-ch-card')).toHaveLength(16)
    const more = host.querySelector<HTMLButtonElement>('[data-testid="bh-browse-more"]')!
    expect(more.textContent).toContain('4 more')

    await act(async () => more.click())

    expect(host.querySelectorAll('.bh-ch-card')).toHaveLength(20)
    expect(host.querySelector('[data-testid="bh-browse-more"]')).toBeNull()
  })
  it.each(['compact', 'browse'] as const)('reports only established viewing state in %s', async (level) => {
    const selected = demoChannels[0]!
    const alternative = demoChannels[1]!
    const render = (streamStatus: 'demo' | 'connecting' | 'playing', isDelayed = false) => act(async () => {
      root.render(<BroadcastHub level={level} activeChannel={selected} channels={[selected, alternative]}
        recentChannelIds={[]} favouriteIds={[]} now={Date.now()} timeFormat="24h"
        streamStatus={streamStatus} livePositionKnown isDelayed={isDelayed}
        programmeAt={() => undefined} nextProgramme={() => undefined} scheduleFor={() => []}
        onTuneChannel={vi.fn()} onOpenFullGuide={vi.fn()} onOpenSources={vi.fn()}
        onSetLevel={vi.fn()} onClose={vi.fn()} />)
    })
    await render('demo')
    expect(host.querySelector('[data-testid="bh-status-sample"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    expect(host.querySelector('.is-watching')).toBeNull()
    expect(host.textContent).not.toContain('Watching')
    await render('connecting', true)
    expect(host.querySelector('[data-testid="bh-status-connecting"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-status-delayed"]')).toBeNull()
    await render('playing', true)
    expect(host.querySelector('[data-testid="bh-status-delayed"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    await render('playing')
    expect(host.querySelector('[data-testid="bh-live-badge"]')).not.toBeNull()
  })

  it('distinguishes the scheduled on-air programme from confirmed playback', async () => {
    const now = Date.UTC(2026, 0, 1, 12)
    const channel = demoChannels[0]!
    const programme = { id: 'current', channelId: channel.id, title: 'Fixture Now', start: now - 10 * 60_000, stop: now + 20 * 60_000, desc: '', category: '', episode: '' }
    const render = async (streamStatus: 'playing' | 'connecting', positionKnown = true) => act(async () => {
      root.render(
        <BroadcastHub
          level="mini-grid"
          activeChannel={channel}
          channels={[channel]}
          recentChannelIds={[]}
          favouriteIds={[]}
          streamStatus={streamStatus}
          livePositionKnown={positionKnown}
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

    await render('playing', false)
    const unknownPosition = host.querySelector('.bh-grid-slot:not(.is-empty)') as HTMLButtonElement
    expect(unknownPosition.className).toContain('is-on-air')
    expect(unknownPosition.getAttribute('aria-label')).not.toContain('currently playing')
    expect(host.querySelector('.bh-grid-row.is-watching')).not.toBeNull()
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

  it('previews a channel from List without tuning or intercepting Enter on another action', async () => {
    const now = Date.now()
    const [active, second] = demoChannels
    const tune = vi.fn()
    const levels = vi.fn()
    await act(async () => root.render(<BroadcastHub level="mini-grid" activeChannel={active!}
      streamStatus="playing" channels={[active!, second!]} recentChannelIds={[]} favouriteIds={[]}
      now={now} timeFormat="24h" programmeAt={() => undefined} nextProgramme={() => undefined}
      scheduleFor={() => []} onTuneChannel={tune} onOpenFullGuide={vi.fn()}
      onOpenSources={vi.fn()} onSetLevel={levels} onClose={vi.fn()} />))
    const tab = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!
    await act(async () => tab('bh-guide-mode-list').click())
    const rows = host.querySelectorAll<HTMLButtonElement>('.bh-list-row-main')
    await act(async () => rows[1]!.click())
    expect(rows[1]!.getAttribute('aria-pressed')).toBe('true')
    expect(rows[0]!.closest('.bh-list-row')?.classList).toContain('is-watching')
    expect(tune).not.toHaveBeenCalled()

    const nowNext = tab('bh-mode-now-next')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => {
      nowNext.dispatchEvent(enter)
      if (!enter.defaultPrevented) nowNext.click()
    })
    expect(enter.defaultPrevented).toBe(false)
    expect(levels).toHaveBeenCalledWith('now-next')
    expect(tune).not.toHaveBeenCalled()

    const prev = host.querySelector<HTMLButtonElement>('[aria-label="Preview previous channel"]')!
    await act(async () => prev.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })))
    expect(rows[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(tune).not.toHaveBeenCalled()
    await act(async () => rows[1]!.click())
    await act(async () => tab('bh-tune-btn').click())
    expect(tune).toHaveBeenCalledExactlyOnceWith(second)
  })

  it('does not revive a removed Now and Next preview or its old airing when the channel returns', async () => {
    const now = Date.UTC(2026, 0, 1, 12, 20)
    const active = demoChannels[0]!
    const other = demoChannels[1]!
    const openGuide = vi.fn()
    const tune = vi.fn()
    const next = (channel: Channel): Programme => ({
      channelId: channel.id, id: channel.id + '@' + (now + 60000), start: now + 60000, stop: now + 120000,
      title: channel === other ? 'Preview edition' : 'Active edition', desc: '', category: '', episode: null,
    })
    function Hub({ channels }: { channels: Channel[] }) {
      const [level, setLevel] = useState<Exclude<BroadcastHubLevel, 'hidden'>>('now-next')
      return <BroadcastHub level={level} activeChannel={active} channels={channels} recentChannelIds={[]} favouriteIds={[]}
        now={now} timeFormat="24h" programmeAt={() => undefined} nextProgramme={next} scheduleFor={channel => [next(channel)]}
        onTuneChannel={tune} onOpenFullGuide={openGuide} onOpenSources={vi.fn()} onSetLevel={setLevel} onClose={vi.fn()} />
    }
    const render = (channels: Channel[]) => act(async () => root.render(<Hub channels={channels} />))
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    const title = () => host.querySelector('.bh-synopsis-title')?.textContent
    await render([active, other])
    await click('[aria-label="Preview next channel"]')
    await click('.bh-next-details')
    expect(title()).toBe('Preview edition')
    await render([other, active])
    expect(title()).toBe('Preview edition')
    await render([active])
    expect(title()).toBe('Selected programme unavailable')
    await render([active, other])
    expect(title()).toBe('Selected programme unavailable')
    const fullGuide = [...host.querySelectorAll<HTMLButtonElement>('.bh-footer button')].find(b => b.textContent?.trim() === 'Full Guide')!
    await act(async () => fullGuide.click())
    expect(openGuide).toHaveBeenLastCalledWith(active, undefined, '')
    expect(tune).not.toHaveBeenCalled()
    const back = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Return to Now & Next')!
    await act(async () => back.click())
    expect(host.querySelector('.bh-slot-next')?.textContent).toContain('Active edition')
    await click('[aria-label="Preview next channel"]')
    await click('.bh-next-details')
    expect(title()).toBe('Preview edition')
  })

  it('refreshes the exact selected airing and retires a removed selection without substituting a neighbour', async () => {
    const now = Date.UTC(2026, 0, 1, 12, 20)
    const channel = demoChannels[0]!
    const current: Programme = { id:'current-owner', channelId:channel.id, title:'Current neighbour', start:now-60_000, stop:now+60_000, desc:'Different details', category:'', episode:null }
    const next: Programme = { ...current, id:'selected-owner', title:'Original selected', start:now+60_000, stop:now+120_000, desc:'Original description', art:'/art/original-selected.jpg' }
    const openGuide = vi.fn()
    let update!: (rows:Programme[])=>void
    const Hub = () => {
      const [level, setLevel] = useState<Exclude<BroadcastHubLevel,'hidden'>>('now-next')
      const [rows,setRows] = useState<Programme[]>([current,next])
      update=setRows
      return <BroadcastHub level={level} activeChannel={channel} channels={[channel]} recentChannelIds={[]} favouriteIds={[]}
        now={now} timeFormat="24h" programmeAt={()=>current} nextProgramme={()=>rows[1]} scheduleFor={()=>rows}
        onTuneChannel={()=>{}} onOpenFullGuide={openGuide} onOpenSources={()=>{}} onSetLevel={setLevel} onClose={()=>{}}/>
    }
    await act(async()=>root.render(<Hub/>))
    await act(async()=>host.querySelector<HTMLButtonElement>('.bh-next-details')!.click())
    expect(host.querySelector('.bh-synopsis-title')?.textContent).toBe(next.title)
    expect(document.activeElement).toBe(host.querySelector('.bh-synopsis-title'))
    const corrected={...next,title:'Corrected same airing',desc:'Current guide details',art:'/art/corrected-selected.jpg',stop:next.stop+5000}
    await act(async()=>update([current,corrected]))
    expect(host.querySelector('.bh-synopsis-title')?.textContent).toBe(corrected.title)
    expect(host.querySelector('.bh-synopsis-copy')?.textContent).toBe(corrected.desc)
    expect(host.querySelector('.bh-synopsis-art img')?.getAttribute('src')).toBe(corrected.art)
    const fullGuide=()=>[...host.querySelectorAll<HTMLButtonElement>('.bh-footer button')].find(b=>b.textContent?.trim()==='Full Guide')!
    await act(async()=>fullGuide().click())
    expect(openGuide).toHaveBeenLastCalledWith(channel,corrected,'')
    await act(async()=>host.querySelector<HTMLElement>('.bh-synopsis-title')!.focus())
    const wrong={...corrected,start:corrected.start+1,title:'Reused ID different airing'}
    await act(async()=>update([current,wrong]))
    const unavailable=host.querySelector('.bh-synopsis-title')
    expect(unavailable?.textContent).toBe('Selected programme unavailable')
    expect(document.activeElement).toBe(unavailable)
    expect(host.querySelector('.bh-synopsis-art')).toBeNull()
    expect(host.querySelector('.bh-synopsis-layout')?.textContent).not.toContain(current.title)
    expect(host.querySelector('.bh-synopsis-layout')?.textContent).not.toContain(wrong.title)
    await act(async()=>fullGuide().click())
    expect(openGuide).toHaveBeenLastCalledWith(channel,undefined,'')
    const back=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Return to Now & Next')!
    await act(async()=>back.click())
    expect(host.querySelector('[data-testid="bh-level-now-next"]')).not.toBeNull()
    expect(host.querySelector('.bh-slot-now')?.textContent).toContain(current.title)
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
