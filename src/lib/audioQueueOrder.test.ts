// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import type { AudioTrackState } from '../state/mediaLibrary'
import {
  moveAudioQueueOccurrence, parseAudioQueueOrder, prepareAudioQueueOrder, publishAudioQueueOrder, restoreAudioQueueOrder,
} from './audioQueueOrder'

const a: AudioTrackState = { id: 'duplicate', name: 'Same title', provider: 'Music', streamUrl: 'https://music.example.test/a.mp3', mediaType: 'music' }
const twin = { ...a }
const b: AudioTrackState = { ...a, id: 'another-track', name: 'Last' }
const p: AudioTrackState = { id: 'episode', name: 'Private episode', provider: 'Private feed', streamUrl: 'https://feed.example.test/private.mp3?token=real-fixture-only', mediaType: 'podcast' }
const revA = 'a'.repeat(32)
const revB = 'b'.repeat(32)

describe('audio queue occurrence position and coherent profile snapshots', () => {
  beforeEach(() => localStorage.clear())

  it('moves only the selected duplicate occurrence and treats boundaries as a no-op', () => {
    const queue = [a, p, twin, b]
    const next = moveAudioQueueOccurrence(queue, 2, -1)
    expect(next).toEqual([a, twin, p, b])
    expect(next[0]).toBe(a)
    expect(next[1]).toBe(twin)
    expect(next[2]).toBe(p)
    expect(moveAudioQueueOccurrence(queue, 0, -1)).toBe(queue)
    expect(moveAudioQueueOccurrence(queue, 3, 1)).toBe(queue)
    expect(moveAudioQueueOccurrence(queue, 1.5, 1)).toBe(queue)
  })

  it('restores the interleave only when both buckets carry the same private snapshot revision', () => {
    const snapshot = prepareAudioQueueOrder([a, p, twin, b], revA)
    expect(snapshot.layout).toEqual({ revision: revA, slots: 'apaa' })
    expect(snapshot.ordinary.every((item) => item.mediaType !== 'podcast' && item._kinoraQueueRevision === revA)).toBe(true)
    expect(JSON.stringify(snapshot)).not.toContain('token')
    expect(JSON.parse(JSON.stringify(snapshot.layout))).not.toHaveProperty('streamUrl')
    const restored = restoreAudioQueueOrder(snapshot.ordinary, [p], revA, parseAudioQueueOrder(JSON.stringify(snapshot.layout)))
    expect(restored).toEqual([a, p, twin, b])
    expect(Object.keys(restored[0]!)).not.toContain('_kinoraQueueRevision')
    expect(restoreAudioQueueOrder(snapshot.ordinary, [p], revB, snapshot.layout)).toEqual([a, twin, b, p])
    expect(restoreAudioQueueOrder(snapshot.ordinary, [p], null, snapshot.layout)).toEqual([a, twin, b, p])
    expect(restoreAudioQueueOrder([a, twin, b], [p], revA, snapshot.layout)).toEqual([a, twin, b, p])
    expect(restoreAudioQueueOrder(snapshot.ordinary, [p], revA, parseAudioQueueOrder('{"slots":"apx"}'))).toEqual([a, twin, b, p])
    expect(restoreAudioQueueOrder(snapshot.ordinary, [p, { ...p }], revA, snapshot.layout)).toEqual([a, twin, b, p, p])
  })

  it('rejects delayed or partial publications even with identical counts, including a different profile’s keys', () => {
    const old = prepareAudioQueueOrder([p, a, b], revA)
    const latest = prepareAudioQueueOrder([a, b, p], revB)
    const ordinary = 'ordinary-current'
    const order = 'order-current'
    const otherOrdinary = 'ordinary-other-profile'
    const otherOrder = 'order-other-profile'
    localStorage.setItem(ordinary, JSON.stringify(latest.ordinary))
    localStorage.setItem(otherOrdinary, JSON.stringify(latest.ordinary))
    expect(publishAudioQueueOrder(localStorage, ordinary, order, old.layout!, revA)).toBe(false)
    expect(publishAudioQueueOrder(localStorage, ordinary, order, latest.layout!, revA)).toBe(false)
    expect(publishAudioQueueOrder(localStorage, otherOrdinary, otherOrder, old.layout!, revA)).toBe(false)
    expect(localStorage.getItem(order)).toBeNull()
    expect(localStorage.getItem(otherOrder)).toBeNull()
    expect(publishAudioQueueOrder(localStorage, ordinary, order, latest.layout!, revB)).toBe(true)
    expect(restoreAudioQueueOrder(latest.ordinary, [p], revB, parseAudioQueueOrder(localStorage.getItem(order)))).toEqual([a, b, p])
    expect(localStorage.getItem(otherOrder)).toBeNull()
    expect(restoreAudioQueueOrder(latest.ordinary, [p], null, parseAudioQueueOrder(localStorage.getItem(otherOrder)))).toEqual([a, b, p])
  })

  it('does not confirm a silent no-op layout write', () => {
    const snapshot=prepareAudioQueueOrder([a,p],revA)
    localStorage.setItem('ordinary',JSON.stringify(snapshot.ordinary))
    const noWrite={getItem:(key:string)=>localStorage.getItem(key),setItem:()=>{}}
    expect(publishAudioQueueOrder(noWrite,'ordinary','layout',snapshot.layout!,revA)).toBe(false)
    expect(localStorage.getItem('layout')).toBeNull()
  })

  it('keeps plain single-bucket storage compatible and does not generate ordering data without a verified nonce', () => {
    expect(prepareAudioQueueOrder([a, b], revA)).toEqual({ ordinary: [a, b], layout: null })
    expect(prepareAudioQueueOrder([p], revA)).toEqual({ ordinary: [], layout: null })
    expect(prepareAudioQueueOrder([p, a], 'bad')).toEqual({ ordinary: [a], layout: null })
  })
})
