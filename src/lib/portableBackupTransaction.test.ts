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

  it('rejects an unacknowledged no-op write and restores earlier exact bytes', () => {
    const storage = fixture()
    const set = storage.setItem
    storage.setItem = (key, value) => { if (key !== 'ratings') set(key, value) }
    expect(writePortableBackupSections(storage, sections)).toBe('rolled-back')
    expect([...storage.bytes]).toEqual([['prefs', '{ "theme" : "light" }'], ['sibling', 'never rewrite']])
  })

  it('restores a write that changed bytes and then threw', () => {
    const storage = fixture()
    const set = storage.setItem
    storage.setItem = (key, value) => {
      set(key, value)
      if (key === 'ratings') throw new Error('Refusal after mutation')
    }
    expect(writePortableBackupSections(storage, sections)).toBe('rolled-back')
    expect([...storage.bytes]).toEqual([['prefs', '{ "theme" : "light" }'], ['sibling', 'never rewrite']])
  })

  it('detects a later external value without overwriting it on rollback', () => {
    const storage = fixture()
    const set = storage.setItem
    storage.setItem = (key, value) => {
      set(key, value)
      if (key === 'offsets') storage.bytes.set('prefs', 'newer external bytes')
    }
    expect(writePortableBackupSections(storage, sections)).toBe('rollback-incomplete')
    expect(storage.getItem('prefs')).toBe('newer external bytes')
    expect(storage.getItem('ratings')).toBeNull()
    expect(storage.getItem('offsets')).toBeNull()
    expect(storage.getItem('sibling')).toBe('never rewrite')
  })

  it('reports an unacknowledged rollback removal instead of claiming recovery', () => {
    const storage = fixture(key => key === 'offsets')
    storage.removeItem = () => {}
    expect(writePortableBackupSections(storage, sections)).toBe('rollback-incomplete')
    expect(storage.getItem('ratings')).toBe('{"version":1}')
    expect(storage.getItem('prefs')).toBe('{ "theme" : "light" }')
  })

  it('refuses a pre-admitted raw receipt changed before transaction, even before an earlier section is written',()=>{
    const storage=fixture()
    storage.bytes.set('offsets','newer bytes')
    expect(writePortableBackupSections(storage,sections,{expected:new Map([['offsets','previous bytes']])})).toBe('rolled-back')
    expect(storage.getItem('prefs')).toBe('{ "theme" : "light" }')
    expect(storage.getItem('offsets')).toBe('newer bytes')
  })
  it('retires stale owner midtransaction, never performs a second write or rollback as that owner, and reports incomplete recovery',()=>{
    const storage=fixture()
    let admitted=true
    const actions:string[]=[]
    const set=storage.setItem,remove=storage.removeItem
    storage.setItem=(key,value)=>{
      actions.push('set:'+key)
      expect(admitted).toBe(true)
      set(key,value)
      if(key==='ratings')admitted=false
    }
    storage.removeItem=key=>{actions.push('remove:'+key);remove(key)}
    expect(writePortableBackupSections(storage,sections,{ownerCurrent:()=>admitted})).toBe('rollback-incomplete')
    // The previous owner may have durably written these sections. It has
    // lost permission to erase them, even if their bytes still match.
    expect(actions).toEqual(['set:prefs','set:ratings'])
    expect(storage.getItem('prefs')).toBe('{"theme":"dark"}')
    expect(storage.getItem('ratings')).toBe('{"version":1}')
    expect(storage.getItem('offsets')).toBeNull()
    expect(storage.getItem('sibling')).toBe('never rewrite')
  })

  it('refuses duplicate section identities before changing any bytes', () => {
    const storage = fixture()
    expect(writePortableBackupSections(storage, [['prefs', 1], ['prefs', 2]])).toBe('rolled-back')
    expect(storage.getItem('prefs')).toBe('{ "theme" : "light" }')
  })
})
