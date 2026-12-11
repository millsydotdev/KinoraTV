// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { newsUrl, parseNewsFeed } from './newsFeeds'

describe('news article ingestion', () => {
  it('accepts RSS article links, strips summary markup and excludes canonical duplicates', () => {
    const raw = `<rss version="2.0"><channel><title>Local Publisher</title>
      <item><title>Headline</title><link>/stories/first#feed</link><pubDate>Fri, 11 Dec 2026 12:30:00 GMT</pubDate>
      <description>&lt;p&gt;Safe &lt;strong&gt;summary&lt;/strong&gt;&lt;/p&gt;&lt;img src="https://example.test/pixel"&gt;&lt;script&gt;Not text&lt;/script&gt;</description></item>
      <item><title>Same URL</title><link>/stories/first#duplicate</link></item>
      <item><title>Unsafe</title><link>javascript:alert(1)</link></item>
    </channel></rss>`
    expect(parseNewsFeed(raw, 'https://publisher.test/feed')).toEqual({ title: 'Local Publisher', articles: [{
      title: 'Headline', url: 'https://publisher.test/stories/first', summary: 'Safe summary', publishedAt: '2026-12-11T12:30:00.000Z',
    }] })
  })

  it('reads Atom alternate links and gives an undated item no fictional time', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Daily</title>
      <entry><title>First</title><link rel="enclosure" href="/file.mp3"/><link rel="alternate" href="/first"/><summary>Short report.</summary></entry></feed>`
    expect(parseNewsFeed(xml, 'https://publisher.test/feed').articles).toEqual([
      { title: 'First', url: 'https://publisher.test/first', summary: 'Short report.' },
    ])
  })

  it('rejects landing pages, declarations, unsupported URLs, and embedded user credentials', () => {
    expect(() => parseNewsFeed('<html><body>Landing page</body></html>', 'https://publisher.test')).toThrow('did not return')
    expect(() => parseNewsFeed('<!DOCTYPE rss><rss/>', 'https://publisher.test')).toThrow('supported')
    expect(newsUrl('https://user:pass@publisher.test/feed')).toBeNull()
    expect(newsUrl('file:///tmp/feed')).toBeNull()
  })
})
