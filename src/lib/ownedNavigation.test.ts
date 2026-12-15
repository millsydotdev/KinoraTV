import { describe, expect, it } from 'vitest'
import { advanceOwnedHistory, HISTORY_STATE_KEY, readOwnedHistory, routerEntry } from './ownedNavigation'

describe('owned navigation evidence', () => {
  const a = () => 'session-a'
  const b = () => 'session-b'

  it('starts with no owned neighbours even if the browser has a nonzero navigation index', () => {
    expect(advanceOwnedHistory(null, { index: 26, scope: null }, 'POP', a))
      .toEqual({ index: 26, low: 26, high: 26, scope: a() })
    expect(routerEntry({ idx: 26 }, 'default')).toEqual({ index: 26, scope: null })
    expect(routerEntry({ idx: 26, key: 'other' }, 'current')).toBeNull()
    expect(routerEntry({ idx: -1 }, 'default')).toBeNull()
  })

  it('retains neighbouring entries for the same session through a pop, cold read and replace', () => {
    const first = advanceOwnedHistory(null, { index: 0, scope: null }, 'POP', a)
    const next = advanceOwnedHistory(first, { index: 1, scope: null }, 'PUSH', b)
    const popped = advanceOwnedHistory(next, { index: 0, scope: a() }, 'POP', b)
    const restored = readOwnedHistory(JSON.parse(JSON.stringify(popped)))
    expect(restored).toEqual({ index: 0, low: 0, high: 1, scope: a() })
    expect(advanceOwnedHistory(restored, { index: 0, scope: null }, 'REPLACE', b)).toEqual(popped)
    expect(routerEntry({ idx: 0, [HISTORY_STATE_KEY]: a(), usr: { existing: true } }, 'default')).toEqual({ index: 0, scope: a() })
  })

  it('prunes forward entries on a new branch and declines unmarked jumps', () => {
    const old = { index: 3, low: 2, high: 5, scope: a() }
    const next = advanceOwnedHistory(old, { index: 4, scope: null }, 'PUSH', b)
    expect(next).toEqual({ index: 4, low: 2, high: 4, scope: a() })
    expect(advanceOwnedHistory(next, { index: 3, scope: b() }, 'POP', b))
      .toEqual({ index: 3, low: 3, high: 3, scope: b() })
    expect(advanceOwnedHistory(old, { index: 5, scope: null }, 'PUSH', b))
      .toEqual({ index: 5, low: 5, high: 5, scope: b() })
    expect(readOwnedHistory({ index: 6, low: 2, high: 5, scope: a() })).toBeNull()
  })
})
