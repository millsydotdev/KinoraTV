// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProfileProvider } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { getBookshelfStorageKey } from '../state/bookshelf'
import { StoreProvider } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { HomeBookshelfWidget } from './Home'

const shelfKey=getBookshelfStorageKey('default')
const book={id:'epub:home-owner',title:'Home owner book',author:'Fixture reader',format:'epub',
  addedAt:'2026-06-01T00:00:00.000Z',lastOpenedAt:'2026-06-01T00:00:00.000Z',hasCachedFile:true}

beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();clearProfileRegistryFixture()})

async function mount(){
  const host=document.body.appendChild(document.createElement('div'))
  const root=createRoot(host)
  await act(async()=>root.render(<MemoryRouter><ProfileProvider><StoreProvider initialPlaylists={[]}><ToastProvider><HomeBookshelfWidget profileId="default" isKidsMode={false} demoTitles={false}/></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>))
  return {host,root}
}

it('shows only current cached Bookshelf entries with a profile and epoch bound route',async()=>{
  localStorage.setItem(shelfKey,JSON.stringify([book]))
  const {host,root}=await mount()
  try{
    const link=host.querySelector<HTMLAnchorElement>('[data-rail-id="home-bookshelf"] a[href^="/books?open="]')
    expect(link?.textContent).toContain('Home owner book')
    expect(link?.getAttribute('href')).toMatch(/^\/books\?open=epub%3Ahome-owner&openProfile=default&openEpoch=\d+$/)
    expect(host.textContent).toContain('Showing 1 saved book')
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('shows the genuine empty state separately from an unreadable shelf',async()=>{
  localStorage.setItem(shelfKey,'[]')
  const ready=await mount()
  try{expect(ready.host.textContent).toContain('Your Bookshelf is empty')}
  finally{await act(async()=>ready.root.unmount());ready.host.remove()}

  localStorage.setItem(shelfKey,'{broken')
  const unavailable=await mount()
  try{
    expect(unavailable.host.textContent).toContain('Bookshelf unavailable')
    expect(unavailable.host.textContent).not.toContain('Your Bookshelf is empty')
  }finally{await act(async()=>unavailable.root.unmount());unavailable.host.remove()}
})
