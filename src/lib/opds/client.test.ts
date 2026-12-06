// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchFeedXml, inNativeShell } from '../native'
import { fetchOpdsCatalogue } from './client'

vi.mock('../native', async (load) => ({
  ...(await load<typeof import('../native')>()),
  fetchFeedXml: vi.fn(),
  inNativeShell: vi.fn(),
}))

afterEach(() => vi.restoreAllMocks())

describe('OPDS feed client', () => {
  it('never fetches an OPDS catalogue from browser preview', async () => {
    vi.mocked(inNativeShell).mockReturnValue(false)
    const browserFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network disabled in test'))

    await expect(fetchOpdsCatalogue('https://books.example.test/opds'))
      .rejects.toThrow('guarded native feed service')
    expect(browserFetch).not.toHaveBeenCalled()
    expect(fetchFeedXml).not.toHaveBeenCalled()
  })

  it('uses the guarded native feed command in the desktop app', async () => {
    vi.mocked(inNativeShell).mockReturnValue(true)
    vi.mocked(fetchFeedXml).mockResolvedValue('<feed xmlns="http://www.w3.org/2005/Atom"><id>books</id><title>Books</title></feed>')

    const result = await fetchOpdsCatalogue('https://books.example.test/opds')

    expect(fetchFeedXml).toHaveBeenCalledWith('https://books.example.test/opds', expect.stringContaining('application/opds+json'))
    expect(result.title).toBe('Books')
  })

  it('refuses authenticated feeds until the native service supports credentials', async () => {
    vi.mocked(inNativeShell).mockReturnValue(true)
    const browserFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network disabled in test'))

    await expect(fetchOpdsCatalogue('https://books.example.test/opds', 'secret-token'))
      .rejects.toThrow('Authenticated OPDS catalogues are not supported')
    expect(browserFetch).not.toHaveBeenCalled()
    expect(fetchFeedXml).not.toHaveBeenCalled()
  })
})
