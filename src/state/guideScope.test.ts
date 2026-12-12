import { describe, expect, it } from 'vitest'
import type { Channel } from '../data/types'
import type { GuideAnswer } from '../lib/native'
import type { GuideSource } from './guides'
import { createGuideScope, readGuideScopeReceipts } from './guideScope'

const station = (id: string, sourceId: string, tvgId: string | null) => ({ id, sourceId, tvgId }) as Channel
const guide = (id: string, playlists: string[], ready = true) =>
  ({ id, playlists, status: ready ? 'ready' : 'importing', summary: ready ? {} : null }) as GuideSource
const reply = (name: string, ids: { id: string; channel: string | null }[], loaded = true): GuideAnswer =>
  ({ guide: name, matches: ids, loaded, programmes: [] })

describe('bounded programme receipt ownership', () => {
  const one = station('station-one', 'lineup-a', 'clock')
  const two = station('station-two', 'lineup-b', 'other')
  const scope = createGuideScope([guide('primary', ['lineup-a']), guide('alt', ['lineup-a']), guide('other-guide', ['lineup-b'])], [])
  const explicitUnknown = reply('primary', [{ id: 'clock', channel: null }])
  const secondary = reply('alt', [{ id: 'clock', channel: 'clock-b' }])
  const separate = reply('other-guide', [{ id: 'other', channel: 'other' }])

  it('does not confuse exact acknowledged no-match or no-title with an omitted channel', () => {
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, secondary, separate]))
      .toEqual({ checked: ['station-one', 'station-two'], incomplete: [] })
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, reply('alt', []), separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'] })
  })

  it('requires its own loaded receipts even if unrelated guides resolved', () => {
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, reply('alt', secondary.matches, false), separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'] })
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, secondary, secondary, separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'] })
  })

  it('checks the explicit mapping instead of fallback IDs; tracks a real pending import', () => {
    const explicit = createGuideScope([guide('manual', []), guide('primary', ['lineup-a'])],
      [{ channel: 'station-one', guide: 'manual', xmltvId: 'manual-id' }])
    expect(explicit(one).owners).toEqual([['manual', 'manual-id']])
    expect(readGuideScopeReceipts([one], explicit, [explicitUnknown]))
      .toEqual({ checked: [], incomplete: ['station-one'] })
    expect(createGuideScope([guide('held', ['lineup-a'], false)], [])(one))
      .toEqual({ importing: true, pendingCacheIds: ['held'], owners: [] })
  })
})
