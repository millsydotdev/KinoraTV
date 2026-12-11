import { describe, expect, it } from 'vitest'
import { writePortableBackupSections } from './portableBackupTransaction'

function fixture(deny: (key: string, value: string | null) => boolean = () => false) {
  const bytes = new Map([['prefs', '{ "theme" : "light" }'], ['sibling', 'never rewrite']])
  const check = (key: string, value: string | null) => {
    if (deny(key, value)) throw new DOMException('Fixture write denied', 'QuotaExceededError')
  }
  return {
    bytes,
    getItem: (key: string) => bytes.get(key) ?? null,
    setItem: (key: string, value: string) => { check(key, value); bytes.set(key, value) },
    removeItem: (key: string) => { check(key, null); bytes.delete(key) },
  }
}

describe('portable backup section writes', () => {
  const sections = [['prefs', { theme: 'dark' }], ['ratings', { version: 1 }], ['offsets', { a: 2 }]] as const

  it('keeps original bytes and removes keys introduced by a failed attempt', () => {
    const storage = fixture((key) => key === 'offsets')
    expect(writePortableBackupSections(storage, sections)).toBe('rolled-back')
    expect([...storage.bytes]).toEqual([['prefs', '{ "theme" : "light" }'], ['sibling', 'never rewrite']])
  })

  it('reports incomplete recovery but continues restoring the other successful writes', () => {
    const storage = fixture((key, value) => key === 'offsets' || (key === 'ratings' && value === null))
    expect(writePortableBackupSections(storage, sections)).toBe('rollback-incomplete')
    expect(storage.getItem('ratings')).toBe('{"version":1}')
    expect(storage.getItem('prefs')).toBe('{ "theme" : "light" }')
    expect(storage.getItem('sibling')).toBe('never rewrite')
  })

  it('commits every selected section on a successful attempt', () => {
    const storage = fixture()
    expect(writePortableBackupSections(storage, sections)).toBe('saved')
    expect(sections.map(([key, value]) => storage.getItem(key) === JSON.stringify(value))).toEqual([true, true, true])
    expect(storage.getItem('sibling')).toBe('never rewrite')
  })
})
