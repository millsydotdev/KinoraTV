import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LabPlaybackMark } from './labPlaybackMarks'

const playPath = 'M18.8906 12.846C18.5371 14.189 16.8667 15.138 13.5257 17.0361C10.296 18.8709 8.6812 19.7884 7.37983 19.4196C6.8418 19.2671 6.35159 18.9776 5.95624 18.5787C5 17.6139 5 15.7426 5 12C5 8.2574 5 6.3861 5.95624 5.42132C6.35159 5.02245 6.8418 4.73288 7.37983 4.58042C8.6812 4.21165 10.296 5.12907 13.5257 6.96393C16.8667 8.86197 18.5371 9.811 18.8906 11.154C19.0365 11.7084 19.0365 12.2916 18.8906 12.846Z'

describe('Lab playback mark source fixture', () => {
  it('renders the pinned Hugeicons Play geometry with the xl 20px size and renderer defaults', () => {
    const markup = renderToStaticMarkup(<LabPlaybackMark mark="play" />)
    expect(markup).toContain('viewBox="0 0 24 24"')
    expect(markup).toContain('width="20" height="20"')
    expect(markup).toContain('style="inline-size:20px;block-size:20px"')
    expect(markup).toContain('fill="none"')
    expect(markup).toContain('stroke="currentColor"')
    expect(markup).toContain('stroke-width="1.5"')
    expect(markup).toContain('stroke-linejoin="round"')
    expect(markup).not.toContain('stroke-linecap=')
    expect(markup).toContain(`d="${playPath}"`)
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toContain('focusable="false"')
  })

  it('keeps pause and record marks on their existing dimensions and stroke', () => {
    for (const mark of ['pause', 'record'] as const) {
      const markup = renderToStaticMarkup(<LabPlaybackMark mark={mark} />)
      expect(markup).toContain('width="22" height="22"')
      expect(markup).toContain('stroke-width="1.85"')
      expect(markup).toContain('stroke-linecap="round"')
    }
  })

})
