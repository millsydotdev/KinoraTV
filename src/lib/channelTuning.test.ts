import { describe, expect, it } from 'vitest'
import type { Channel } from '../data/types'
import { createChannelTuningIndex } from './channelTuning'

function channel(id: string, number: number, sourceId: string, extra: Partial<Channel> = {}): Channel {
  return {
    id, number, sourceId, name: id, group: 'News', categories: ['News'],
    logoUrl: null, mark: { text: 'F', tone: 'neutral' }, streamUrl: null, hd: false, tvgId: null, ...extra,
  }
}

describe('current channel tuning projection', () => {
  it('does not choose the first provider when a number is shared', () => {
    const a = channel('a:1', 12, 'a')
    const b = channel('b:1', 12, 'b')
    const index = createChannelTuningIndex([a, b])
    expect(index.resolveNumber('12')).toEqual({ status: 'ambiguous' })
    expect(index.get('a:1')).toBe(a)
    expect(index.get('b:1')).toBe(b)
  })

  it('rejects overlapping aliases and does not step into an ambiguous row', () => {
    const a = channel('a', 1, 'a', { memberIds: ['a', 'shared'] })
    const b = channel('b', 2, 'b', { memberIds: ['b', 'shared'] })
    const c = channel('c', 3, 'c')
    const index = createChannelTuningIndex([c, a, b])
    expect(index.resolveId('shared')).toEqual({ status: 'ambiguous' })
    expect(index.get('a')).toBeUndefined()
    expect(index.step('c', 1)).toEqual({ status: 'ambiguous' })
  })

  it('uses the supplied visible order, skips dividers and resolves current aliases', () => {
    const a = channel('a', 1, 'a', { memberIds: ['a', 'raw-a'] })
    const divider = channel('divider', 2, 'a', { isDivider: true })
    const b = channel('b', 3, 'b')
    const index = createChannelTuningIndex([a, divider, b])
    expect(index.resolveId('raw-a')).toEqual({ status: 'matched', channel: a })
    expect(index.resolveNumber('2')).toEqual({ status: 'missing' })
    expect(index.step('raw-a', 1)).toEqual({ status: 'matched', channel: b })
    expect(index.step('a', -1)).toEqual({ status: 'matched', channel: b })
    expect(index.step('removed', 1)).toEqual({ status: 'missing' })
  })

  it('retires transitive alias collisions while keeping independent rows available', () => {
    const a = channel('a', 1, 'a', { memberIds: ['x'] })
    const b = channel('b', 2, 'b', { memberIds: ['x', 'y'] })
    const c = channel('c', 3, 'c', { memberIds: ['y'] })
    const d = channel('d', 4, 'd', { memberIds: ['d', 'd'] })
    const index = createChannelTuningIndex([a, b, c, d])
    for (const id of ['a', 'b', 'c', 'x', 'y']) expect(index.resolveId(id)).toEqual({ status: 'ambiguous' })
    expect(index.resolveNumber('3')).toEqual({ status: 'ambiguous' })
    expect(index.search('')).toEqual([d])
    expect(createChannelTuningIndex([d]).resolveId('d')).toEqual({ status: 'matched', channel: d })
  })

  it('searches only the supplied current rows without merging same-name providers', () => {
    const a = channel('a', 7, 'a', { name: 'Local News' })
    const b = channel('b', 8, 'b', { name: 'Local News' })
    const index = createChannelTuningIndex([a, b])
    expect(index.search(' news ')).toEqual([a, b])
    expect(index.search('8')).toEqual([b])
    expect(createChannelTuningIndex([b]).search('news')).toEqual([b])
    expect(index.resolveNumber('08')).toEqual({ status: 'missing' })
  })
})
