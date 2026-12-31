// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EncryptedBackupModal } from './EncryptedBackupModal'
import { StoreContext, StoreProvider, useStore, defaultPrefs } from '../state/store'
import { ProfileProvider, isProfileStoreMutationAllowed } from '../state/profiles'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from './Toast'
import { getBouquetStorageKey } from '../lib/bouquetManager'
import type { KinoraBackupPayload } from '../lib/encryptedBackup'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('EncryptedBackupModal UI Component', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    mockImportPrefs.mockClear()
    mockImportLibrary.mockClear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    localStorage.clear()
  })

  const mockImportPrefs = vi.fn()
  const mockImportLibrary = vi.fn()
  const mockStore = {
    prefs: { theme: 'dark' },
    library: { watchlist: [], favourites: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] },
    importPrefs: mockImportPrefs,
    importLibrary: mockImportLibrary,
  } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

  it('renders export mode with passphrase fields and export action', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        <StoreContext.Provider value={mockStore}>
          <EncryptedBackupModal open={true} onClose={() => undefined} mode="export" />
        </StoreContext.Provider>,
      )
    })

    expect(host.textContent).toContain('Create Encrypted Backup (.kinorabackup)')
    expect(host.textContent).toContain('Passphrase (minimum 4 characters)')
    expect(host.textContent).toContain('Confirm Passphrase')

    act(() => root.unmount())
    host.remove()
  })

  it('renders restore mode with file selector and decryption field', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        <StoreContext.Provider value={mockStore}>
          <EncryptedBackupModal open={true} onClose={() => undefined} mode="restore" />
        </StoreContext.Provider>,
      )
    })

    expect(host.textContent).toContain('Restore Encrypted Backup (.kinorabackup)')
    expect(host.textContent).toContain('Select Backup File')
    expect(host.textContent).toContain('Decryption Passphrase')

    act(() => root.unmount())
    host.remove()
  })

  it('keeps keyboard focus inside the restore modal and handles native Cancel', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onClose = vi.fn()
    act(() => root.render(
      <StoreContext.Provider value={mockStore}>
        <EncryptedBackupModal open={true} onClose={onClose} mode="restore" />
      </StoreContext.Provider>,
    ))

    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    expect(dialog.open).toBe(true)
    const closeButton = dialog.querySelector<HTMLButtonElement>('.enc-backup-close')!
    const cancel = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Cancel')!
    cancel.focus()
    cancel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' }))
    expect(document.activeElement).toBe(closeButton)
    closeButton.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab', shiftKey: true }))
    expect(document.activeElement).toBe(cancel)
    dialog.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(1)

    act(() => root.unmount())
    host.remove()
  })

  function enterPassphrase(input: HTMLInputElement) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'fixture-only-passphrase')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('scrubs both detached export inputs when a parent closes the dialog', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const render = (open: boolean) => act(() => root.render(
      <StoreContext.Provider value={mockStore}>
        <EncryptedBackupModal open={open} onClose={() => undefined} mode="export" />
      </StoreContext.Provider>,
    ))
    try {
      render(true)
      const fields = [...host.querySelectorAll<HTMLInputElement>('input[type=password]')]
      expect(fields).toHaveLength(2)
      for (const field of fields) act(() => enterPassphrase(field))
      expect(host.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false)
      render(false)
      for (const field of fields) {
        expect(field.isConnected).toBe(false)
        expect(field.value).toBe('')
        expect(field.defaultValue).toBe('')
      }
      render(true)
      expect(host.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true)
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })

  it('clears the entered backup passphrase before the owner closes the dialog', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onClose = vi.fn(() => host.querySelector<HTMLInputElement>('#restore-pass')?.value)
    function ControlledModal() {
      const [open, setOpen] = useState(true)
      return <StoreContext.Provider value={mockStore}>
        <EncryptedBackupModal open={open} onClose={() => { onClose(); setOpen(false) }} mode="restore" />
      </StoreContext.Provider>
    }

    act(() => root.render(<ControlledModal />))
    const passphrase = host.querySelector<HTMLInputElement>('#restore-pass')!
    act(() => enterPassphrase(passphrase))
    expect(passphrase.value).toBe('fixture-only-passphrase')
    const cancel = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Cancel')!
    act(() => cancel.click())

    expect(onClose).toHaveBeenCalledOnce()
    expect(onClose).toHaveReturnedWith('')
    expect(passphrase.value).toBe('')
    expect(passphrase.defaultValue).toBe('')
    expect(host.querySelector('dialog')).toBeNull()
    act(() => root.unmount())
    host.remove()
  })

  // The import spies observe actual calls. They do not stand in for checked
  // receipts, real durable writes or the renderer-wide profile lease.
  function OwnedRestoreModal({ onClose, onRestoreSuccess }: { onClose: () => void; onRestoreSuccess: () => void }) {
    const store = useStore()
    return <StoreContext.Provider value={{
      ...store,
      importPrefs: (...args) => { mockImportPrefs(...args); return store.importPrefs(...args) },
      importLibrary: (...args) => { mockImportLibrary(...args); return store.importLibrary(...args) },
    }}>
      <EncryptedBackupModal open onClose={onClose} onRestoreSuccess={onRestoreSuccess} mode="restore" />
    </StoreContext.Provider>
  }

  const libraryKey = 'kinora.library.v2'
  const siblingKey = libraryKey + '.sibling-fixture'
  const prefsKey = 'kinora.prefs.v2'
  const ownedLibrary = { watchlist: ['movie:retained'], favourites: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }
  const seedOwnedRestore = (unavailable: boolean) => {
    const primary = { id: 'default', name: 'Backup Fixture A', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 }
    const sibling = { ...primary, id: 'sibling-fixture', name: 'Backup Fixture B', createdAt: 2 }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([primary, sibling]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem(libraryKey, unavailable ? '{unreadable-authored-fixture' : JSON.stringify(ownedLibrary))
    localStorage.setItem(siblingKey, JSON.stringify({ ...ownedLibrary, watchlist: ['movie:peer'] }))
    localStorage.setItem(prefsKey, JSON.stringify({ ...defaultPrefs, demoMode: false, theme: 'light', themeMode: 'light' }))
  }

  it.each(['bad artwork JSON', 'invalid artwork', 'bad OPDS JSON', 'invalid OPDS', 'late artwork', 'late OPDS', 'absent', 'empty', 'valid'] as const)(
    'protects shared catalogue data during owned export: %s', async mode => {
      seedOwnedRestore(false)
      const artworkKey = 'kinora.custom_artwork.v1'
      const opdsKey = 'kinora.opds.catalogs.v1'
      const artwork = { 'book:one': {
        id: 'art-book', contentId: 'book:one', title: 'Book', artworkType: 'book-cover', aspectRatio: '2:3',
        dataUrl: 'data:image/png;base64,AA==', fileName: 'cover.png', fileSize: 1, width: 1, height: 1,
        mimeType: 'image/png', assignedAt: 1, updatedAt: 1,
      } }
      const catalogues = [{ id: 'books', name: 'Books', url: 'https://books.example.test/catalogue' }]
      if (mode !== 'absent') {
        localStorage.setItem(artworkKey, mode === 'bad artwork JSON' ? '{unreadable' : JSON.stringify(
          mode === 'invalid artwork' ? { ...artwork, invalid: true } : mode === 'empty' ? {} : artwork))
        localStorage.setItem(opdsKey, mode === 'bad OPDS JSON' ? '' : JSON.stringify(
          mode === 'invalid OPDS' ? [...catalogues, { id: 'bad' }] : mode === 'empty' ? [] : catalogues))
      }
      const sibling = localStorage.getItem(siblingKey)
      const enc = await import('../lib/encryptedBackup')
      const encrypt = vi.spyOn(enc, 'encryptBackupPayload').mockImplementation(async () => {
        if (mode === 'late artwork') localStorage.setItem(artworkKey, '{}')
        if (mode === 'late OPDS') localStorage.setItem(opdsKey, '[]')
        return new ArrayBuffer(1)
      })
      const download = vi.spyOn(enc, 'triggerBackupDownload').mockImplementation(() => {})
      const onClose = vi.fn()
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      try {
        await act(async () => root.render(
          <MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}>
            <EncryptedBackupModal open onClose={onClose} mode="export" />
          </StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>,
        ))
        for (const input of host.querySelectorAll<HTMLInputElement>('input[type=password]')) act(() => enterPassphrase(input))
        await act(async () => host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
        if (mode === 'absent' || mode === 'empty' || mode === 'valid') {
          expect(encrypt).toHaveBeenCalledOnce()
          expect(encrypt.mock.calls[0]![0]).toMatchObject({
            customArtwork: mode === 'absent' ? null : mode === 'empty' ? {} : artwork,
            opdsCatalogs: mode === 'absent' ? null : mode === 'empty' ? [] : catalogues,
          })
          expect(download).toHaveBeenCalledOnce()
          expect(onClose).toHaveBeenCalledOnce()
        } else {
          expect(download).not.toHaveBeenCalled()
          expect(encrypt).toHaveBeenCalledTimes(mode.startsWith('late') ? 1 : 0)
          expect(enc.loadBackupHistory('default')).toHaveLength(0)
          expect(onClose).not.toHaveBeenCalled()
          expect(host.querySelector('[role=alert]')?.textContent).toMatch(mode.includes('artwork') ? /artwork/i : /OPDS/i)
          if (mode === 'late artwork') expect(localStorage.getItem(artworkKey)).toBe('{}')
          if (mode === 'late OPDS') expect(localStorage.getItem(opdsKey)).toBe('[]')
        }
        expect(localStorage.getItem(siblingKey)).toBe(sibling)
      } finally {
        await act(async () => root.unmount())
        host.remove()
      }
    },
  )

  it.each([false, true])('progresses to step 2 review and migration options upon successful inspection (owned library unavailable=%s)', async unavailable => {
    seedOwnedRestore(unavailable)
    const onClose = vi.fn<() => void>()
    const onRestoreSuccess = vi.fn<() => void>()
    const encModule = await import('../lib/encryptedBackup')
    const samplePayload: KinoraBackupPayload = {
      app: 'Kinora',
      version: 3,
      exportedAt: '2026-11-23T12:00:00Z',
      prefs: { theme: 'dark' },
      library: { favourites: ['ch-1'], watchlist: ['mov-1'], history: [] },
      bouquets: { bouquets: [{ id: 'b-1', name: 'Sports', channelIds: [], createdAt: 1, updatedAt: 2 }] },
    }

    vi.spyOn(encModule, 'decryptBackupPayload').mockResolvedValue(samplePayload)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
    await act(async () => {
      root.render(
        <MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}>
          <OwnedRestoreModal onClose={onClose} onRestoreSuccess={onRestoreSuccess} />
        </StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>,
      )
    })

    const before = {
      library: localStorage.getItem(libraryKey),
      sibling: localStorage.getItem(siblingKey),
      prefs: localStorage.getItem(prefsKey),
      bouquets: localStorage.getItem(getBouquetStorageKey('default')),
      history: localStorage.getItem(encModule.BACKUP_HISTORY_STORAGE_KEY),
    }
    expect(before.library).toBe(unavailable ? '{unreadable-authored-fixture' : JSON.stringify(ownedLibrary))
    expect(before.sibling).toBe(JSON.stringify({ ...ownedLibrary, watchlist: ['movie:peer'] }))

    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')
    const passInput = host.querySelector<HTMLInputElement>('#restore-pass')
    const form = host.querySelector('form')

    expect(fileInput).not.toBeNull()
    expect(passInput).not.toBeNull()

    // Simulate file selection and password entry
    const mockFile = new File(['mock content'], 'test.kinorabackup', { type: 'application/octet-stream' })
    Object.defineProperty(fileInput, 'files', { value: [mockFile] })
    await act(async () => {
      fileInput?.dispatchEvent(new Event('change', { bubbles: true }))
    })

    if (passInput) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(passInput, 'Secret1234')
      await act(async () => {
        passInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(host.textContent).toContain('Step 2 of 2: Pre-Flight Review & Migration')
    expect(passInput!.isConnected).toBe(false)
    expect(passInput!.value).toBe('')
    expect(passInput!.defaultValue).toBe('')
    if (!unavailable) {
      const back = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Back')!
      await act(async () => back.click())
      const nextPass = host.querySelector<HTMLInputElement>('#restore-pass')!
      expect(nextPass.value).toBe('')
      expect(host.textContent).toContain(mockFile.name)
      const recheck = host.querySelector<HTMLButtonElement>('button[type=submit]')!
      expect(recheck.disabled).toBe(true)
      await act(async () => enterPassphrase(nextPass))
      expect(recheck.disabled).toBe(false)
      await act(async () => recheck.click())
      expect(encModule.decryptBackupPayload).toHaveBeenCalledTimes(2)
      expect(nextPass.value).toBe('')
      expect(host.textContent).toContain('Step 2 of 2: Pre-Flight Review & Migration')
    }
    expect(host.textContent).toContain('Favourites')
    expect(host.textContent).toContain('Watchlist Items')
    expect(host.textContent).toContain('Apply Restoration & Migrate')
    expect(host.querySelector<HTMLInputElement>('input[type=radio]')).toBeNull()

    const restoreBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Apply Restoration & Migrate')
    )
    expect(restoreBtn).toBeDefined()
    const sections = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(sections.length).toBeGreaterThan(1)
    expect(sections.every(section => !section.checked)).toBe(true)
    expect(sections.filter(section => !section.disabled)).toHaveLength(3)
    expect(restoreBtn?.disabled).toBe(true)
    expect(host.querySelector('#restore-selection-required')?.textContent).toContain('Select at least one section')
    await act(async () => restoreBtn?.click())
    expect(mockImportPrefs).not.toHaveBeenCalled()
    expect(mockImportLibrary).not.toHaveBeenCalled()

    for (const section of sections) if (!section.disabled) await act(async () => section.click())
    expect(host.textContent).toContain('Merge personal library (keep existing entries)')
    expect(host.querySelector<HTMLInputElement>('input[type=radio]')?.checked).toBe(true)
    expect(restoreBtn?.disabled).toBe(false)
    expect(host.querySelector('#restore-selection-required')).toBeNull()
    await act(async () => {
      restoreBtn?.click()
    })

    if (unavailable) {
      expect(host.textContent).toContain('The current library is unavailable. No vault changes were made.')
      expect(mockImportPrefs).not.toHaveBeenCalled()
      expect(mockImportLibrary).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(onRestoreSuccess).not.toHaveBeenCalled()
      expect(localStorage.getItem(libraryKey)).toBe(before.library)
      expect(localStorage.getItem(prefsKey)).toBe(before.prefs)
      expect(localStorage.getItem(getBouquetStorageKey('default'))).toBe(before.bouquets)
      expect(localStorage.getItem(encModule.BACKUP_HISTORY_STORAGE_KEY)).toBe(before.history)
    } else {
      // Preserve both existing action assertions; additionally verify actual
      // accepted lease arguments and durable merge/restore success.
      expect(mockImportPrefs).toHaveBeenCalled()
      expect(mockImportLibrary).toHaveBeenCalled()
      const lease = mockImportPrefs.mock.calls[0]![1]
      expect(lease).toEqual(expect.objectContaining({ isCurrent: expect.any(Function), release: expect.any(Function) }))
      expect(mockImportLibrary.mock.calls[0]![1]).toBe(lease)
      expect(JSON.parse(localStorage.getItem(libraryKey)!)).toEqual({
        ...ownedLibrary, favourites: ['ch-1'], watchlist: ['movie:retained', 'mov-1'],
      })
      expect(JSON.parse(localStorage.getItem(prefsKey)!)).toMatchObject({ theme: 'dark' })
      expect(JSON.parse(localStorage.getItem(getBouquetStorageKey('default'))!)).toMatchObject({
        bouquets: [{ id: 'b-1', name: 'Sports' }],
      })
      expect(encModule.loadBackupHistory('default')).toHaveLength(1)
      expect(onClose).toHaveBeenCalledOnce()
      expect(onRestoreSuccess).toHaveBeenCalledOnce()
      expect(lease.isCurrent()).toBe(false)
    }
    expect(localStorage.getItem(siblingKey)).toBe(before.sibling)
    expect(isProfileStoreMutationAllowed()).toBe(true)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
