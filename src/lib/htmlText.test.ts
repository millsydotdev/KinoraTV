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
})
