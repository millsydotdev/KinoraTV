// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MovieDetail } from './MovieDetail'
import { StoreProvider } from '../state/store'
import { LocalMediaProvider } from '../state/localMedia'
import { ToastProvider } from '../components/Toast'
import { mediaServerManager, type MediaServerItem } from '../lib/mediaServer'
import * as native from '../lib/native'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })
describe('media-server movie download ownership', () => {
  it.each([
    ['denied','The provider does not permit downloading this item.'],
    ['allowed','secure media-server downloads are not supported'],
    [undefined,'has not confirmed download permission'],
  ] as const)('does not negotiate playback as a download for %s', async (downloadPermission, message) => {
    const item:MediaServerItem={id:'fixture-movie',serverId:'fixture-server',libraryId:'fixture-library',
      serverType:'jellyfin',kind:'movie',title:'Authored movie',streamUrl:'https://fixture.invalid/Videos/fixture-movie/stream?static=true',
      downloadPermission}
    vi.spyOn(mediaServerManager,'getCachedItems').mockReturnValue([item])
    vi.spyOn(mediaServerManager,'getCatalogueAccessIssue').mockReturnValue(null)
    vi.spyOn(mediaServerManager,'loadServers').mockReturnValue([{id:item.serverId,serverType:item.serverType,name:'Fixture server',url:'https://fixture.invalid',authToken:''}])
    const playback=vi.spyOn(mediaServerManager,'startPlaybackSession')
    const queue=vi.spyOn(native,'startDownload')
    const host=document.createElement('div');document.body.append(host)
    const root=createRoot(host)
    try {
      await act(async()=>root.render(<MemoryRouter initialEntries={['/movies/ms:fixture-server:fixture-movie']}>
        <ToastProvider><StoreProvider initialDemo={false}><LocalMediaProvider><Routes>
          <Route path='/movies/:id' element={<MovieDetail/>}/>
        </Routes></LocalMediaProvider></StoreProvider></ToastProvider></MemoryRouter>))
      expect(host.textContent).toContain('Authored movie')
      expect(host.textContent).toContain(message)
      expect([...host.querySelectorAll('button')].some(button=>button.textContent?.trim()==='Download')).toBe(false)
      expect(host.querySelector('a[href^="/watch/"]')).not.toBeNull()
      expect(playback).not.toHaveBeenCalled()
      expect(queue).not.toHaveBeenCalled()
    } finally { await act(async()=>root.unmount());host.remove() }
  })
})
