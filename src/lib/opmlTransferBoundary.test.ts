import { describe, expect, it } from 'vitest'
import { exportOpmlFeeds, OpmlFeedLimitError, parseOpmlFeeds } from './opml'

const feeds = (count: number) => Array.from({ length: count }, (_, index) => ({
  title: `Show ${index}`, feedUrl: `https://feeds.example.test/${index}.xml`,
}))

describe('OPML transfer boundaries', () => {
  it('preserves the 101st exported subscription', () => {
    const input = feeds(101)
    expect(parseOpmlFeeds(exportOpmlFeeds(input))).toEqual(input)
  })
  it('accepts the limit and rejects the entire oversized import', () => {
    expect(parseOpmlFeeds(exportOpmlFeeds(feeds(1000)))).toHaveLength(1000)
    expect(() => parseOpmlFeeds(exportOpmlFeeds(feeds(1001)))).toThrow(OpmlFeedLimitError)
  })
})
