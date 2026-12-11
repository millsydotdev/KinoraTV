import { describe, expect, it } from 'vitest'
import { buildCollectionExport } from './collectionExport'

describe('collection export', () => {
  it('keeps the display order and excludes internal references and source URLs', () => {
    const items = [
      { title: 'Morning News', kind: 'channel', ref: 'channel:private-id', play: 'https://example.test/stream' },
      { title: 'Local Film', kind: 'movie', ref: 'movie:local:/test/local-film', href: 'file:///test/local-film' },
    ] as const
    const { filename, body } = buildCollectionExport('Evening Queue', items, 3)

    expect(filename).toBe('evening-queue.kinora-collection.json')
    expect(JSON.parse(body)).toEqual({
      format: 'kinora.collection',
      version: 1,
      name: 'Evening Queue',
      items: [{ title: 'Morning News', kind: 'channel' }, { title: 'Local Film', kind: 'movie' }],
      unavailableItemCount: 1,
    })
    expect(body).not.toMatch(/private-id|example\.test|\/test\/local-film/)
  })

  it('uses a safe fallback filename without changing the displayed name', () => {
    const { filename, body } = buildCollectionExport('映画', [], 0)
    expect(filename).toBe('kinora.kinora-collection.json')
    expect(JSON.parse(body)).toMatchObject({ name: '映画', items: [], unavailableItemCount: 0 })
  })
})
