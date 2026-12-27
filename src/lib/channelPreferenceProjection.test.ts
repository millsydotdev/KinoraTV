import { describe, expect, it } from 'vitest'
import type { Channel } from '../data/types'
import { combineChannels } from '../state/channel-matching'
import { projectChannelPreferences } from './channelPreferenceProjection'

const channel = (sourceId: string, id: string, tvgId: string | null): Channel => ({
  id: sourceId + '~' + id, number: 1, name: 'Fixture News', group: 'News', categories: ['News'],
  logoUrl: null, mark: { text: 'N', tone: 'blue' }, streamUrl: 'https://fixture.invalid/' + sourceId + '/' + id + '.m3u8',
  hd: false, sourceId, tvgId,
})
const a = channel('A', 'news', 'fixture.news')
const b = channel('B', 'news', 'fixture.news')
const excluded = channel('C', 'other', 'fixture.other')
const sources = [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }, { id: 'C', name: 'C' }]
const sourceBFirst = [sources[1]!, sources[0]!, sources[2]!]
const aOption = 'A:A~news', bOption = 'B:B~news'
const rows = (preferred = sources) => combineChannels([a, b, excluded], preferred, new Map())
const pin = Object.freeze({ [a.id]: bOption })

describe('current exact local channel preference projection', () => {
  it('projects the same raw favourite and pin A -> B -> A, without changing raw keys', () => {
    const keys = Object.freeze([a.id, b.id])
    for (const [preferred, primary] of [[sources, a.id], [sourceBFirst, b.id], [sources, a.id]] as const) {
      const current = rows([...preferred])
      const projection = projectChannelPreferences([a, b, excluded], current)
      expect(projection.resolveMember(a.id)).toEqual({ status: 'visible', primaryId: primary })
      expect(projection.resolveMember(b.id)).toEqual({ status: 'visible', primaryId: primary })
      expect([...projection.visibleIds(keys)]).toEqual([primary])
      expect(projection.readPin(primary, pin)).toEqual({ status: 'pinned', rawKey: a.id, optionId: bOption })
      expect(projection.selectPin(primary, aOption, pin)).toEqual({ status: 'selected', rawKey: a.id, optionId: aOption, replacesExisting: true })
    }
    expect(pin).toEqual({ [a.id]: bOption })
    expect(keys).toEqual([a.id, b.id])
  })
  it('does not follow an old alias after actual unmerge or into an excluded filtered row', () => {
    const separateB = { ...b, tvgId: 'fixture.distinct', name: 'Distinct Bulletin' }
    const raw = [a, separateB, excluded]
    const separate = combineChannels(raw, sources, new Map())
    expect(separate).toHaveLength(3)
    const projection = projectChannelPreferences(raw, separate.filter(row => row.id !== excluded.id))
    expect([...projection.visibleIds([a.id, excluded.id])]).toEqual([a.id])
    expect(projection.resolveMember(excluded.id)).toEqual({ status: 'missing' })
    expect(projection.resolveMember(b.id)).toEqual({ status: 'visible', primaryId: b.id })
    expect(projection.readPin(a.id, pin)).toEqual({ status: 'missing' })
    expect(projection.readPin(b.id, pin)).toEqual({ status: 'missing' })
    expect(projection.selectPin(a.id, bOption, pin)).toEqual({ status: 'missing' })
  })
  it('fails closed for duplicate current raw IDs, even if a combined row hides the duplicate', () => {
    const duplicate = { ...a, streamUrl: 'https://fixture.invalid/other.m3u8' }
    const raw = [a, duplicate, b, excluded]
    const current = combineChannels(raw, sources, new Map())
    const projection = projectChannelPreferences(raw, current)
    expect(projection.resolveMember(a.id)).toEqual({ status: 'ambiguous' })
    expect(projection.resolveMember(b.id)).toEqual({ status: 'ambiguous' })
    expect([...projection.visibleIds([a.id, b.id, excluded.id])]).toEqual([excluded.id])
    expect(projection.readPin(a.id, pin)).toEqual({ status: 'ambiguous' })
  })
  it('quarantines an otherwise valid combined row overlapped by a malformed omitted primary', () => {
    const combined = rows()
    const malformed = { ...b, memberIds: [excluded.id] }
    const projection = projectChannelPreferences([a, b, excluded], [...combined, malformed])
    expect([...projection.visibleIds([a.id, b.id, excluded.id])]).toEqual([])
    for (const id of [a.id, b.id, excluded.id]) {
      expect(projection.resolveMember(id)).toEqual({ status: 'ambiguous' })
      expect(projection.readPin(id, pin)).toEqual({ status: 'ambiguous' })
      expect(projection.selectPin(id, bOption, pin)).toEqual({ status: 'ambiguous' })
    }
  })
  it('distinguishes default, exact pin and stored-key conflict without fallback or invented selection', () => {
    const current = rows(sourceBFirst)
    const projection = projectChannelPreferences([a, b, excluded], current)
    expect(projection.readPin(b.id, {})).toEqual({ status: 'default', optionId: bOption })
    expect(projection.selectPin(b.id, aOption, {})).toEqual({ status: 'selected', rawKey: b.id, optionId: aOption, replacesExisting: false })
    expect(projection.readPin(b.id, { [a.id]: 'missing-variant' })).toEqual({ status: 'missing' })
    const conflicts = { [a.id]: aOption, [b.id]: bOption }
    expect(projection.readPin(b.id, conflicts)).toEqual({ status: 'conflict' })
    expect(projection.selectPin(b.id, aOption, conflicts)).toEqual({ status: 'conflict' })
    expect(projection.readPin(b.id, { [a.id]: bOption, [b.id]: bOption })).toEqual({ status: 'conflict' })
    expect(projection.selectPin(b.id, a.id, {})).toEqual({ status: 'missing' })
  })
  it('rejects a duplicate exact option ID and a variant owned by another raw member source', () => {
    const [merged, ...rest] = rows()
    expect(merged!.memberIds).toEqual([a.id, b.id])
    const options = merged!.streamOptions!
    const duplicate = { ...merged!, streamOptions: [...options, { ...options[1]! }] }
    const duplicated = projectChannelPreferences([a,b,excluded], [duplicate, ...rest])
    expect(duplicated.readPin(a.id, pin)).toEqual({ status: 'missing' })
    expect(duplicated.selectPin(a.id, bOption, pin)).toEqual({ status: 'missing' })
    const foreign = { ...merged!, streamOptions: options.map(option => option.id === bOption ? { ...option, sourceId: 'C' } : option) }
    const mismatched = projectChannelPreferences([a,b,excluded], [foreign, ...rest])
    expect(mismatched.readPin(a.id, pin)).toEqual({ status: 'missing' })
    expect(mismatched.selectPin(a.id, bOption, pin)).toEqual({ status: 'missing' })
    const counterfeit = { ...merged!, streamOptions: options.map(option => option.id === bOption ? { ...option, id: 'counterfeit' } : option) }
    const forged = projectChannelPreferences([a,b,excluded], [counterfeit, ...rest])
    expect(forged.readPin(a.id, { [a.id]: 'counterfeit' })).toEqual({ status: 'missing' })
    expect(forged.selectPin(a.id, 'counterfeit', {})).toEqual({ status: 'missing' })
  })
})
