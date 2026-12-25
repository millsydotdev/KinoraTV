import { describe, expect, it } from 'vitest'
import { DEFAULT_HOME_SECTIONS, normalizeHomeSections } from '../state/userPreferences'
import {
  findContentWidgetPlacement, HOME_CONTINUATION_WIDGET, HOME_EPG_WIDGET, listHomeContentWidgets,
  HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET, HOME_SIDE_HUB_EPG_WIDGET, NOW_NEXT_EPG_WIDGET, normalizeHomeHubActivityVisibility,
} from './contentWidgetRegistry'

describe('first-party content widget placements', () => {
  it('keeps separate stable identities for the two active Home rails', () => {
    expect(HOME_CONTINUATION_WIDGET).toMatchObject({
      id: 'continue-watching', pickerTitle: 'Continue Watching', viewAll: '/library?focus=continue-watching', layout: 'wide',
    })
    expect(HOME_EPG_WIDGET).toMatchObject({
      id: 'live-tv-right-now', pickerTitle: 'Live TV Right Now', viewAll: '/live', layout: 'wide',
    })
    expect(new Set([HOME_CONTINUATION_WIDGET.id, HOME_EPG_WIDGET.id]).size).toBe(2)
  })

  it('resolves the same EPG identity in the separately shaped Now & Next host', () => {
    expect(NOW_NEXT_EPG_WIDGET).toEqual({
      id: HOME_EPG_WIDGET.id, title: 'Now & Next', listLabel: 'Now and next by channel',
    })
    expect(findContentWidgetPlacement('continue-watching', 'now-next')).toBeUndefined()
    expect(findContentWidgetPlacement('continue-watching', 'home-side-hub')).toBeUndefined()
    expect(HOME_SIDE_HUB_EPG_WIDGET).toMatchObject({
      id: HOME_EPG_WIDGET.id, title: 'Channel schedules', tabsLabel: 'Programme timing',
    })
    for (const id of ['trending-popular', 'missing-widget', 'toString', '__proto__']) {
      expect(findContentWidgetPlacement(id, 'home')).toBeUndefined()
      expect(findContentWidgetPlacement(id, 'now-next')).toBeUndefined()
      expect(findContentWidgetPlacement(id, 'home-side-hub')).toBeUndefined()
    }
  })

  it('offers only editable built-in placements and the allowed schedule sizes', () => {
    expect(listHomeContentWidgets().map(({ home, sideHub }) => [home.id, sideHub?.id])).toEqual([
      ['continue-watching', undefined], ['live-tv-right-now', 'live-tv-right-now'],
    ])
    expect(HOME_SIDE_HUB_EPG_WIDGET.sizes).toEqual({
      compact: { label: 'Compact (2 channels)', rows: 2 },
      standard: { label: 'Standard (4 channels)', rows: 4 },
    })
  })

  it('restricts Current activity to the Side Hub activity slot, not a Home rail', () => {
    expect(HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET).toEqual({
      id: 'current-activity', title: 'Current activity', subtitle: 'Choose which status summaries appear in Live & Library.', playbackLabel: 'Live TV playback', tasksLabel: 'Background tasks',
    })
    expect(findContentWidgetPlacement('current-activity', 'home')).toBeUndefined()
    expect(findContentWidgetPlacement('current-activity', 'now-next')).toBeUndefined()
    expect(findContentWidgetPlacement('current-activity', 'home-side-hub')).toBeUndefined()
    expect(findContentWidgetPlacement('live-tv-right-now', 'home-side-hub-activity')).toBeUndefined()
    expect(listHomeContentWidgets().map(({ home }) => home.id)).toEqual(['continue-watching', 'live-tv-right-now'])
  })

  it('admits only boolean activity overrides without changing defaults for missing or invalid values', () => {
    expect(normalizeHomeHubActivityVisibility(undefined)).toEqual({ playback: true, tasks: true })
    expect(normalizeHomeHubActivityVisibility({ playback: false, tasks: 'false' })).toEqual({ playback: false, tasks: true })
    expect(normalizeHomeHubActivityVisibility({ playback: 0, tasks: false, injected: true })).toEqual({ playback: true, tasks: false })
    expect(normalizeHomeHubActivityVisibility([])).toEqual({ playback: true, tasks: true })
  })

  it('does not change stored Home overrides, order, or unique-ID normalization', () => {
    expect(DEFAULT_HOME_SECTIONS.slice(0, 2)).toEqual([
      { id: 'continue-watching', title: 'Continue Watching', visible: true, order: 1 },
      { id: 'live-tv-right-now', title: 'Live TV Right Now', visible: true, order: 2 },
    ])
    const saved = [
      { id: 'live-tv-right-now', title: 'Saved Live caption', visible: false, order: 5 },
      { id: 'continue-watching', title: 'Saved Resume caption', visible: true, order: 1 },
    ]
    expect(normalizeHomeSections([...saved, { ...saved[0], visible: true }])).toEqual(saved)
  })
})
