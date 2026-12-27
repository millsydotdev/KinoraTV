// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { htmlToText, syndicatedSummaryText } from './htmlText'

describe('htmlToText', () => {
  it('parses nested markup, removes active content, and decodes entities once', () => {
    expect(htmlToText('<p>Outer <b>bold <i>text</i></b></p><script>secret()</script><p>&amp;lt;tag&amp;gt;</p>'))
      .toBe('Outer bold text&lt;tag&gt;')
  })

  it('preserves paragraph boundaries for book text', () => {
    expect(htmlToText('<section><p>First</p><p>Second <em>part</em></p></section>', true))
      .toBe('First\n\nSecond part')
  })

  it('omits unsupported embedded subtrees while keeping surrounding reader text', () => {
    const html = '<p>Visible chapter text.</p><svg><title>Hidden SVG</title><text>Hidden vector</text></svg><object><p>Object fallback</p></object><canvas>Canvas fallback</canvas>'
    const text = htmlToText(html)

    expect(text).toContain('Visible chapter text.')
    expect(text).not.toContain('Hidden SVG')
    expect(text).not.toContain('Hidden vector')
    expect(text).not.toContain('Object fallback')
    expect(text).not.toContain('Canvas fallback')
  })
})

describe('inert markup boundary', () => {
  it('does not invoke a document parser or append any untrusted node to the live document', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    const previous = document.body.innerHTML
    try {
      expect(htmlToText('<html><head><title>Metadata title</title><base href="https://no.invalid/"><link href="https://no.invalid/style.css" rel="stylesheet"></head><body><img src="https://no.invalid/track" onerror="window.test=1"><iframe src="https://no.invalid/frame">hidden</iframe><form><p>Form text</p></form><math><mtext>Invisible math</mtext></math><video><p>Media fallback</p></video><p>Readable</p></body></html>')).toBe('Readable')
      expect(parse).not.toHaveBeenCalled()
      expect(document.body.innerHTML).toBe(previous)
    } finally { parse.mockRestore() }
  })
})

describe('inert syndication text constructs', () => {
  it('keeps XHTML block boundaries and excludes active and foreign XML subtrees without flattening them', () => {
    const raw = '<summary xmlns="http://www.w3.org/2005/Atom" type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>First <b>visible</b> part</p><script>Hidden script</script><object><p>Hidden object</p></object><iframe>Hidden frame</iframe><foreign xmlns="urn:foreign"><p>Hidden foreign</p></foreign><p>Second &lt;example&gt; part</p></div></summary>'
    const node = new DOMParser().parseFromString(raw, 'text/xml').documentElement
    const previous = document.body.innerHTML
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    try {
      expect(syndicatedSummaryText(node, false, 'atom')).toBe('First visible part Second <example> part')
      expect(parse).not.toHaveBeenCalled()
      expect(document.body.innerHTML).toBe(previous)
    } finally { parse.mockRestore() }
  })

  it('retains ordinary leaf and encoded HTML, and accepts unqualified RSS markup only explicitly', () => {
    const parse = (raw: string) => new DOMParser().parseFromString(raw, 'text/xml').documentElement
    expect(syndicatedSummaryText(parse('<description>Plain &amp; readable</description>'))).toBe('Plain & readable')
    expect(syndicatedSummaryText(parse('<description>&lt;p&gt;First encoded&lt;/p&gt;&lt;script&gt;Hidden script&lt;/script&gt;&lt;p&gt;Second encoded&lt;/p&gt;</description>'))).toBe('First encoded Second encoded')
    const nested = parse('<description><p>First nested</p><object>Hidden object</object><f:p xmlns:f="urn:foreign">Hidden foreign</f:p><p>Second nested</p></description>')
    expect(syndicatedSummaryText(nested)).toBe('')
    expect(syndicatedSummaryText(nested, true)).toBe('First nested Second nested')
    const mixed = parse('<description><p>First nested</p>&lt;script&gt;Hidden encoded <!-- ignore -->script<foreign xmlns="urn:foreign">Hidden foreign</foreign> payload&lt;/script&gt;&lt;p&gt;Visible encoded middle&lt;/p&gt;<p>Second nested</p></description>')
    expect(syndicatedSummaryText(mixed, true)).toBe('First nested Visible encoded middle Second nested')
  })
})
