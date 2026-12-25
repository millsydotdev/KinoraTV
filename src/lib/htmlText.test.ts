// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { htmlToText } from './htmlText'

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
