// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProfileProvider } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { PODCAST_EPISODES_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY, podcastStorageKey } from '../state/podcastSubscriptions'
import { StoreProvider } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { HomePodcastWidget } from './Home'
import * as native from '../lib/native'

const subscriptionsKey=podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,'default')
const episodesKey=podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,'default')
const show={id:'home-show',feedUrl:'https://podcasts.example.test/home.xml',title:'Home show',subscribedAt:'2026-06-01T00:00:00.000Z',lastRefreshedAt:'2026-06-01T00:00:00.000Z',episodesCount:1}
const item={id:'home-episode',podcastId:'home-show',guid:'home-guid',title:'Home podcast episode',description:'Fixture episode',publishedDate:'2026-06-01',duration:'20 min',audioUrl:'https://audio.example.test/home.mp3',mimeType:'audio/mpeg'}

beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();clearProfileRegistryFixture()})
async function mount(){const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);await act(async()=>root.render(<MemoryRouter><ProfileProvider><StoreProvider initialPlaylists={[]}><ToastProvider><HomePodcastWidget profileId="default" isKidsMode={false} demoTitles={false}/></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));return{host,root}}

it('renders current owned podcast episodes with the source and profile epoch route',async()=>{
  localStorage.setItem(subscriptionsKey,JSON.stringify([show]))
  localStorage.setItem(episodesKey,JSON.stringify({'home-show':[item]}))
  const {host,root}=await mount()
  try{
    expect(host.textContent).toContain('Home podcast episode')
    expect(host.textContent).toContain('Showing 1 saved episode')
    expect(host.querySelector<HTMLAnchorElement>('[data-rail-id="home-podcasts"] a[href^="/podcasts?play="]')?.getAttribute('href')).toMatch(/^\/podcasts\?play=home-episode&profile=default&subscription=home-show&profileEpoch=\d+&sourceEpoch=/)
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('keeps ready-empty podcast receipts distinct from unreadable source storage',async()=>{
  localStorage.setItem(subscriptionsKey,'[]')
  localStorage.setItem(episodesKey,'{}')
  const ready=await mount()
  try{expect(ready.host.textContent).toContain('No podcast episodes available in this view');expect(ready.host.textContent).not.toContain('Podcast library unavailable')}
  finally{await act(async()=>ready.root.unmount());ready.host.remove()}

  localStorage.setItem(subscriptionsKey,'{broken')
  const unavailable=await mount()
  try{expect(unavailable.host.textContent).toContain('Podcast library unavailable');expect(unavailable.host.textContent).not.toContain('No podcast episodes available in this view')}
  finally{await act(async()=>unavailable.root.unmount());unavailable.host.remove()}
})

it('retries the current podcast shelf in place without erasing unreadable data or waiting for a storage event', async () => {
  localStorage.setItem(subscriptionsKey, '{broken')
  localStorage.setItem(episodesKey, JSON.stringify({ 'home-show': [item] }))
  const { host, root } = await mount()
  try {
    const retry = host.querySelector<HTMLButtonElement>('.home-podcast-unavailable button')!
    expect(retry?.textContent).toContain('Retry Podcasts')
    retry.focus()
    await act(async () => retry.click())
    expect(document.activeElement).toBe(retry)
    expect(localStorage.getItem(subscriptionsKey)).toBe('{broken')
    expect(host.textContent).toContain('Podcast library unavailable')
    expect(host.textContent).not.toContain(item.title)

    localStorage.setItem(subscriptionsKey, JSON.stringify([show]))
    await act(async () => retry.click())
    expect(host.textContent).not.toContain('Podcast library unavailable')
    expect(host.textContent).toContain(item.title)
    const route = host.querySelector('a[href^="/podcasts?play="]')?.getAttribute('href')
    expect(route).toMatch(/^\/podcasts\?play=home-episode&profile=default&subscription=home-show&profileEpoch=\d+&sourceEpoch=/)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('offers restart guidance instead of a local retry for an unavailable native podcast vault', async () => {
  const shell = vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
  const vault = vi.spyOn(native, 'loadPodcastProfileVault').mockRejectedValue(new Error('Fixture storage unavailable'))
  const save = vi.spyOn(native, 'savePodcastProfileVault').mockResolvedValue(false)
  localStorage.setItem(subscriptionsKey, JSON.stringify([show]))
  localStorage.setItem(episodesKey, JSON.stringify({ 'home-show': [item] }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(
      <MemoryRouter><ProfileProvider>
        <HomePodcastWidget profileId="default" isKidsMode={false} demoTitles={false} />
      </ProfileProvider></MemoryRouter>,
    ))
    expect(host.textContent).toContain('Podcast library unavailable')
    expect(host.textContent).toContain('Restart Kinora')
    expect(host.querySelector('.home-podcast-unavailable button')).toBeNull()
    expect(host.textContent).not.toContain(item.title)
    // The profile bootstrap checks each owner once. The widget must not bypass it.
    expect(vault.mock.calls).toEqual([['default'], ['peer']])
    expect(save).not.toHaveBeenCalled()
    expect(localStorage.getItem(subscriptionsKey)).toBe(JSON.stringify([show]))
  } finally {
    await act(async () => root.unmount())
    host.remove()
    save.mockRestore()
    vault.mockRestore()
    shell.mockRestore()
  }
})
