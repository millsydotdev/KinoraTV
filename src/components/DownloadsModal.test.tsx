// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadsModal } from './DownloadsModal'
import { BackgroundTaskProvider, BackgroundTaskTrigger } from './BackgroundTaskCenter'
import { ProfileProvider, useProfiles } from '../state/profiles'
import * as nativeModule from '../lib/native'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof nativeModule>()
  return {
    ...actual,
    inNativeShell: vi.fn(),
    getDownloads: vi.fn(),
    getDownloadStorageCapacity: vi.fn(),
    pauseDownload: vi.fn(),
    resumeDownload: vi.fn(),
    cancelDownload: vi.fn(),
    deleteDownload: vi.fn(),
  }
})

describe('DownloadsModal', () => {
  let root: Root
  let host: HTMLDivElement

  const mockItems: nativeModule.DownloadItem[] = [
    {
      id: 'dl-1',
      url: 'http://example.com/movie1.mp4',
      title: 'Interstellar',
      kind: 'movie',
      extension: 'mp4',
      artworkUrl: 'http://example.com/interstellar.jpg',
      status: 'downloading',
      downloadedBytes: 500_000_000,
      totalBytes: 2_000_000_000,
      speedBps: 2_500_000,
      etaSeconds: 600,
      errorMessage: null,
      filePath: '/tmp/dl-1/video.mp4',
      createdAt: 1000,
      completedAt: null,
    },
    {
      id: 'dl-2',
      url: 'http://example.com/movie2.mp4',
      title: 'Dune: Part Two',
      kind: 'movie',
      extension: 'mp4',
      artworkUrl: null,
      status: 'completed',
      downloadedBytes: 3_000_000_000,
      totalBytes: 3_000_000_000,
      speedBps: 0,
      etaSeconds: null,
      errorMessage: null,
      filePath: '/tmp/dl-2/video.mp4',
      createdAt: 1000,
      completedAt: 2000,
    },
    {
      id: 'dl-3',
      url: 'http://example.com/ep1.mkv',
      title: 'Severance S01E01',
      kind: 'episode',
      extension: 'mkv',
      artworkUrl: null,
      status: 'paused',
      downloadedBytes: 150_000_000,
      totalBytes: 1_000_000_000,
      speedBps: 0,
      etaSeconds: null,
      errorMessage: null,
      filePath: '/tmp/dl-3/video.mkv',
      createdAt: 1000,
      completedAt: null,
    },
  ]

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    vi.mocked(nativeModule.getDownloads).mockResolvedValue(mockItems)
    vi.mocked(nativeModule.getDownloadStorageCapacity).mockResolvedValue({ status: 'unsupported' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    vi.resetAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('projects checked download operations only to the starting profile and never publishes unsupported success', async () => {
    const profileKey = 'kinora.profiles.v1'
    const activeKey = 'kinora.active_profile.v1'
    const oldProfiles = localStorage.getItem(profileKey)
    const oldActive = localStorage.getItem(activeKey)
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    localStorage.setItem(profileKey, JSON.stringify([
      { id: 'default', name: 'Owned test', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'qa_guest', name: 'Guest test', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem(activeKey, 'default')
    const item = mockItems[0]!
    const paused = { ...item, status: 'paused' as const }
    const downloading = vi.mocked(nativeModule.getDownloads)
    downloading.mockResolvedValueOnce([item])
    let settlePause!: (value: nativeModule.DownloadItem) => void
    vi.mocked(nativeModule.pauseDownload).mockReturnValueOnce(new Promise(resolve => { settlePause = resolve }))
      .mockResolvedValueOnce(paused)
    function Surface() {
      const { activeProfile, switchProfile } = useProfiles()
      return <>
        <button id="open-guest" type="button" onClick={() => switchProfile('qa_guest')}>Guest</button>
        <button id="open-owner" type="button" onClick={() => switchProfile('default')}>Owner</button>
        <BackgroundTaskTrigger />
        <DownloadsModal key={activeProfile.id} open onClose={() => {}} />
      </>
    }
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    const task = (text: string) => [...host.querySelectorAll('.ds-task-item')].find(row => row.textContent?.includes(text))
    try {
      await act(async () => root.render(<ProfileProvider><BackgroundTaskProvider><Surface /></BackgroundTaskProvider></ProfileProvider>))
      await click('[aria-label="Pause Interstellar"]')
      await click('.ds-task-btn')
      const active = task('Pause download')
      expect(active?.textContent).toContain('Active')
      expect(active?.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)
      downloading.mockRejectedValueOnce(new Error('readback refused'))
      await act(async () => settlePause(paused))
      expect(task('Pause download')?.textContent).toContain('Not confirmed')
      expect(task('Pause download')?.textContent).not.toContain('Download paused.')
      const unconfirmed = 'Pause could not be confirmed. Check the download’s current status before trying again.'
      expect([...host.querySelectorAll('.downloads-modal [role="alert"]')].map((row) => row.textContent)).toContain(unconfirmed)
      // A refused readback makes the inventory unknown. Fenced controls
      // cannot issue a second mutation until the user checks the inventory.
      expect(host.querySelector('[aria-label="Pause Interstellar"]')?.getAttribute('aria-disabled')).toBe('true')
      expect(host.textContent).toContain('Showing last checked status; files and progress are not currently verified.')
      expect(host.textContent).toContain('Last recorded:')
      expect(host.textContent).not.toContain('ETA:')
      await click('[aria-label="Pause Interstellar"]')
      expect(vi.mocked(nativeModule.pauseDownload).mock.calls).toEqual([[item.id]])
      downloading.mockResolvedValueOnce([item])
      await click('[aria-label="Retry loading downloads"]')
      expect(host.querySelector('[aria-label="Pause Interstellar"]')?.getAttribute('aria-disabled')).toBe('false')
      downloading.mockResolvedValueOnce([paused])
      await click('[aria-label="Pause Interstellar"]')
      expect(task('Pause download')?.textContent).toContain('Download paused.')
      expect(host.querySelector('.downloads-modal')?.textContent).not.toContain(unconfirmed)
      await click('#open-guest')
      expect(host.querySelector('.ds-task-btn')).toBeNull()
      expect(task('Pause download')).toBeUndefined()
      await click('#open-owner')
      const trigger = host.querySelector<HTMLButtonElement>('.ds-task-btn')!
      if (trigger.getAttribute('aria-expanded') !== 'true') await click('.ds-task-btn')
      expect(task('Pause download')?.textContent).toContain('Download paused.')
      expect(vi.mocked(nativeModule.pauseDownload).mock.calls).toEqual([[item.id], [item.id]])
      const raw = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
        .filter(key => key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key))
        .map(key => localStorage.getItem(key)!)
      expect(raw).toHaveLength(2)
      const rows = raw.map(value => JSON.parse(value))
      expect(rows.map(row => row.status).sort()).toEqual(['completed', 'unconfirmed'])
      expect(rows.every(row => row.kind === 'download-pause' && row.profileId === 'default')).toBe(true)
      expect(raw.join('')).not.toContain(item.url)
      expect(raw.join('')).not.toContain(item.title)
    } finally {
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
      if (oldProfiles === null) localStorage.removeItem(profileKey)
      else localStorage.setItem(profileKey, oldProfiles)
      if (oldActive === null) localStorage.removeItem(activeKey)
      else localStorage.setItem(activeKey, oldActive)
    }
  })

  it('reconciles a rejected pause acknowledgement as paused when native readback proves the effect', async () => {
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    const item = { ...mockItems[0]!, status: 'downloading' as const }
    const paused = { ...item, status: 'paused' as const }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([item])
      .mockResolvedValueOnce([paused])
    vi.mocked(nativeModule.pauseDownload).mockRejectedValueOnce(new Error('synthetic checkpoint acknowledgement lost'))

    try {
      await act(async () => root.render(
        <ProfileProvider>
          <BackgroundTaskProvider>
            <BackgroundTaskTrigger />
            <DownloadsModal open onClose={() => {}} />
          </BackgroundTaskProvider>
        </ProfileProvider>,
      ))
      const pause = host.querySelector<HTMLButtonElement>('[aria-label="Pause Interstellar"]')!
      await act(async () => pause.click())
      await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })

      expect(host.querySelector('.download-status-badge')?.textContent).toBe('Paused')
      expect(host.querySelector('.downloads-modal [role="alert"]')).toBeNull()
      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskCenter = host.querySelector('.ds-task-pop')!
      expect(taskCenter.textContent).toContain('Pause download')
      expect(taskCenter.textContent).toContain('Download paused.')
      expect(taskCenter.textContent).not.toContain('Failed')
      expect(taskCenter.textContent).not.toContain('Could not pause this download.')
      expect(nativeModule.getDownloads).toHaveBeenCalledTimes(2)
      expect(nativeModule.pauseDownload).toHaveBeenCalledWith(item.id)
    } finally {
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('keeps a rejected pause acknowledgement unconfirmed when native readback is unavailable', async () => {
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    const item = { ...mockItems[0]!, status: 'downloading' as const }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([item])
      .mockRejectedValueOnce(new Error('synthetic inventory readback unavailable'))
    vi.mocked(nativeModule.pauseDownload).mockRejectedValueOnce(new Error('synthetic checkpoint acknowledgement lost'))

    try {
      await act(async () => root.render(
        <ProfileProvider>
          <BackgroundTaskProvider>
            <BackgroundTaskTrigger />
            <DownloadsModal open onClose={() => {}} />
          </BackgroundTaskProvider>
        </ProfileProvider>,
      ))
      const pause = host.querySelector<HTMLButtonElement>('[aria-label="Pause Interstellar"]')!
      await act(async () => pause.click())
      await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })

      const modalError = host.querySelector('.downloads-modal [role="alert"]')?.textContent
      expect(modalError).toContain('Pause could not be confirmed. Check the download’s current status before trying again.')
      expect(host.textContent).toContain('Showing last checked status; files and progress are not currently verified.')
      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskCenter = host.querySelector('.ds-task-pop')!
      expect(taskCenter.textContent).toContain('Not confirmed')
      expect(taskCenter.textContent).toContain('The download outcome could not be checked. Open Downloads to check its current state.')
      expect(taskCenter.textContent).not.toContain('Failed')
      expect(taskCenter.textContent).not.toContain('Done')
      expect(nativeModule.getDownloads).toHaveBeenCalledTimes(2)
      expect(nativeModule.pauseDownload).toHaveBeenCalledWith(item.id)
    } finally {
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('reports real free download space and does not mistake a failed probe for a full disk', async () => {
    vi.mocked(nativeModule.getDownloadStorageCapacity)
      .mockResolvedValueOnce({ status: 'available', availableBytes: 0, totalBytes: 1024 })
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'available', availableBytes: 2 * 1024 ** 3, totalBytes: 4 * 1024 ** 3 })
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const panel = host.querySelector<HTMLElement>('[aria-label="Download storage"]')!
    const refresh = panel.querySelector('button')!
    const state = panel.querySelector<HTMLElement>('[role="status"]')!
    expect(state.dataset.capacityStatus).toBe('available')
    expect(state.dataset.availableBytes).toBe('0')
    expect(state.dataset.totalBytes).toBe('1024')
    expect(panel.textContent).toContain('0 B available for downloads')
    expect(panel.textContent).toContain('Low storage space')
    expect(panel.textContent).toContain('Low space never automatically deletes saved downloads.')
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
    await act(async () => refresh.click())
    expect(state.dataset.capacityStatus).toBe('unavailable')
    expect(state.hasAttribute('data-available-bytes')).toBe(false)
    expect(state.hasAttribute('data-total-bytes')).toBe(false)
    expect(panel.textContent).toContain('Download space couldn’t be checked.')
    expect(panel.textContent).not.toContain('Low storage space')
    expect(host.textContent).toContain('Dune: Part Two')
    await act(async () => refresh.click())
    expect(state.dataset.capacityStatus).toBe('available')
    expect(state.dataset.availableBytes).toBe(String(2 * 1024 ** 3))
    expect(state.dataset.totalBytes).toBe(String(4 * 1024 ** 3))
    expect(panel.textContent).toContain('2.00 GB available for downloads')
    expect(panel.textContent).not.toContain('Low storage space')
  })

  it('shows unavailable platform support without offering a misleading refresh', async () => {
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const panel = host.querySelector<HTMLElement>('[aria-label="Download storage"]')!
    const state = panel.querySelector<HTMLElement>('[role="status"]')!
    expect(state.dataset.capacityStatus).toBe('unsupported')
    expect(state.hasAttribute('data-available-bytes')).toBe(false)
    expect(state.hasAttribute('data-total-bytes')).toBe(false)
    expect(panel.textContent).toContain('Space reporting isn’t supported')
    expect(panel.querySelector('button')).toBeNull()
    expect(host.textContent).toContain('Dune: Part Two')
  })

  it('bounds rendered rows while keeping full counts, reveals every page and focuses the first new title safely', async () => {
    const many = Array.from({length: 70}, (_, index) => ({
      ...mockItems[1]!, id: `fixture-page-${index}`, title: index === 69 ? 'Café Last' : `Saved item ${index}`,
      status: 'completed' as const, artworkUrl: null,
    }))
    vi.mocked(nativeModule.getDownloads).mockResolvedValue(many)
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const titleNodes=()=>[...host.querySelectorAll<HTMLElement>('.download-title')]
    const titleTexts=()=>titleNodes().map(node=>node.textContent?.trim())
    const more=()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.includes('Show more downloads'))
    expect(titleTexts()).toEqual(many.slice(0,32).map(item=>item.title))
    expect(host.textContent).toContain('All (70)')
    expect(host.textContent).toContain('Completed (70)')
    expect(host.textContent).toContain('Showing 32 of 70 downloads')
    await act(async()=>more()!.click())
    expect(titleTexts()).toEqual(many.slice(0,64).map(item=>item.title))
    expect(document.activeElement).toBe(titleNodes()[32])
    expect(host.textContent).toContain('Showing 64 of 70 downloads')
    await act(async()=>more()!.click())
    expect(titleTexts()).toEqual(many.map(item=>item.title))
    expect(document.activeElement).toBe(titleNodes()[64])
    expect(more()).toBeUndefined()
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
    const completed=[...host.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(tab=>tab.textContent?.includes('Completed'))!
    await act(async()=>completed.click())
    expect(titleTexts()).toEqual(many.slice(0,32).map(item=>item.title))
    const input=host.querySelector<HTMLInputElement>('input[type=search]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(input,'cafe last')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    expect(titleTexts()).toEqual(['Café Last'])
    expect(host.textContent).toContain('Completed (70)')
    expect(more()).toBeUndefined()
  })

  it('finds the exact downloaded title by accent-folded search in the chosen state tab', async () => {
    const movie = { ...mockItems[1]!, id: 'exact-movie', title: 'Café Atlas' }
    const score = { ...mockItems[0]!, id: 'similar-audio', title: 'Café Atlas Score', kind: 'audio', status: 'queued' as const }
    const other = Array.from({ length: 238 }, (_, index) => ({
      ...mockItems[index % mockItems.length]!,
      id: `fixture-${index}`,
      title: `Local title ${index}`,
      artworkUrl: null,
    }))
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([...other, movie, score])
    const onPlay = vi.fn()
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} onPlayItem={onPlay} />))
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!
    const write = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await write(' cafe atlas ')
    expect([...host.querySelectorAll('.download-title')].map((node) => node.textContent?.trim())).toEqual(['Café Atlas', 'Café Atlas Score'])
    expect(host.querySelector('[role="tab"]')?.textContent).toContain('All (240)')

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    await act(async () => tabs.find((tab) => tab.textContent?.includes('Queue'))?.click())
    expect(host.querySelector('.download-title')?.textContent?.trim()).toBe('Café Atlas Score')
    await act(async () => tabs.find((tab) => tab.textContent?.includes('Completed'))?.click())
    const movieRow = host.querySelector('.download-row')!
    expect(movieRow.querySelector('.download-title')?.textContent?.trim()).toBe('Café Atlas')
    const play = movieRow.querySelector<HTMLButtonElement>('button[title="Play offline stream"]')!
    expect(play.getAttribute('aria-describedby')).toBe(movieRow.querySelector('.download-title')?.id)
    await act(async () => play.click())
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(movie, 'kstream://localhost/downloads/exact-movie/video.mp4')
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()

    await write('nothing matches')
    expect(host.textContent).toContain('No downloads match that title')
    expect(host.textContent).not.toContain('No completed downloads yet')
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Clear download search"]')?.click())
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })

  it('preserves per-media fallback and distinguishes a genuinely empty state tab from no search match', async () => {
    const variants = ['movie', 'episode', 'audio', 'book'].map((kind) => ({
      ...mockItems[1]!, id: `saved-${kind}`, title: `Saved ${kind}`, kind, artworkUrl: null,
    }))
    vi.mocked(nativeModule.getDownloads).mockResolvedValue(variants)
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const iconNames = [...host.querySelectorAll('.download-row-media svg')].map((icon) => icon.getAttribute('class'))
    for (const [index, name] of ['movie', 'device-tv', 'headphones', 'book'].entries()) {
      expect(iconNames[index]).toContain(`tabler-icon-${name}`)
    }

    const query = host.querySelector<HTMLInputElement>('input[type="search"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(query, 'does not exist')
      query.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const queue = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.includes('Queue'))!
    await act(async () => queue.click())
    expect(host.textContent).toContain('No downloads waiting or needing a retry')
    expect(host.textContent).not.toContain('No downloads match that title')
  })

  it('does not expose offline video or audio playback controls in Kids Mode while preserving Reader', async () => {
    const saved = mockItems[1]!
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([
      saved,
      { ...saved, id: 'offline-audio', title: 'Saved audio', kind: 'audio' },
      { ...saved, id: 'offline-book', title: 'Saved book', kind: 'book' },
    ])
    const play = vi.fn()
    const openBook = vi.fn()
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} onPlayItem={play} onOpenBookItem={openBook} allowOfflineMediaPlayback={false} />))
    expect(host.querySelector('button[title="Play offline stream"]')).toBeNull()
    expect(host.textContent).toContain('Offline playback unavailable in Kids Mode')
    expect(host.querySelector('button[title="Open book in Kinora Reader"]')).not.toBeNull()
    expect(play).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not render when open is false', () => {
    act(() => {
      root.render(<DownloadsModal open={false} onClose={vi.fn()} />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('renders modal dialog and displays all downloads', async () => {
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    expect(host.querySelector('.downloads-modal')).not.toBeNull()
    expect(host.textContent).toContain('Downloads & Offline Playback')
    expect(host.textContent).toContain('Interstellar')
    expect(host.textContent).toContain('Dune: Part Two')
    expect(host.textContent).toContain('Severance S01E01')
    expect(host.textContent).toContain('Downloading')
    expect(host.textContent).toContain('Completed')
    expect(host.textContent).toContain('Paused')
  })

  it('uses the shared native dialog with an accessible name and description', async () => {
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    const dialog = host.querySelector('dialog.dialog.downloads-dialog[open]')
    // The local scroll layout must target only this real native Dialog and
    // retain the header/close outside the naturally sized scrolling body.
    const body = dialog?.querySelector(':scope > .dialog-body')
    expect(dialog?.querySelector(':scope > .dialog-head button[aria-label="Close"]')).not.toBeNull()
    expect(body?.querySelector(':scope > .downloads-modal > .downloads-capacity')).not.toBeNull()
    expect(body?.querySelector(':scope > .downloads-modal > .downloads-modal-body[role="tabpanel"]')).not.toBeNull()
    const titleId = dialog?.getAttribute('aria-labelledby')
    const descriptionId = dialog?.getAttribute('aria-describedby')

    expect(dialog).not.toBeNull()
    expect(titleId).toBeTruthy()
    expect(descriptionId).toBeTruthy()
    expect(document.getElementById(titleId as string)?.textContent).toContain(
      'Downloads & Offline Playback',
    )
    expect(document.getElementById(descriptionId as string)?.textContent).toContain(
      'Manage downloaded movies, episodes, audio, and books on this device',
    )
  })

  it('wraps Tab at both edges of the topmost downloads dialog', async () => {
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    const closeButton = host.querySelector('dialog button[aria-label="Close"]') as HTMLButtonElement
    const dialog = host.querySelector('dialog') as HTMLDialogElement
    const focusable = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    const lastFocusable = focusable[focusable.length - 1]
    expect(closeButton).not.toBeNull()
    expect(host.querySelectorAll('.downloads-tab')).toHaveLength(3)
    expect(lastFocusable?.getAttribute('aria-label')).toBe('Delete download Severance S01E01')

    closeButton.focus()
    const backwardTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      closeButton.dispatchEvent(backwardTab)
    })

    expect(backwardTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(lastFocusable)

    const forwardTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      lastFocusable?.dispatchEvent(forwardTab)
    })

    expect(forwardTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(closeButton)
  })

  it('filters items by Active and Completed tabs', async () => {
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    const tabs = host.querySelectorAll('.downloads-tab') as NodeListOf<HTMLButtonElement>
    expect(tabs).toHaveLength(3)

    // Click "Queue" tab
    await act(async () => {
      tabs[1]?.click()
    })

    expect(host.textContent).toContain('Interstellar')
    expect(host.textContent).toContain('Severance S01E01')
    expect(host.textContent).not.toContain('Dune: Part Two')

    // Click "Completed" tab
    await act(async () => {
      tabs[2]?.click()
    })

    expect(host.textContent).toContain('Dune: Part Two')
    expect(host.textContent).not.toContain('Interstellar')
    expect(host.textContent).not.toContain('Severance S01E01')
  })

  it('reports actual bytes and switches between unknown, known and completed transfer progress', async () => {
    vi.useFakeTimers()
    const transferring = mockItems[0]!
    const unknown = { ...transferring, totalBytes: 0, etaSeconds: null }
    const paused = { ...mockItems[2]!, totalBytes: 0 }
    const done = { ...transferring, status: 'completed' as const, downloadedBytes: transferring.totalBytes }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([unknown, paused])
      .mockResolvedValueOnce([transferring, paused])
      .mockResolvedValueOnce([done, paused])

    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const progress = () => host.querySelector('[role="progressbar"][aria-label="Download progress for Interstellar"]')
    expect(progress()?.hasAttribute('aria-valuenow')).toBe(false)
    expect(progress()?.getAttribute('aria-valuetext')).toContain('476.84 MB downloaded; total size unknown')
    expect(progress()?.querySelector('.download-progress-fill-indeterminate')).not.toBeNull()
    const pausedRow = [...host.querySelectorAll('.download-row')].find((row) => row.textContent?.includes('Severance S01E01'))
    expect(pausedRow?.textContent).toContain('143.05 MB downloaded · total size unknown')
    expect(pausedRow?.querySelector('[role="progressbar"]')).toBeNull()

    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(progress()?.getAttribute('aria-valuenow')).toBe('25')
    expect(progress()?.querySelector('.download-progress-fill-indeterminate')).toBeNull()

    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(progress()).toBeNull()
    expect(host.textContent).toContain('Ready for offline playback')
  })

  it('keeps a failed transfer in Queue with its error and Retry action', async () => {
    vi.useFakeTimers()
    const failed = { ...mockItems[0]!, status: 'failed' as const, errorMessage: 'Connection interrupted' }
    const cancelled = { ...mockItems[2]!, status: 'cancelled' as const, downloadedBytes: 0, totalBytes: 0, filePath: null }
    const resumed = { ...mockItems[0]!, status: 'downloading' as const }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([mockItems[0]!, mockItems[1]!, cancelled])
      .mockResolvedValueOnce([failed, mockItems[1]!, cancelled])
      .mockResolvedValueOnce([resumed, mockItems[1]!, cancelled])
    vi.mocked(nativeModule.resumeDownload).mockResolvedValueOnce(resumed)

    await act(async () => root.render(<DownloadsModal open={true} onClose={vi.fn()} />))
    const queue = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.includes('Queue'))!
    await act(async () => queue.click())
    expect(queue.textContent).toContain('Queue (1)')
    expect(host.textContent).toContain('Interstellar')
    expect(host.textContent).not.toContain('Severance S01E01')
    expect(host.textContent).not.toContain('Dune: Part Two')

    const controls = host.querySelector<HTMLButtonElement>('button[aria-label="Pause Interstellar"]')!
    controls.focus()
    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(queue.textContent).toContain('Queue (1)')
    expect(host.textContent).toContain('Connection interrupted')
    expect(host.textContent).toContain('476.84 MB saved on this device')
    expect(document.activeElement).toBe(controls)
    expect(controls.getAttribute('aria-label')).toBe('Retry download Interstellar')

    await act(async () => controls.click())
    expect(nativeModule.resumeDownload).toHaveBeenCalledWith('dl-1')
    expect(queue.getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).not.toContain('Connection interrupted')
    expect(controls.getAttribute('aria-label')).toBe('Pause Interstellar')
  })

  it.each([null, 'wrong-id', 'contradictory-status'])('withholds resume confirmation on an uncorrelated action receipt (%s) even if the list later reports queued', async (receipt) => {
    const paused=mockItems[2]!
    const queued={...paused,status:'queued' as const}
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([paused]).mockResolvedValueOnce([queued])
    vi.mocked(nativeModule.resumeDownload).mockResolvedValueOnce(receipt===null?null:receipt==='contradictory-status'?{...queued,status:'paused'}:{...queued,id:receipt})
    await act(async()=>root.render(<BackgroundTaskProvider><DownloadsModal open={true} onClose={vi.fn()}/><BackgroundTaskTrigger/></BackgroundTaskProvider>))
    await act(async()=>host.querySelector<HTMLButtonElement>('button[title="Resume download"]')!.click())
    expect(nativeModule.resumeDownload).toHaveBeenCalledWith(paused.id)
    expect(host.textContent).toContain('Resume could not be confirmed. Check the download’s current status before trying again.')
    await act(async()=>host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    expect(host.querySelector('.ds-task-pop')?.textContent).toContain('Resume download')
    expect(host.querySelector('.ds-task-pop')?.textContent).not.toContain('Done')
  })

  it('withholds pause confirmation when the exact direct action reports completion but the current list reports paused', async()=>{
    const running=mockItems[0]!
    const paused={...running,status:'paused' as const}
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([running]).mockResolvedValueOnce([paused])
    vi.mocked(nativeModule.pauseDownload).mockResolvedValueOnce({...running,status:'completed'})
    await act(async()=>root.render(<BackgroundTaskProvider><DownloadsModal open={true} onClose={vi.fn()}/><BackgroundTaskTrigger/></BackgroundTaskProvider>))
    await act(async()=>host.querySelector<HTMLButtonElement>('button[title="Pause download"]')!.click())
    expect(nativeModule.pauseDownload).toHaveBeenCalledWith(running.id)
    expect(host.textContent).toContain('Pause could not be confirmed. Check the download’s current status before trying again.')
    await act(async()=>host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    expect(host.querySelector('.ds-task-pop')?.textContent).toContain('Pause download')
    expect(host.querySelector('.ds-task-pop')?.textContent).not.toContain('Done')
  })

  it('triggers pause and resume operations', async () => {
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    // Pause Interstellar
    const pauseBtn = host.querySelector('button[title="Pause download"]') as HTMLButtonElement
    expect(pauseBtn).not.toBeNull()

    await act(async () => {
      pauseBtn.click()
    })

    expect(nativeModule.pauseDownload).toHaveBeenCalledWith('dl-1')

    // Resume Severance
    const resumeBtn = host.querySelector('button[title="Resume download"]') as HTMLButtonElement
    expect(resumeBtn).not.toBeNull()

    await act(async () => {
      resumeBtn.click()
    })

    expect(nativeModule.resumeDownload).toHaveBeenCalledWith('dl-3')
  })

  it('keeps one action per download pending without blocking other rows', async () => {
    let resolvePause!: (item: nativeModule.DownloadItem) => void
    const paused = { ...mockItems[0]!, status: 'paused' as const }
    vi.mocked(nativeModule.pauseDownload).mockImplementationOnce(() =>
      new Promise((resolve) => { resolvePause = resolve }),
    )
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })
    const pause = host.querySelector<HTMLButtonElement>('button[aria-label="Pause Interstellar"]')!
    const cancel = host.querySelector<HTMLButtonElement>('button[aria-label="Cancel Interstellar"]')!
    const other = host.querySelector<HTMLButtonElement>('button[aria-label="Delete download Dune: Part Two"]')!
    await act(async () => {
      pause.focus()
      pause.click()
      pause.click()
      cancel.click()
    })
    expect(nativeModule.pauseDownload).toHaveBeenCalledTimes(1)
    expect(nativeModule.cancelDownload).not.toHaveBeenCalled()
    expect(pause.getAttribute('aria-disabled')).toBe('true')
    expect(cancel.getAttribute('aria-disabled')).toBe('true')
    expect(other.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(pause)
    expect(host.textContent).toContain('Pausing')

    await act(async () => other.click())
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
    const confirmDelete = host.querySelector<HTMLButtonElement>('.download-confirmation .btn-danger')!
    await act(async () => confirmDelete.click())
    expect(nativeModule.deleteDownload).toHaveBeenCalledWith('dl-2')
    pause.focus()
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([paused, ...mockItems.slice(1)])
    await act(async () => resolvePause(paused))
    expect(host.textContent).not.toContain('Pausing')
    const resume = host.querySelector('button[aria-label="Resume download Interstellar"]')
    expect(resume?.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(resume)
  })

  it('lets a successful background refresh clear a superseded initial loading state', async () => {
    vi.useFakeTimers()
    let resolveOlder!: (items: nativeModule.DownloadItem[]) => void
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce(mockItems)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOlder = resolve }))
      .mockResolvedValueOnce([])
    const onClose = vi.fn()
    await act(async () => root.render(<DownloadsModal open={true} onClose={onClose} />))
    await act(async () => root.render(<DownloadsModal open={false} onClose={onClose} />))
    await act(async () => root.render(<DownloadsModal open={true} onClose={onClose} />))
    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(host.textContent).not.toContain('Loading downloads')
    expect(host.textContent).toContain('No downloads saved on this device')
    await act(async () => resolveOlder(mockItems))
    expect(host.textContent).toContain('No downloads saved on this device')
  })

  it('offers Retry for failed downloads and refreshes after resume', async () => {
    const failed = { ...mockItems[0]!, status: 'failed' as const, errorMessage: 'Fixture connection failure' }
    const resumed = { ...failed, status: 'downloading' as const, errorMessage: null }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([failed])
      .mockResolvedValueOnce([resumed])
    vi.mocked(nativeModule.resumeDownload).mockResolvedValueOnce(resumed)

    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    const retry = host.querySelector<HTMLButtonElement>('button[aria-label="Retry download Interstellar"]')
    expect(retry).not.toBeNull()
    expect(host.textContent).toContain('Fixture connection failure')
    expect(host.textContent).toContain('476.84 MB saved on this device')

    await act(async () => retry!.click())

    expect(nativeModule.resumeDownload).toHaveBeenCalledWith('dl-1')
    expect(host.textContent).toContain('Downloading')
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows operation failure and keeps the last loaded download row', async () => {
    vi.mocked(nativeModule.pauseDownload).mockRejectedValueOnce(new Error('/private/downloads/video.mp4 failed'))

    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    const pause = host.querySelector<HTMLButtonElement>('button[aria-label="Pause Interstellar"]')
    expect(pause).not.toBeNull()
    await act(async () => pause!.click())

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not update this download')
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain('/private/downloads')
    expect(host.textContent).toContain('Interstellar')
  })

  it('ignores an older poll result after a newer operation refresh', async () => {
    vi.useFakeTimers()
    const paused = { ...mockItems[0]!, status: 'paused' as const }
    const latestItems = [paused, mockItems[1]!, mockItems[2]!]
    let resolvePoll!: (items: nativeModule.DownloadItem[]) => void
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce(mockItems)
      .mockImplementationOnce(() => new Promise((resolve) => { resolvePoll = resolve }))
      .mockResolvedValueOnce(latestItems)
    vi.mocked(nativeModule.pauseDownload).mockResolvedValueOnce(paused)

    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })

    const pause = host.querySelector<HTMLButtonElement>('button[aria-label="Pause Interstellar"]')
    await act(async () => pause!.click())
    const interstellar = [...host.querySelectorAll<HTMLElement>('.download-row')]
      .find((row) => row.textContent?.includes('Interstellar'))
    expect(interstellar?.querySelector('.download-status-badge')?.textContent).toBe('Paused')

    await act(async () => resolvePoll(mockItems))

    expect(interstellar?.querySelector('.download-status-badge')?.textContent).toBe('Paused')
  })

  it('keeps the original file on Escape or Keep, and deletes it only after explicit confirmation', async () => {
    const onClose = vi.fn()
    await act(async () => root.render(<DownloadsModal open onClose={onClose} />))
    const opener = host.querySelector<HTMLButtonElement>('[aria-label="Delete download Dune: Part Two"]')!
    const readConfirm = () => host.querySelector<HTMLElement>('.download-confirmation')
    await act(async () => opener.click())
    const safe = readConfirm()?.querySelector<HTMLButtonElement>('.btn-secondary')
    expect(safe?.textContent).toContain('Keep download')
    expect(document.activeElement).toBe(safe)
    expect(readConfirm()?.textContent).toContain('Delete saved file')
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { safe?.dispatchEvent(escape) })
    expect(escape.defaultPrevented).toBe(true)
    expect(readConfirm()).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(onClose).not.toHaveBeenCalled()
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()

    await act(async () => opener.click())
    await act(async () => { readConfirm()?.querySelector<HTMLButtonElement>('.btn-secondary')?.click() })
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(opener)

    await act(async () => opener.click())
    await act(async () => { readConfirm()?.querySelector<HTMLButtonElement>('.btn-danger')?.click() })
    expect(nativeModule.deleteDownload).toHaveBeenCalledExactlyOnceWith('dl-2')
    expect(document.activeElement).toBe(host.querySelector('[role="tab"][aria-selected="true"]'))
  })

  it('offers a distinct confirmation before cancelling and discarding partial data', async () => {
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    const opener = host.querySelector<HTMLButtonElement>('[aria-label="Cancel Interstellar"]')!
    await act(async () => opener.click())
    const confirm = host.querySelector<HTMLElement>('.download-confirmation')!
    expect(confirm.textContent).toContain('discard any saved progress')
    expect(confirm.textContent).toContain('Select Pause instead')
    expect(nativeModule.cancelDownload).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(confirm.querySelector('.btn-secondary'))
    await act(async () => { confirm.querySelector<HTMLButtonElement>('.btn-danger')?.click() })
    expect(nativeModule.cancelDownload).toHaveBeenCalledExactlyOnceWith('dl-1')
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
  })

  it('shows an unconfirmed Cancel inline until a deliberate action reads back confirmed cancellation', async () => {
    const current = mockItems[0]!
    const cancelled = { ...current, status: 'cancelled' as const, downloadedBytes: 0, totalBytes: 0, filePath: null }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce(mockItems)
      .mockResolvedValueOnce(mockItems)
      .mockResolvedValueOnce([cancelled, ...mockItems.slice(1)])
    vi.mocked(nativeModule.cancelDownload).mockResolvedValue(undefined)
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    const request = '[aria-label="Cancel Interstellar"]'
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    await click(request)
    await click('.download-confirmation .btn-secondary')
    expect(nativeModule.cancelDownload).not.toHaveBeenCalled()
    await click(request)
    await click('.download-confirmation .btn-danger')
    expect(nativeModule.cancelDownload).toHaveBeenCalledExactlyOnceWith(current.id)
    expect(host.querySelector('.downloads-load-error[role="alert"]')?.textContent)
      .toContain('Cancellation could not be confirmed. Check the download’s current status before trying again.')
    expect(host.querySelector('[aria-label="Download progress for Interstellar"]')?.getAttribute('aria-valuenow')).toBe('25')
    expect(host.textContent).not.toContain('Cancelled')
    await click(request)
    await click('.download-confirmation .btn-danger')
    expect(nativeModule.cancelDownload).toHaveBeenCalledTimes(2)
    expect(host.querySelector('.downloads-load-error[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Cancelled')
    expect(host.querySelector('[aria-label="Download progress for Interstellar"]')).toBeNull()
    expect(host.textContent).toContain('Dune: Part Two')
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
  })

  it('does not confirm cancelled status with retained progress; offers explicit cleanup retry', async () => {
    const current = mockItems[0]!
    const pending = { ...current, status: 'cancelled' as const, speedBps: 0, etaSeconds: null,
      errorMessage: 'Cancellation cleanup is pending. Saved progress may remain; retry cleanup.' }
    const cleaned = { ...pending, downloadedBytes: 0, totalBytes: 0, filePath: null, errorMessage: null }
    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([current, mockItems[1]!])
      .mockResolvedValueOnce([pending, mockItems[1]!])
      .mockResolvedValueOnce([cleaned, mockItems[1]!])
    vi.mocked(nativeModule.cancelDownload).mockResolvedValue(undefined)
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    await click('[aria-label="Cancel Interstellar"]')
    await click('.download-confirmation .btn-danger')
    expect(host.textContent).toContain('Cleanup pending')
    expect(host.textContent).toContain('Cleanup not confirmed. Last recorded progress:')
    expect(host.textContent).toContain('Cancellation cleanup is not confirmed.')
    expect(host.textContent).toContain('Dune: Part Two')
    expect(host.querySelector('[aria-label="Resume download Interstellar"]')).toBeNull()
    const queue = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent?.includes('Queue'))!
    await act(async () => queue.click())
    expect(host.textContent).toContain('Interstellar')
    await click('[aria-label="Retry cleanup Interstellar"]')
    await click('.download-confirmation .btn-secondary')
    expect(nativeModule.cancelDownload).toHaveBeenCalledTimes(1)
    await click('[aria-label="Retry cleanup Interstellar"]')
    await click('.download-confirmation .btn-danger')
    expect(nativeModule.cancelDownload).toHaveBeenCalledTimes(2)
    expect(host.textContent).not.toContain('Interstellar')
    expect(host.textContent).toContain('No downloads waiting')
    expect(nativeModule.resumeDownload).not.toHaveBeenCalled()
    expect(nativeModule.deleteDownload).not.toHaveBeenCalled()
  })

  it('shows removal pending rather than confirmed cancellation and allows only Delete retry', async () => {
    const pending = { ...mockItems[1]!, status: 'cancelled' as const, downloadedBytes: 0, totalBytes: 0, filePath: null,
      errorMessage: 'Download removal is pending. Saved data may remain; retry Delete.' }
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([pending]).mockResolvedValueOnce([])
    vi.mocked(nativeModule.deleteDownload).mockResolvedValue(undefined)
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    expect(host.textContent).toContain('Removal pending')
    expect(host.querySelector('[aria-label="Retry cleanup Dune: Part Two"]')).toBeNull()
    expect(host.querySelector('[aria-label="Resume download Dune: Part Two"]')).toBeNull()
    const retryRemoval = host.querySelector<HTMLButtonElement>('[aria-label="Retry removal Dune: Part Two"]')!
    expect(retryRemoval.textContent).toContain('Retry removal')
    expect(host.textContent).toContain('Saved data may remain; select Retry removal.')
    await act(async () => retryRemoval.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.download-confirmation .btn-danger')!.click())
    expect(nativeModule.deleteDownload).toHaveBeenCalledExactlyOnceWith(pending.id)
    expect(host.textContent).not.toContain('Dune: Part Two')
  })

  it('reports unsupported browser downloads instead of inventing an empty saved queue', async () => {
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(false)
    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    expect(host.textContent).toContain('Downloads require the Kinora desktop app')
    expect(host.textContent).not.toContain('No downloads saved on this device')
    expect(host.textContent).not.toContain('All (0)')
    expect(nativeModule.getDownloads).not.toHaveBeenCalled()
    expect(nativeModule.getDownloadStorageCapacity).not.toHaveBeenCalled()
  })

  it('keeps Downloads open and offers Retry when the native probe confirms a missing movie', async () => {
    const completed = mockItems[1]!
    const failed = { ...completed, status: 'failed' as const, errorMessage: 'The saved download is missing or incomplete.' }
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([completed]).mockResolvedValueOnce([failed])
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response)
    const onPlay = vi.fn()
    await act(async () => root.render(<DownloadsModal open={true} onClose={vi.fn()} onPlayItem={onPlay} />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Play offline stream"]')!.click())
    expect(onPlay).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledWith('kstream://localhost/downloads/dl-2/video.mp4', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Choose Retry')
    expect(host.querySelector('button[aria-label="Retry download Dune: Part Two"]')).not.toBeNull()
  })

  it('keeps a completed book intact when its offline probe is inconclusive', async () => {
    const book = { ...mockItems[1]!, kind: 'book', extension: 'epub', title: 'Saved book' }
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([book])
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Storage unavailable'))
    const openReader = vi.fn()
    await act(async () => root.render(<DownloadsModal open={true} onClose={vi.fn()} onOpenBookItem={openReader} />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Open book in Kinora Reader"]')!.click())
    expect(openReader).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Check that your download storage is connected')
    expect(host.querySelector('.download-status-badge')?.textContent).toBe('Completed')
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Open book in Kinora Reader"]')!.click())
    expect(openReader).toHaveBeenCalledWith(book)
  })

  it('does not navigate when an earlier saved-file probe finishes after closing Downloads', async () => {
    let resolveProbe!: (result: Response) => void
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { resolveProbe = resolve }))
    const onClose = vi.fn()
    const onPlay = vi.fn()
    await act(async () => root.render(<DownloadsModal open={true} onClose={onClose} onPlayItem={onPlay} />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Play offline stream"]')!.click())
    expect(host.textContent).toContain('Checking file')
    await act(async () => root.render(<DownloadsModal open={false} onClose={onClose} onPlayItem={onPlay} />))
    await act(async () => resolveProbe({ ok: true } as Response))
    expect(onPlay).not.toHaveBeenCalled()
    await act(async () => root.render(<DownloadsModal open={true} onClose={onClose} onPlayItem={onPlay} />))
    expect(host.textContent).not.toContain('Checking file')
  })

  it('cannot navigate the next profile when an earlier profile’s probe finishes late', async () => {
    let resolveProbe!: (result: Response) => void
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { resolveProbe = resolve }))
    const oldPlay = vi.fn()
    const newPlay = vi.fn()
    const close = vi.fn()
    await act(async () => root.render(<DownloadsModal key="profile-a" open onClose={close} onPlayItem={oldPlay} />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Play offline stream"]')!.click())
    await act(async () => root.render(<DownloadsModal key="profile-b" open onClose={close} onPlayItem={newPlay} />))
    await act(async () => resolveProbe({ ok: true } as Response))
    expect(oldPlay).not.toHaveBeenCalled()
    expect(newPlay).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('Checking file')
  })

  it('triggers onPlayItem with offline stream URI on completed item click', async () => {
    const onPlay = vi.fn()
    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} onPlayItem={onPlay} />)
    })

    const playBtn = host.querySelector('button[title="Play offline stream"]') as HTMLButtonElement
    expect(playBtn).not.toBeNull()

    await act(async () => {
      playBtn.click()
    })

    expect(onPlay).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'dl-2', title: 'Dune: Part Two' }),
      'kstream://localhost/downloads/dl-2/video.mp4'
    )
  })

  it('routes a completed book download to the reader instead of video playback', async () => {
    const book = { ...mockItems[1]!, id: 'book-1', title: 'The Fixture Book', kind: 'book' as const, extension: 'epub' }
    const onOpenBookItem = vi.fn()
    const onPlay = vi.fn()
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([book])
    await act(async () => {
      root.render(<DownloadsModal open onClose={vi.fn()} onPlayItem={onPlay} onOpenBookItem={onOpenBookItem} />)
    })

    const openBook = host.querySelector<HTMLButtonElement>('button[title="Open book in Kinora Reader"]')!
    expect(openBook.textContent).toContain('Open book')
    expect(host.querySelector('button[title="Play offline stream"]')).toBeNull()
    await act(async () => openBook.click())

    expect(onOpenBookItem).toHaveBeenCalledWith(expect.objectContaining({ id: 'book-1', kind: 'book' }))
    expect(onPlay).not.toHaveBeenCalled()
  })

  it('renders empty state when no items match', async () => {
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([])

    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })

    expect(host.textContent).toContain('No downloads saved on this device')
  })

  it('shows a pending and failed downloads read, then recovers on retry', async () => {
    let rejectLoad!: (reason: Error) => void
    vi.mocked(nativeModule.getDownloads).mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectLoad = reject
    }))

    await act(async () => {
      root.render(<DownloadsModal open={true} onClose={vi.fn()} />)
    })
    expect(host.textContent).toContain('Loading downloads...')
    expect(host.textContent).not.toContain('No downloads saved on this device')
    expect(nativeModule.getDownloads).toHaveBeenCalledWith(true)

    await act(async () => rejectLoad(new Error('Synthetic downloads read failure')))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load downloads')
    expect(host.textContent).toContain('saved inventory is unknown')
    expect(host.textContent).not.toContain('All (0)')
    expect(host.textContent).not.toContain('No downloads saved on this device')

    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([mockItems[1]!])
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Retry loading downloads"]')!.click()
    })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Dune: Part Two')
  })

  it('shows a fallback reason when a failed download has no errorMessage', async () => {
    const failedWithoutMessage = { ...mockItems[0]!, status: 'failed' as const, errorMessage: null }
    vi.mocked(nativeModule.getDownloads).mockResolvedValueOnce([failedWithoutMessage])

    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))

    expect(host.querySelector('.download-status-badge')?.textContent).toBe('Failed')
    expect(host.textContent).toContain('Download failed. Select Retry to try again.')
    expect(host.querySelector('button[aria-label="Retry download Interstellar"]')).not.toBeNull()
  })

  it('reports failed retries honestly and recovers when a subsequent retry succeeds', async () => {
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    const failed = { ...mockItems[0]!, status: 'failed' as const, errorMessage: 'Connection interrupted' }
    const started = { ...failed, status: 'downloading' as const, errorMessage: null }
    const failedAgain = { ...failed, status: 'failed' as const, errorMessage: 'HTTP 404 Not Found' }
    let settleRetry!: (item: nativeModule.DownloadItem) => void

    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([failed])
      .mockResolvedValueOnce([failedAgain])
      .mockResolvedValueOnce([started])
    vi.mocked(nativeModule.resumeDownload)
      .mockImplementationOnce(() => new Promise((resolve) => { settleRetry = resolve }))
      .mockResolvedValueOnce(started)

    try {
      await act(async () => root.render(
        <BackgroundTaskProvider>
          <DownloadsModal open onClose={vi.fn()} />
          <BackgroundTaskTrigger />
        </BackgroundTaskProvider>,
      ))

      const retryBtn = () => host.querySelector<HTMLButtonElement>('button[aria-label="Retry download Interstellar"]')!
      await act(async () => retryBtn().click())

      expect(host.querySelector('.download-status-badge')?.textContent).toBe('Retrying')
      expect(retryBtn().getAttribute('aria-disabled')).toBe('true')

      await act(async () => settleRetry(started))

      expect(host.querySelector('.download-status-badge')?.textContent).toBe('Failed')
      expect(host.querySelector('[role="alert"]')?.textContent).toBe('Retry failed: HTTP 404 Not Found')
      expect(host.textContent).toContain('HTTP 404 Not Found')
      expect(retryBtn().getAttribute('aria-disabled')).toBe('false')

      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskPop = host.querySelector('.ds-task-pop')!
      expect(taskPop.textContent).toContain('Failed')
      expect(taskPop.textContent).toContain('Could not retry this download.')
      expect(taskPop.textContent).not.toContain('Not confirmed')
      expect(taskPop.textContent).not.toContain('HTTP 404 Not Found')

      await act(async () => retryBtn().click())

      expect(host.querySelector('[role="alert"]')).toBeNull()
      expect(host.querySelector('.download-status-badge')?.textContent).toBe('Downloading')
      expect(taskPop.textContent).toContain('Download in progress.')
    } finally {
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('surfaces IngestError retry failures without leaking raw non-IngestError paths', async () => {
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    const failed = { ...mockItems[0]!, status: 'failed' as const, errorMessage: 'Connection interrupted' }
    vi.mocked(nativeModule.getDownloads).mockResolvedValue([failed])
    vi.mocked(nativeModule.resumeDownload)
      .mockRejectedValueOnce(new nativeModule.IngestError('network', 'Could not reach the source.'))
      .mockRejectedValueOnce(new Error('/secret/path/file.mp4 failed'))

    try {
      await act(async () => root.render(
        <BackgroundTaskProvider>
          <DownloadsModal open onClose={vi.fn()} />
          <BackgroundTaskTrigger />
        </BackgroundTaskProvider>,
      ))

      const retryBtn = () => host.querySelector<HTMLButtonElement>('button[aria-label="Retry download Interstellar"]')!
      await act(async () => retryBtn().click())
      expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not reach the source.')

      await act(async () => retryBtn().click())
      const alertText = host.querySelector('[role="alert"]')?.textContent
      expect(alertText).toBe('Could not retry this download. Check its status and try again.')
      expect(alertText).not.toContain('/secret/path')
    } finally {
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('shows loading state without false empty state when retrying a failed load with cached rows', async () => {
    vi.useFakeTimers()
    const downloading = { ...mockItems[0]!, totalBytes: 0, etaSeconds: null }
    const completed = mockItems[1]!
    let resolveRetryLoad!: (items: nativeModule.DownloadItem[]) => void

    vi.mocked(nativeModule.getDownloads)
      .mockResolvedValueOnce([downloading])
      .mockRejectedValueOnce(new Error('Transient poll failure'))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetryLoad = resolve }))

    await act(async () => root.render(<DownloadsModal open onClose={vi.fn()} />))
    expect(host.querySelector('.download-progress-fill-indeterminate')).not.toBeNull()

    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load downloads')
    expect(host.querySelector('.download-progress-fill-indeterminate')).toBeNull()

    // Polling must stop while loadError is active.
    await act(async () => vi.advanceTimersByTimeAsync(1500))
    expect(nativeModule.getDownloads).toHaveBeenCalledTimes(2)

    const completedTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((tab) => tab.textContent?.includes('Completed'))!
    await act(async () => completedTab.click())

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Retry loading downloads"]')!.click()
    })
    expect(host.textContent).toContain('Loading downloads...')
    expect(host.textContent).not.toContain('No completed downloads yet')

    await act(async () => resolveRetryLoad([completed]))
    expect(host.textContent).not.toContain('Loading downloads...')
    expect(host.textContent).toContain('Dune: Part Two')
  })
})
