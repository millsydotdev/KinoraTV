import { describe, expect, it } from 'vitest'
import type { Channel } from '../data/types'
import { issueChannelTuneRoute, readChannelTuneRoute, retireChannelTuneRoute } from './channelTuneRoute'

describe('channel tune route ownership', () => {
  it('does not re-admit an interrupted history entry', () => {
    const channel = { id: 'shared', sourceId: 'first' } as Channel
    const token = issueChannelTuneRoute(() => channel)
    const held = readChannelTuneRoute(token)!
    retireChannelTuneRoute(token)
    expect(held()).toBeUndefined()
    expect(readChannelTuneRoute(token)).toBeUndefined()
    expect(issueChannelTuneRoute(() => channel)).not.toBe(token)
  })
  it('keeps the current route for a fresh resolver of the same occurrence', () => {
    const channel = { id: 'shared', sourceId: 'first' } as Channel
    const token = issueChannelTuneRoute(() => channel)
    expect(issueChannelTuneRoute(() => channel)).toBe(token)
    expect(readChannelTuneRoute(token)?.()).toBe(channel)
  })
  it('retires a held route on interruption even when the same channel is selected again', () => {
    const channel = { id: 'shared', sourceId: 'first' } as Channel
    const first = issueChannelTuneRoute(() => channel)
    const held = readChannelTuneRoute(first)!
    const second = issueChannelTuneRoute(() => ({ ...channel, sourceId: 'second' }))
    const third = issueChannelTuneRoute(() => channel)
    expect(held()).toBeUndefined()
    expect(readChannelTuneRoute(first)).toBeUndefined()
    expect(readChannelTuneRoute(second)).toBeUndefined()
    expect(readChannelTuneRoute(third)?.()).toBe(channel)
  })

  it('does not resolve a route after its source authority is retired', () => {
    const channel = { id: 'shared', sourceId: 'first' } as Channel
    let current = true
    const token = issueChannelTuneRoute(() => current ? channel : undefined)
    const route = readChannelTuneRoute(token)!
    current = false
    expect(route()).toBeUndefined()
  })
})
