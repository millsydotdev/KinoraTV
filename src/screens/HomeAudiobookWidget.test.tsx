// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { clearProfileRegistryFixture,seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { feedAudiobookKey,type FeedAudiobook } from '../lib/audiobookFeed'
import { HomeAudiobookWidget } from './Home'

const chapter={id:'ab-'+'c'.repeat(64),title:'Chapter one',url:'https://audio.example.test/chapter.mp3'}
const book:FeedAudiobook={id:'ab-'+'b'.repeat(64),feedUrl:'https://feeds.example.test/book.xml',title:'Saved story',author:'Fixture author',chapters:[chapter]}
beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();clearProfileRegistryFixture()})
async function mount(isKidsMode=false){const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);await act(async()=>root.render(<MemoryRouter><ProfileProvider><StoreProvider initialPlaylists={[]}><ToastProvider><HomeAudiobookWidget profileId="default" isKidsMode={isKidsMode} demoTitles={false}/></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>));return{host,root}}

it('shows only current saved feed audiobooks and binds navigation to the owner epoch',async()=>{
  localStorage.setItem(feedAudiobookKey('default'),JSON.stringify([book]))
  const {host,root}=await mount()
  try{
    expect(host.textContent).toContain('Saved story')
    expect(host.textContent).toContain('Showing 1 saved audiobook')
    expect(host.textContent).not.toContain('Continue')
    expect(host.querySelector<HTMLAnchorElement>('[data-rail-id="home-audiobooks"] a[href*="book="]')?.getAttribute('href')).toMatch(/^\/audiobooks\?book=ab-/)
    const href=host.querySelector<HTMLAnchorElement>('[data-rail-id="home-audiobooks"] a[href*="book="]')?.getAttribute('href')??''
    expect(href).toContain('bookProfile=default')
    expect(href).toMatch(/bookEpoch=\d+/)
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('distinguishes a ready empty receipt from unreadable audiobook storage',async()=>{
  localStorage.setItem(feedAudiobookKey('default'),'[]')
  const empty=await mount()
  try{expect(empty.host.textContent).toContain('No saved audiobooks');expect(empty.host.textContent).not.toContain('Audiobook library unavailable')}
  finally{await act(async()=>empty.root.unmount());empty.host.remove()}
  localStorage.setItem(feedAudiobookKey('default'),'{bad')
  const unavailable=await mount()
  try{expect(unavailable.host.textContent).toContain('Audiobook library unavailable');expect(unavailable.host.textContent).not.toContain('No saved audiobooks')}
  finally{await act(async()=>unavailable.root.unmount());unavailable.host.remove()}
})

it('does not expose the saved audiobook in Kids Mode',async()=>{
  localStorage.setItem(feedAudiobookKey('default'),JSON.stringify([book]))
  const {host,root}=await mount(true)
  try{expect(host.textContent).toContain('Audiobooks hidden in Kids Mode');expect(host.textContent).not.toContain('Saved story')}
  finally{await act(async()=>root.unmount());host.remove()}
})

it('retries the current audiobook shelf in place without erasing unreadable data or waiting for a storage event', async () => {
  const key = feedAudiobookKey('default')
  localStorage.setItem(key, '{broken')
  const { host, root } = await mount()
  try {
    const retry = host.querySelector<HTMLButtonElement>('.home-audiobooks-unavailable button')!
    expect(retry?.textContent).toContain('Retry Audiobooks')
    retry.focus()
    await act(async () => retry.click())
    expect(document.activeElement).toBe(retry)
    expect(localStorage.getItem(key)).toBe('{broken')
    expect(host.textContent).toContain('Audiobook library unavailable')
    expect(host.textContent).not.toContain('No saved audiobooks')

    localStorage.setItem(key, JSON.stringify([book]))
    await act(async () => retry.click())
    expect(host.textContent).not.toContain('Audiobook library unavailable')
    expect(host.textContent).toContain(book.title)
    const route = host.querySelector('a[href*="book="]')?.getAttribute('href')
    expect(route).toContain('book=' + book.id)
    expect(route).toContain('bookProfile=default')
    expect(route).toMatch(/bookEpoch=\d+/)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
