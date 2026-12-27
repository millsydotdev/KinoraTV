import { describe, expect, it } from 'vitest'
import { createGuideReadQueue, guideMemberBatches, GuideReadCapacityError, runGuideBatches } from './guideReadQueue'

const query = (id: string) => [{ guide: 'owned-guide', ids: [id] }]
const flush = async () => { for (let index = 0; index < 10; index++) await Promise.resolve() }
const hold = <T,>() => {
  let release: (value: T) => void = () => { throw new Error('No reader attached') }
  const future = new Promise<T>((resolve) => { release = resolve })
  return { future, release }
}

describe('owned local Guide admission', () => {
  it('keeps a queued sibling alive but never joins a replacement to the retired read', async () => {
    const queue = createGuideReadQueue<string>()
    const blocked = hold<string>()
    const ticket = new Set(['changed', 'sibling'])
    const blockers = ['a', 'b'].map(id => queue.read(ticket, query(id), () => true, () => blocked.future))
    await flush()
    let first = true
    const old = queue.read(ticket, query('shared'), () => first, async () => 'prior', ['changed'])
    const sibling = queue.read(ticket, query('shared'), () => true, async () => 'duplicate', ['sibling'])
    expect(sibling).toBe(old)
    first = false
    queue.retireOwners(ticket, new Set(['changed']))
    expect(queue.read(ticket, query('a'), () => true, async () => 'duplicate')).toBe(blockers[0])
    const replacement = queue.read(ticket, query('shared'), () => true, async () => 'fresh', ['changed'])
    blocked.release('done')
    await Promise.all(blockers)
    expect(await sibling).toBe('prior')
    expect(await replacement).toBe('fresh')
  })

  it('preserves two active and eight valid waiting reads, refuses excess, then admits an explicit retry', async () => {
    const queue = createGuideReadQueue<string>()
    const held = hold<string>()
    const seen: string[] = []
    const ticket = new Set<string>()
    const read = (name: string, result: Promise<string>) =>
      queue.read(ticket, query(name), () => true, () => { seen.push(name); return result })
    const accepted = Array.from({ length: 10 }, (_, i) => read('row-' + i, i < 2 ? held.future : Promise.resolve('row-' + i)))
    const refused = read('row-10', Promise.resolve('should not launch'))
    expect(read('row-0', Promise.resolve('duplicate'))).toBe(accepted[0])
    await expect(refused).rejects.toBeInstanceOf(GuideReadCapacityError)
    await flush()
    expect(seen).toEqual(['row-0', 'row-1'])
    held.release('done')
    expect(await Promise.all(accepted)).toEqual(['done', 'done', ...Array.from({ length: 8 }, (_, i) => 'row-' + (i + 2))])
    expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => 'row-' + i))
    expect(await read('row-10', Promise.resolve('retried'))).toBe('retried')
  })

  it('purges invalidated waiting readers before admitting new valid work at capacity', async () => {
    const queue = createGuideReadQueue<string>()
    const held = hold<string>()
    const seen: string[] = []
    let valid = true
    const read = (name: string, live = () => true) =>
      queue.read(new Set<string>(), query(name), live, () => { seen.push(name); return name.startsWith('active') ? held.future : Promise.resolve(name) })
    const active = [read('active-a'), read('active-b')]
    await flush()
    const obsolete = read('obsolete', () => valid)
    const pending = Array.from({ length: 7 }, (_, i) => read('row-' + i))
    valid = false
    const replacement = read('replacement')
    expect(await obsolete).toBeNull()
    held.release('done')
    await Promise.all(active)
    expect(await Promise.all([...pending, replacement])).toEqual([...Array.from({ length: 7 }, (_, i) => 'row-' + i), 'replacement'])
    expect(seen).not.toContain('obsolete')
  })

  it('runs only the current batch and stops a replaced producer before launching more work', async () => {
    const held = hold<void>()
    const seen: Array<[number, string[]]> = []
    let current = true
    const running = runGuideBatches([['first'], ['obsolete']], [1, 2], (day, ids) => {
      seen.push([day, ids])
      return held.future
    }, () => current)
    expect(seen).toEqual([[1, ['first']], [2, ['first']]])
    current = false
    held.release(undefined)
    await running
    expect(seen).toEqual([[1, ['first']], [2, ['first']]])
  })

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
