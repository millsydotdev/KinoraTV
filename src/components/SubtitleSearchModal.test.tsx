// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SubtitleSearchModal } from './SubtitleSearchModal'
import * as openSubtitles from '../lib/openSubtitles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/openSubtitles', () => ({
  searchOpenSubtitles: vi.fn(),
  downloadSubtitleText: vi.fn(),
  formatSubtitleLanguage: vi.fn((lang: string) => (lang === 'en' ? 'English' : lang.toUpperCase())),
}))

describe('SubtitleSearchModal', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    vi.clearAllMocks()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('renders nothing when open is false', async () => {
    await act(async () => {
      root.render(
        <SubtitleSearchModal
          open={false}
          onClose={() => {}}
          mediaTitle="Dune Part Two"
          onApplySubtitle={() => {}}
        />,
      )
    })

    expect(host.querySelector('.subtitle-modal-overlay')).toBeNull()
  })

  it('renders search input and title when open is true', async () => {
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValueOnce([])

    await act(async () => {
      root.render(
        <SubtitleSearchModal
          open={true}
          onClose={() => {}}
          mediaTitle="Dune Part Two"
          onApplySubtitle={() => {}}
        />,
      )
    })

    const title = host.querySelector('.subtitle-modal-title')
    expect(title?.textContent).toBe('Subtitles & Captions')

    const input = host.querySelector('.subtitle-input-query') as HTMLInputElement
    expect(input.value).toBe('Dune Part Two')
  })

  it('shows provider failures separately from a successful empty search', async () => {
    vi.mocked(openSubtitles.searchOpenSubtitles).mockRejectedValueOnce(new Error('OpenSubtitles rate limit reached.'))

    await act(async () => {
      root.render(<SubtitleSearchModal open onClose={() => {}} mediaTitle="Dune Part Two" onApplySubtitle={() => {}} />)
    })

    await act(async () => { await Promise.resolve() })
    expect(host.textContent).toContain('OpenSubtitles rate limit reached.')
    expect(host.textContent).not.toContain('No subtitle tracks found for this title and language.')
  })

  it('displays search results and invokes onApplySubtitle when Apply is clicked', async () => {
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValueOnce([
      {
        id: 'sub-1',
        fileName: 'Dune.Part.Two.2024.en.srt',
        language: 'en',
        format: 'srt',
        downloadCount: 1500,
        hearingImpaired: true,
        downloadUrl: 'https://dl.opensubtitles.org/subtitles/1.srt',
      },
    ])

    const srtContent = '1\n00:00:01,000 --> 00:00:04,000\nDesert power\n'
    vi.mocked(openSubtitles.downloadSubtitleText).mockResolvedValueOnce(srtContent)

    const handleApply = vi.fn()
    const handleClose = vi.fn()

    await act(async () => {
      root.render(
        <SubtitleSearchModal
          open={true}
          onClose={handleClose}
          mediaTitle="Dune Part Two"
          onApplySubtitle={handleApply}
        />,
      )
    })

    // Allow searchOpenSubtitles promise to resolve
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    const card = host.querySelector('.subtitle-card')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('Dune.Part.Two.2024.en.srt')
    expect(card?.textContent).toContain('SDH')

    const applyBtn = card?.querySelector('button') as HTMLButtonElement
    expect(applyBtn).not.toBeNull()

    await act(async () => {
      applyBtn.click()
    })

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(openSubtitles.downloadSubtitleText).toHaveBeenCalledWith(
      'https://dl.opensubtitles.org/subtitles/1.srt',
    )
    expect(handleApply).toHaveBeenCalledWith(
      expect.stringContaining('blob:'),
      expect.stringContaining('English (SRT, CC)'),
    )
    expect(handleClose).toHaveBeenCalled()
  })

  it('keeps a refused download open, revokes only the refused blob, and allows retry', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'refused', fileName: 'New title.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/refused.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValueOnce([result])
    vi.mocked(openSubtitles.downloadSubtitleText).mockResolvedValue('1\n00:00:01,000 --> 00:00:04,000\nReal cue\n')
    const apply = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    const close = vi.fn()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    try {
      await act(async () => { root.render(<SubtitleSearchModal open onClose={close} mediaTitle="New title" onApplySubtitle={apply} />) })
      const button = host.querySelector<HTMLButtonElement>('.subtitle-card button')!
      await act(async () => { button.click() })
      const refusedBlob = apply.mock.calls[0]![0]
      expect(close).not.toHaveBeenCalled()
      expect(host.querySelector('[role="dialog"]')).not.toBeNull()
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not apply the subtitle')
      expect(button.disabled).toBe(false)
      expect(revoke).toHaveBeenCalledTimes(1)
      expect(revoke).toHaveBeenCalledWith(refusedBlob)
      await act(async () => { button.click() })
      expect(close).toHaveBeenCalledTimes(1)
      expect(apply.mock.calls[1]![0]).not.toBe(refusedBlob)
      expect(revoke).toHaveBeenCalledTimes(1)
    } finally { revoke.mockRestore() }
  })

  it('keeps a refused local file open, revokes its blob, and can retry the same file', async () => {
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValueOnce([])
    const apply = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    const close = vi.fn()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    try {
      await act(async () => { root.render(<SubtitleSearchModal open onClose={close} mediaTitle="New title" onApplySubtitle={apply} />) })
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
      const file = new File(['WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nReal cue\n'], 'retry.vtt', { type: 'text/vtt' })
      const upload = async () => {
        Object.defineProperty(input, 'files', { configurable: true, value: [file] })
        await act(async () => {
          input.dispatchEvent(new Event('change', { bubbles: true }))
          await new Promise(resolve => setTimeout(resolve, 50))
        })
      }
      await upload()
      expect(apply).toHaveBeenCalledWith(expect.stringContaining('blob:'), 'Custom: retry')
      const refusedBlob = apply.mock.calls[0]![0]
      expect(close).not.toHaveBeenCalled()
      expect(host.querySelector('[role="dialog"]')).not.toBeNull()
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not apply the subtitle')
      expect(input.value).toBe('')
      expect(revoke).toHaveBeenCalledTimes(1)
      expect(revoke).toHaveBeenCalledWith(refusedBlob)
      await upload()
      expect(close).toHaveBeenCalledTimes(1)
      expect(apply.mock.calls[1]![0]).not.toBe(refusedBlob)
      expect(revoke).toHaveBeenCalledTimes(1)
    } finally { revoke.mockRestore() }
  })

  it('ignores an older search that resolves after a newer media title search', async () => {
    let resolveFirst!: (results: openSubtitles.SubtitleSearchResult[]) => void
    let resolveSecond!: (results: openSubtitles.SubtitleSearchResult[]) => void
    vi.mocked(openSubtitles.searchOpenSubtitles)
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveSecond = resolve }))
    const result = (id: string, fileName: string): openSubtitles.SubtitleSearchResult => ({
      id,
      fileName,
      language: 'en',
      format: 'srt',
      downloadCount: 1,
      hearingImpaired: false,
      downloadUrl: `https://dl.opensubtitles.org/${id}.srt`,
    })

    await act(async () => {
      root.render(<SubtitleSearchModal open onClose={() => {}} mediaTitle="First title" onApplySubtitle={() => {}} />)
    })
    await act(async () => {
      root.render(<SubtitleSearchModal open onClose={() => {}} mediaTitle="Second title" onApplySubtitle={() => {}} />)
    })
    await act(async () => { resolveSecond([result('new', 'Second title.srt')]) })
    await act(async () => { resolveFirst([result('old', 'First title.srt')]) })

    expect(host.querySelector('.subtitle-file-name')?.textContent).toBe('Second title.srt')
  })

  it('does not apply a subtitle download after the media changes', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'sub-stale',
      fileName: 'Old title.srt',
      language: 'en',
      format: 'srt',
      downloadCount: 1,
      hearingImpaired: false,
      downloadUrl: 'https://dl.opensubtitles.org/stale.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValue([result])
    let resolveDownload!: (text: string) => void
    vi.mocked(openSubtitles.downloadSubtitleText).mockReturnValueOnce(new Promise((resolve) => { resolveDownload = resolve }))
    const apply = vi.fn()
    const props = { open: true, onClose: () => {}, onApplySubtitle: apply }

    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaTitle="Old title" />) })
    await act(async () => { await Promise.resolve() })
    const applyButton = host.querySelector<HTMLButtonElement>('.subtitle-card button')!
    await act(async () => { applyButton.click() })
    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaTitle="New title" />) })
    await act(async () => { resolveDownload('1\n00:00:01,000 --> 00:00:02,000\nOld subtitle\n') })

    expect(apply).not.toHaveBeenCalled()
  })
  it('retires a pending application when a new search is submitted', async () => {
    const first: openSubtitles.SubtitleSearchResult = {
      id: 'old', fileName: 'Old.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/old.srt',
    }
    const next = { ...first, id: 'new', fileName: 'New.srt', downloadUrl: 'https://dl.opensubtitles.org/new.srt' }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValueOnce([first]).mockResolvedValueOnce([next])
    let finish!: (value: string) => void
    vi.mocked(openSubtitles.downloadSubtitleText)
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce('1\n00:00:01,000 --> 00:00:04,000\nNew cue\n')
    const apply = vi.fn()
    const close = vi.fn()
    await act(async () => { root.render(<SubtitleSearchModal open mediaTitle="Title" onClose={close} onApplySubtitle={apply} />) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    const input = host.querySelector<HTMLInputElement>('.subtitle-input-query')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Different title')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(vi.mocked(openSubtitles.searchOpenSubtitles).mock.calls[1]?.[0]).toBe('Different title')
    await act(async () => { finish('1\n00:00:01,000 --> 00:00:04,000\nOld cue\n') })
    expect(apply).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('retires a pending download when a different item has the same title', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'same', fileName: 'Track.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/track.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValue([result])
    let finish!: (value: string) => void
    vi.mocked(openSubtitles.downloadSubtitleText).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const apply = vi.fn()
    const close = vi.fn()
    const props = { open: true, mediaTitle: 'Same title', onClose: close, onApplySubtitle: apply }
    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaOwnerKey="profile-a:item-one" />) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaOwnerKey="profile-a:item-two" />) })
    await act(async () => { finish('1\n00:00:01,000 --> 00:00:04,000\nOld cue\n') })
    expect(apply).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('cancels application locally and allows retry without applying the late response', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'one', fileName: 'Track.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/track.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValue([result])
    let finish!: (value: string) => void
    vi.mocked(openSubtitles.downloadSubtitleText)
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce('1\n00:00:01,000 --> 00:00:04,000\nRetry cue\n')
    const apply = vi.fn()
    const close = vi.fn()
    await act(async () => { root.render(<SubtitleSearchModal open mediaTitle="Title" onClose={close} onApplySubtitle={apply} />) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Cancel subtitle application'))!.click()
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain('cancelled')
    await act(async () => { finish('1\n00:00:01,000 --> 00:00:04,000\nOld cue\n') })
    expect(apply).not.toHaveBeenCalled()
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('shows a download failure and permits retry without closing the dialog', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'quota', fileId: 42, fileName: 'Track.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/track.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValue([result])
    vi.mocked(openSubtitles.downloadSubtitleText)
      .mockRejectedValueOnce(new Error('OpenSubtitles subtitle download quota or rate limit reached (HTTP 429).'))
      .mockResolvedValueOnce('1\n00:00:01,000 --> 00:00:04,000\nRetry cue\n')
    const apply = vi.fn()
    const close = vi.fn()
    await act(async () => { root.render(<SubtitleSearchModal open mediaTitle="Title" onClose={close} onApplySubtitle={apply} />) })
    const button = host.querySelector<HTMLButtonElement>('.subtitle-card button')!
    await act(async () => { button.click() })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('quota or rate limit')
    expect(button.disabled).toBe(false)
    expect(close).not.toHaveBeenCalled()
    await act(async () => { button.click() })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('does not show a retired variant failure for the same item and title', async () => {
    const result: openSubtitles.SubtitleSearchResult = {
      id: 'variant', fileName: 'Track.srt', language: 'en', format: 'srt',
      downloadCount: 1, hearingImpaired: false, downloadUrl: 'https://dl.opensubtitles.org/track.srt',
    }
    vi.mocked(openSubtitles.searchOpenSubtitles).mockResolvedValue([result])
    let fail!: (error: Error) => void
    vi.mocked(openSubtitles.downloadSubtitleText).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const apply = vi.fn()
    const close = vi.fn()
    const props = { open: true, mediaTitle: 'Same title', onClose: close, onApplySubtitle: apply }
    const firstOwner = { ref: 'item-one', variant: 'first' }
    const nextOwner = { ref: 'item-one', variant: 'second' }
    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaOwnerKey={firstOwner} />) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.subtitle-card button')!.click() })
    await act(async () => { root.render(<SubtitleSearchModal {...props} mediaOwnerKey={nextOwner} />) })
    await act(async () => { fail(new Error('Old variant failure')) })
    expect(host.querySelector('[role="alert"]')?.textContent ?? '').not.toContain('Old variant failure')
    expect(apply).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

})
