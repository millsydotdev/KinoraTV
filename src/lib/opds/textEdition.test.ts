import { describe, expect, it } from 'vitest'
import { opdsTextEditionKey } from './textEdition'

describe('scoped OPDS text edition identity', () => {
  it('retains same catalogue edition, separates same identifiers across catalogues, and leaves credentials out of persisted IDs', async () => {
    const href = 'https://cdn.example.test/read?publication=42'
    const a = await opdsTextEditionKey('https://library.example.test/opds/a', '1', href)
    expect(a).toMatch(/^opds-v2-[0-9a-f]{64}$/)
    expect(await opdsTextEditionKey('https://library.example.test/opds/a#feed', '1', href + '#start')).toBe(a)
    expect(await opdsTextEditionKey('https://library.example.test/opds/b', '1', href)).not.toBe(a)
    expect(await opdsTextEditionKey('https://library.example.test/opds/a', '1', href.replace('42', '43'))).not.toBe(a)
    await expect(opdsTextEditionKey('https://library.example.test/opds/a', '1', 'https://user:secret@library.example.test/book.txt')).rejects.toThrow('without credentials')
  })
})
