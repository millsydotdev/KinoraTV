// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { addDays, channels, startOfDay } from '../data/channels'
import type { GuideWindowReadiness } from '../state/guideScope'
import type { Programme } from '../data/types'
import { HomeHubChannelSchedule } from './HomeHubChannelSchedule'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Live & Library schedule placement lifecycle', () => {
  it('unmounts its programme subtree on Remove and remounts On Now with the same channel action on Add', async () => {
    const channel = { ...channels[0]!, id: 'owned:hub-fixture', name: 'Owned Hub station' }
    const now = new Date(2026, 11, 20, 12).getTime()
    const programme = (title: string, start: number): Programme => ({
      id: title, channelId: channel.id, title, start, stop: start + 30 * 60_000, desc: '', category: 'Test', episode: null,
    })
    const programmeAt = vi.fn(() => programme('Authored programme now', now - 1000))
    const nextProgramme = vi.fn(() => programme('Authored programme next', now + 30 * 60_000))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const draw = (enabled: boolean) => act(async () => root.render(
      <MemoryRouter>
        <button id="unchanged-preview">Watch channel</button>
        <HomeHubChannelSchedule
          enabled={enabled} channels={[channel]} now={now}
          programmeAt={programmeAt} nextProgramme={nextProgramme} guideWindowReadiness={() => 'ready'} timeFormat="24h"
        />
      </MemoryRouter>,
    ))
    const section = () => host.querySelector('section[aria-label="Channel schedules"]')
    const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find(button => button.textContent === label)
    try {
      await draw(true)
      expect(tab('On Now')?.getAttribute('aria-selected')).toBe('true')
      expect(section()?.textContent).toContain('Authored programme now')
      await act(async () => tab('Next')!.click())
      expect(tab('Next')?.getAttribute('aria-selected')).toBe('true')
      expect(section()?.textContent).toContain('Authored programme next')
      const preview = host.querySelector('#unchanged-preview')
      programmeAt.mockClear()
      nextProgramme.mockClear()
      await draw(false)
      expect(section()).toBeNull()
      expect(host.querySelector('[role="tab"]')).toBeNull()
      expect(host.querySelector('#unchanged-preview')).toBe(preview)
      expect(programmeAt).not.toHaveBeenCalled()
      expect(nextProgramme).not.toHaveBeenCalled()
      await draw(true)
      expect(tab('On Now')?.getAttribute('aria-selected')).toBe('true')
      expect(section()?.textContent).toContain('Authored programme now')
      expect(section()?.querySelector('a')?.getAttribute('href')).toBe('/live?focusChannel=owned%3Ahub-fixture&programme=Authored+programme+now&guideDay=0')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('renders the allowed row capacities without remounting the active tab or changing retained channel links', async () => {
    const ownedChannels = channels.slice(0, 4)
    expect(ownedChannels).toHaveLength(4)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const lookup = () => undefined
    const draw = (size?: 'compact' | 'standard') => act(async () => root.render(
      <MemoryRouter><HomeHubChannelSchedule enabled size={size} channels={ownedChannels}
        now={0} programmeAt={lookup} nextProgramme={lookup} guideWindowReadiness={() => 'ready'} timeFormat="24h" /></MemoryRouter>,
    ))
    const links = () => [...host.querySelectorAll<HTMLAnchorElement>('.home-quick-channel-row')]
      .map(row => row.getAttribute('href'))
    try {
      await draw()
      const standardLinks = links()
      expect(standardLinks).toHaveLength(4)
      const next = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!
      await act(async () => next.click())
      next.focus()
      await draw('compact')
      expect(links()).toEqual(standardLinks.slice(0, 2))
      expect(host.querySelector('[data-widget-size="compact"]')).not.toBeNull()
      expect(next.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(next)
      await draw('standard')
      expect(links()).toEqual(standardLinks)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('distinguishes an owned retained listing, genuine failure and empty, and guards the next Guide day', async () => {
    const channel = { ...channels[0]!, id: 'owned:scope-fixture', sourceId: 'owned-scope', name: 'Owned station' }
    const now = new Date(2026, 11, 20, 23, 40).getTime()
    const day = startOfDay(now)
    const nextDay = addDays(day, 1)
    const make = (title: string, start: number): Programme => ({
      id: title, channelId: channel.id, title, start, stop: start + 30 * 60_000, category: 'Test', desc: '', episode: null,
    })
    let current: Programme | undefined = make('Retained current', now - 60_000)
    let upcoming = make('Awaiting next day', nextDay + 60_000)
    let todayState: GuideWindowReadiness = 'loading'
    let tomorrowState: GuideWindowReadiness = 'failed'
    const readiness = vi.fn((window: number) => window === day ? todayState : tomorrowState)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const draw = () => act(async () => root.render(
      <MemoryRouter><HomeHubChannelSchedule enabled channels={[channel]} now={now}
        programmeAt={() => current} nextProgramme={() => upcoming}
        guideWindowReadiness={readiness} timeFormat="24h" /></MemoryRouter>,
    ))
    const row = () => host.querySelector<HTMLAnchorElement>('.home-quick-channel-row')!
    const select = (i: number) => act(async () => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[i]!.click())
    try {
      await draw()
      expect(row().textContent).toContain('Retained current')
      expect(row().textContent).toContain('Last known programme · Checking listings…')
      expect(row().getAttribute('href')).toBe('/live?focusChannel=owned%3Ascope-fixture')
      todayState = 'failed'
      await draw()
      expect(row().textContent).toContain('Last known programme · Could not check this listing')
      await select(1)
      expect(row().textContent).toContain('Could not check this listing')
      expect(row().textContent).not.toContain('Awaiting next day')
      todayState = 'ready'
      await draw()
      expect(row().textContent).toContain('Could not check this listing')
      expect(row().textContent).not.toContain('Awaiting next day')
      upcoming = make('Confirmed same day', now + 60_000)
      await draw()
      expect(row().textContent).toContain('Confirmed same day')
      upcoming = make('Confirmed next day', nextDay + 60_000)
      tomorrowState = 'ready'
      await draw()
      expect(row().textContent).toContain('Confirmed next day')
      expect(row().getAttribute('href')).toBe('/live?focusChannel=owned%3Ascope-fixture&programme=Confirmed+next+day&guideDay=1')
      expect(readiness).toHaveBeenCalledWith(day, channel)
      expect(readiness).toHaveBeenCalledWith(nextDay, channel)
      await select(0)
      todayState = 'unavailable'
      await draw()
      expect(row().textContent).toContain('Guide listing unavailable')
      expect(row().textContent).not.toContain('Retained current')
      todayState = 'ready'
      current = undefined
      await draw()
      expect(row().textContent).toContain('Nothing scheduled now')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
