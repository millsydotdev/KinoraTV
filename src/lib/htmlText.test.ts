// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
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
