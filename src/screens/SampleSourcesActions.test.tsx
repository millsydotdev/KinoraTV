// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { demoSources } from '../data/sources'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider, defaultPrefs } from '../state/store'
import { LocalMediaProvider } from '../state/localMedia'
import { Sources } from './Sources'
import { Settings } from './Settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const key = 'kinora.sources.v1'
let root: Root
let host: HTMLDivElement
const source = { ...demoSources(1000)[0]!, status: 'queued', streams: { total: 2, working: 1, failed: 1 } }
const peer = demoSources(2000)[1]!
const original = JSON.stringify({ sources: [source, peer] })

async function mount(route = '/sources') {
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Primary User',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
  localStorage.setItem('kinora.active_profile.v1','default')
  localStorage.setItem(key, original)
  localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, demoMode: true }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(
    <MemoryRouter initialEntries={[route]}>
      <ProfileProvider><ToastProvider><StoreProvider><LocalMediaProvider>
        <Routes>
          <Route path="/sources" element={<Sources />} />
          <Route path="/settings/:section" element={<Settings />} />
        </Routes>
      </LocalMediaProvider></StoreProvider></ToastProvider></ProfileProvider>
    </MemoryRouter>,
  ))
}

afterEach(async () => {
  vi.restoreAllMocks()
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
})

async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text)
  expect(button, text).toBeDefined()
  await act(async () => button!.click())
}

async function openSample() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Living room tuner, sample"]')
  expect(button).not.toBeNull()
  await act(async () => button!.click())
}

it('resets only the selected demonstration source without queueing a fictional operation', async () => {
  await mount()
  await openSample()
  await click('Reset sample')
  expect(JSON.parse(localStorage.getItem(key)!).sources).toEqual([
    { ...demoSources(0)[0], addedAt: expect.any(Number) }, peer,
  ])
  expect(document.querySelector('.source-detail')?.textContent).toContain('64 illustrative entries')
})

it('retains the sample and offers retry when storage silently rejects removal', async () => {
  await mount()
  await openSample()
  await click('Remove')
  const write = localStorage.setItem.bind(localStorage)
  const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation((name, data) => {
    if (name !== key) write(name, data)
  })
  await click('Remove source')
  expect(document.querySelector('dialog [role="alert"]')?.textContent).toMatch(/could not.*sample/i)
  expect(document.body.textContent).not.toContain('Removed Living room tuner')
  expect(localStorage.getItem(key)).toBe(original)
  refusal.mockRestore()
  await click('Retry removal')
  expect(JSON.parse(localStorage.getItem(key)!).sources).toEqual([peer])
  expect(document.body.textContent).toContain('Removed Living room tuner')
})

it('does not report sample restoration until Settings can verify the write', async () => {
  await mount('/settings/data')
  const button = document.querySelector<HTMLButtonElement>('#set-restore-sample-sources button')
  expect(button).not.toBeNull()
  const write = localStorage.setItem.bind(localStorage)
  const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation((name, data) => {
    if (name === key) throw new Error('quota')
    write(name, data)
  })
  await act(async () => button!.click())
  expect(document.body.textContent).not.toContain('Sample sources restored')
  expect(document.body.textContent).toContain('Could not restore sample sources')
  expect(localStorage.getItem(key)).toBe(original)
  refusal.mockRestore()
  await act(async () => button!.click())
  expect(JSON.parse(localStorage.getItem(key)!).sources.map((s: {id: string}) => s.id)).toEqual(demoSources(0).map(s => s.id))
  expect(document.body.textContent).toContain('Sample sources restored')
})

it('does not overwrite a newer snapshot while removal confirmation is open', async () => {
  await mount()
  await openSample()
  await click('Remove')
  const newer = JSON.stringify({ sources: [peer, { ...source, name: 'Changed sample' }] })
  localStorage.setItem(key, newer)
  await click('Remove source')
  expect(document.querySelector('dialog [role="alert"]')?.textContent).toMatch(/reload/i)
  expect(document.body.textContent).not.toContain('Removed Living room tuner')
  expect(localStorage.getItem(key)).toBe(newer)
})
