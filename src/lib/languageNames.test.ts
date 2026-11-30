import { describe, expect, it } from 'vitest'
import { languageName, trackLabel } from './languageNames'

describe('languageName', () => {
  it('names two-letter and three-letter ISO 639 codes', () => {
    expect(languageName('en')).toBe('English')
    expect(languageName('eng')).toBe('English')
    expect(languageName('fra')).toBe('French')
    expect(languageName('fre')).toBe('French')
    expect(languageName('ger')).toBe('German')
    expect(languageName('deu')).toBe('German')
  })

  it('keeps the region from a BCP 47 tag', () => {
    expect(languageName('en-GB')).toBe('British English')
    expect(languageName('pt-BR')).toBe('Brazilian Portuguese')
  })

  it('is case and whitespace tolerant', () => {
    expect(languageName('  ENG ')).toBe('English')
  })

  it('maps special codes to plain words', () => {
    expect(languageName('und')).toBe('Unknown language')
    expect(languageName('mul')).toBe('Multiple languages')
    expect(languageName('zxx')).toBe('No spoken language')
  })

  it('returns null for empty or unrecognisable input', () => {
    expect(languageName(null)).toBeNull()
    expect(languageName('')).toBeNull()
    expect(languageName('not a code')).toBeNull()
    expect(languageName('qqq')).toBeNull()
  })
})

describe('trackLabel', () => {
  it('prefers a real name from the stream', () => {
    expect(trackLabel({ id: 0, name: 'Director commentary', lang: 'eng' })).toBe('Director commentary')
  })

  it('replaces a name that is only the language code', () => {
    expect(trackLabel({ id: 0, name: 'eng', lang: 'eng' })).toBe('English')
    expect(trackLabel({ id: 1, name: 'FRA', lang: null })).toBe('French')
  })

  it('never misreads short descriptive names as languages', () => {
    expect(trackLabel({ id: 0, name: 'SDH', lang: 'eng' })).toBe('SDH')
    expect(trackLabel({ id: 0, name: 'Dub', lang: null })).toBe('Dub')
  })

  it('falls back to the language, then to a numbered track', () => {
    expect(trackLabel({ id: 0, name: '', lang: 'spa' })).toBe('Spanish')
    expect(trackLabel({ id: 2, name: undefined, lang: undefined })).toBe('Track 3')
    expect(trackLabel({ id: 0, name: '', lang: 'qqq' })).toBe('QQQ')
  })
})
