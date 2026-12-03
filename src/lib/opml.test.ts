import { describe, expect, it } from 'vitest'
import { exportOpmlFeeds, parseOpmlFeeds } from './opml'

describe('OPML 2.0 parser and exporter', () => {
  it('parses valid http(s) podcast feeds, deduplicates, and rejects credentials or invalid schemes', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <body>
    <outline text="Tech &amp; Science" title="Tech &amp; Science" xmlUrl="https://feeds.example.com/tech.xml" />
    <outline text="Duplicate" xmlUrl="https://feeds.example.com/tech.xml" />
    <outline text="Bad Creds" xmlUrl="https://user:pass@feeds.example.com/private.xml" />
    <outline text="Bad Scheme" xmlUrl="javascript:alert(1)" />
    <outline text="History Hour" xmlUrl="http://feeds.example.org/history.rss" />
  </body>
</opml>`
    const parsed = parseOpmlFeeds(xml)
    expect(parsed).toEqual([
      { title: 'Tech & Science', feedUrl: 'https://feeds.example.com/tech.xml' },
      { title: 'History Hour', feedUrl: 'http://feeds.example.org/history.rss' },
    ])
  })

  it('refuses OPML documents with internal DTD or ENTITY declarations', () => {
    const malicious = `<?xml version="1.0"?>
<!DOCTYPE opml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<opml version="2.0"><body><outline text="Test" xmlUrl="https://feeds.example.com/a.xml" /></body></opml>`
    expect(parseOpmlFeeds(malicious)).toEqual([])
  })

  it('round-trips exported OPML cleanly', () => {
    const xml = exportOpmlFeeds([
      { title: 'Show "One" & Friends', feedUrl: 'https://feeds.example.com/one.xml' },
      { title: 'Show Two', feedUrl: 'https://feeds.example.com/two.xml' },
    ])
    const parsed = parseOpmlFeeds(xml)
    expect(parsed).toEqual([
      { title: 'Show "One" & Friends', feedUrl: 'https://feeds.example.com/one.xml' },
      { title: 'Show Two', feedUrl: 'https://feeds.example.com/two.xml' },
    ])
  })
})
