import { describe, expect, it } from 'vitest'
import type { Channel } from '../data/types'
import type { GuideAnswer } from '../lib/native'
import type { GuideSource } from './guides'
import { changedGuideMembers, createGuideScope, guideDisplayBindings, readGuideScopeReceipts, retainGuideFallback, withoutGuideMembers } from './guideScope'
import { guideQueries } from './guides'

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

  it('drops every date for a detached owner even when the last match came from another guide', () => {
    const primary = guide('primary', ['lineup-a', 'lineup-b'])
    const alt = guide('alt', ['lineup-a'])
    const before = guideDisplayBindings([primary, alt], [], [one, two])
    const after = guideDisplayBindings([{ ...primary, playlists: ['lineup-b'] }, alt], [], [one, two], before)
    const matches = new Map([[one.id, 'alt'], [two.id, 'primary']])
    const first = new Map([[one.id, ['provisional']], [two.id, ['sibling']]])
    const second = new Map([[one.id, ['alternate']]])
    const days = new Map([[1, first], [2, second]])
    const kept = retainGuideFallback({ matches, days }, before, after)
    expect([...kept.matches]).toEqual([[two.id, 'primary']])
    expect([...kept.days.keys()]).toEqual([1])
    expect(kept.days.get(1)?.get(two.id)).toBe(first.get(two.id))
    expect(kept.days.get(1)?.has(one.id)).toBe(false)
    expect(first.has(one.id)).toBe(true)
    expect(second.has(one.id)).toBe(true)
    expect(retainGuideFallback(kept, after, before).days.get(1)?.has(one.id)).toBe(false)
  })

  it('retires a provider binding when its address changes under the same guide ID and publication', () => {
    const owner = { ...guide('primary', ['lineup-a']), origin: 'url' as const, url: 'https://one.example/guide.xml', addedAt: 1,
      summary: { publication: 'a'.repeat(32), fetchedAt: 1 } as GuideSource['summary'] }
    const before = guideDisplayBindings([owner], [], [one])
    const replacement = guideDisplayBindings([{ ...owner, url: 'https://two.example/guide.xml' }], [], [one], before)
    expect(changedGuideMembers(before, replacement)).toEqual(new Set([one.id]))
    const returned = guideDisplayBindings([owner], [], [one], replacement)
    expect(returned.get(one.id)).not.toBe(before.get(one.id))
    const days = new Map([[1, new Map([[one.id, ['old']]])]])
    const matches = new Map([[one.id, 'old']])
    expect(retainGuideFallback({ matches, days }, before, replacement).days.size).toBe(0)
  })

  it('keeps an unchanged hand match across refresh but retires it when only the chosen XMLTV id changes', () => {
    const owner = guide('primary', [])
    const pick = { channel: one.id, guide: owner.id, xmltvId: 'first' }
    const before = guideDisplayBindings([owner], [pick], [one])
    const snapshot = { matches: new Map([[one.id, 'primary']]), days: new Map([[1, new Map([[one.id, ['slot']]])]]) }
    const refreshed = guideDisplayBindings([{ ...owner, lastSuccess: 42 }], [{ ...pick }], [one], before)
    expect(refreshed).toBe(before)
    expect(retainGuideFallback(snapshot, before, refreshed).days).toBe(snapshot.days)
    const remapped = guideDisplayBindings([owner], [{ ...pick, xmltvId: 'second' }], [one], before)
    expect(retainGuideFallback(snapshot, before, remapped).days.size).toBe(0)
  })

  it('distinguishes a stable raw member from the aggregate request and fences its return to A', () => {
    const owners = [guide('gd-1', ['lineup-a', 'lineup-b'])]
    const a = station('xt-fixture~101', 'lineup-a', one.tvgId)
    const b = { ...a, tvgId: two.tvgId }
    expect(guideQueries([one, two, a], owners, [])).toEqual(guideQueries([one, two, b], owners, []))
    const first = guideDisplayBindings(owners, [], [one, two, a])
    const next = guideDisplayBindings(owners, [], [one, two, b], first)
    const back = guideDisplayBindings(owners, [], [one, two, a], next)
    const changed = changedGuideMembers(first, next)
    expect([...changed]).toEqual([a.id])
    expect(back.get(a.id)).not.toBe(first.get(a.id))
    expect(back.get(one.id)).toBe(first.get(one.id))
    const index = new Map([[1, new Set([a.id, one.id])], [2, new Set([two.id])]])
    const retained = withoutGuideMembers(index, changed)
    expect([...retained.get(1)!]).toEqual([one.id])
    expect(retained.get(2)).toBe(index.get(2))
    expect(index.get(1)?.has(a.id)).toBe(true)
    const moved = guideDisplayBindings(owners, [], [one, two, { ...a, sourceId: two.sourceId }], back)
    expect([...changedGuideMembers(back, moved)]).toEqual([a.id])
  })

  it('keeps display through a publication change but retires it when the same guide ID has a new origin', () => {
    const primary = { ...guide('primary', ['lineup-a']), addedAt: 4, origin: 'file' as const }
    const unrelated = guide('other', ['lineup-b'])
    const before = guideDisplayBindings([primary, unrelated], [], [one, two])
    const refreshed = { ...primary, summary: { ...primary.summary!, publication: 'b'.repeat(32) } }
    const next = guideDisplayBindings([refreshed, unrelated], [], [one, two], before)
    expect([...changedGuideMembers(before, next)]).toEqual([one.id])
    const snapshot = { matches: new Map([[one.id, 'primary']]), days: new Map([[1, new Map([[one.id, ['old']]])]]) }
    expect(retainGuideFallback(snapshot, before, next).days).toBe(snapshot.days)
    const replaced = guideDisplayBindings([{ ...refreshed, addedAt: 5 }, unrelated], [], [one, two], next)
    expect(retainGuideFallback(snapshot, next, replaced).days.size).toBe(0)
  })

  it('does not confuse exact acknowledged no-match or no-title with an omitted channel', () => {
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, secondary, separate]))
      .toEqual({ checked: ['station-one', 'station-two'], incomplete: [], admitted: [explicitUnknown, secondary, separate] })
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, reply('alt', []), separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'], admitted: [explicitUnknown, separate] })
  })

  it('requires its own loaded receipts even if unrelated guides resolved', () => {
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, reply('alt', secondary.matches, false), separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'], admitted: [explicitUnknown, separate] })
    expect(readGuideScopeReceipts([one, two], scope, [explicitUnknown, secondary, secondary, separate]))
      .toEqual({ checked: ['station-two'], incomplete: ['station-one'], admitted: [explicitUnknown, separate] })
  })

  it('checks the explicit mapping instead of fallback IDs; tracks a real pending import', () => {
    const explicit = createGuideScope([guide('manual', []), guide('primary', ['lineup-a'])],
      [{ channel: 'station-one', guide: 'manual', xmltvId: 'manual-id' }])
    expect(explicit(one).owners).toEqual([['manual', 'manual-id']])
    expect(readGuideScopeReceipts([one], explicit, [explicitUnknown]))
      .toEqual({ checked: [], incomplete: ['station-one'], admitted: [] })
    expect(createGuideScope([guide('held', ['lineup-a'], false)], [])(one))
      .toEqual({ importing: true, pendingCacheIds: ['held'], owners: [] })
  })
})
