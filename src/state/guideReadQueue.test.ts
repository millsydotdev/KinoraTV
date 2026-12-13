import { describe, expect, it } from 'vitest'
import { createGuideReadQueue, guideMemberBatches } from './guideReadQueue'

const query = (id: string) => [{ guide: 'owned-guide', ids: [id] }]
const flush = async () => { for (let index = 0; index < 10; index++) await Promise.resolve() }
const hold = <T,>() => {
  let release: (value: T) => void = () => { throw new Error('No reader attached') }
  const future = new Promise<T>((resolve) => { release = resolve })
  return { future, release }
}

describe('owned local Guide admission', () => {
  it('preserves raw owner order through viewport batches and deduplicates shared memberships', () => {
    const ids = Array.from({ length: 101 }, (_, index) => 'owned-' + index)
    expect(guideMemberBatches([
      { id: 'not in viewport' },
      { id: 'logical', memberIds: ids },
      { id: 'other', memberIds: ['owned-100', 'sibling'] },
      { id: 'not requested' },
    ], 1, 3, 100)).toEqual([ids.slice(0, 100), ['owned-100', 'sibling']])
  })
  it('starts only two native reads, retires a queued scope, and still admits the legitimate replacement', async () => {
    const queue = createGuideReadQueue<string>()
    const seen: string[] = []
    const a = hold<string>()
    const b = hold<string>()
    let valid = true
    const start = (name: string, job: Promise<string>, live = () => true) =>
      queue.read(new Set<string>(), query(name), live, () => { seen.push(name); return job })
    const first = start('first', a.future)
    const second = start('second', b.future)
    const obsolete = start('old queued day', Promise.resolve('wrong'), () => valid)
    const replacement = start('reopened day', Promise.resolve('current'))
    await flush()
    expect(seen).toEqual(['first', 'second'])
    valid = false
    queue.reconsider()
    expect(await obsolete).toBeNull()
    expect(seen).toEqual(['first', 'second'])
    b.release('second')
    expect(await second).toBe('second')
    expect(await replacement).toBe('current')
    expect(seen).toEqual(['first', 'second', 'reopened day'])
    a.release('first')
    expect(await first).toBe('first')
  })

  it('coalesces only identical guide/ID scope and the same date authority ticket', async () => {
    const queue = createGuideReadQueue<string>()
    const ticket = new Set<string>()
    const held = hold<string>()
    let calls = 0
    const invoke = () => { calls++; return held.future }
    const a = queue.read(ticket, [{ guide: 'g1', ids: ['b', 'a'] }, { guide: 'g2', ids: ['a'] }], () => true, invoke)
    const b = queue.read(ticket, [{ guide: 'g2', ids: ['a'] }, { guide: 'g1', ids: ['a', 'b', 'a'] }], () => true, invoke)
    const c = queue.read(new Set(), [{ guide: 'g1', ids: ['a', 'b'] }, { guide: 'g2', ids: ['a'] }], () => true, invoke)
    expect(a).toBe(b)
    expect(c).not.toBe(a)
    await flush()
    expect(calls).toBe(2)
    held.release('actual read')
    expect(await Promise.all([a, b, c])).toEqual(Array(3).fill('actual read'))
  })

  it('lets Retry join the owning pending promises without clearing a replacement on old settlement', async () => {
    const queue = createGuideReadQueue<string>()
    const ticket = new Set<string>()
    const older = hold<void>()
    const newer = hold<void>()
    queue.trackOwners(ticket, ['first', 'second'], older.future)
    expect(queue.matchingOwners(ticket, ['first', 'second'])).toEqual([older.future])
    expect(queue.matchingOwners(new Set(), ['first'])).toEqual([])
    queue.trackOwners(ticket, ['first'], newer.future)
    older.release()
    await older.future
    expect(queue.matchingOwners(ticket, ['first', 'second'])).toEqual([newer.future])
    newer.release()
    await newer.future
    expect(queue.matchingOwners(ticket, ['first', 'second'])).toEqual([])
  })
})
