// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookReaderModal } from './BookReaderModal'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { useReaderAppearance } from '../state/useReaderAppearance'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function ReaderHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open reader</button>
      <BookReaderModal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Appearance journey"
        chapters={[{ title: 'Chapter one', content: ['A local chapter used for appearance preference persistence.'] }]}
      />
    </>
  )
}

describe('reader appearance preferences across UI and persistence', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(<ReaderHarness />))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('saves theme and font-size changes made in the reader and restores them when reopened', async () => {
    await act(async () => container.querySelector('button')!.click())
    let reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Appearance journey"]')!
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="sepia theme"]')!.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('.book-setting-group:nth-child(3) button:last-of-type')!.click())

    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(reader.querySelector('article')?.getAttribute('style')).toContain('font-size: 20px')
    expect(JSON.parse(localStorage.getItem('kinora.reader_prefs.v1.default') ?? '{}')).toMatchObject({ theme: 'sepia', fontSize: 20 })

    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="Close reader"]')!.click())
    await act(async () => container.querySelector('button')!.click())
    reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Appearance journey"]')!
    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(reader.querySelector('article')?.getAttribute('style')).toContain('font-size: 20px')
  })

  it('does not create a preference write on closed mount or normal reader entry', async () => {
    const key='kinora.reader_prefs.v1.default'
    expect(localStorage.getItem(key)).toBeNull()
    await act(async ()=>container.querySelector('button')!.click())
    expect(container.querySelector('dialog')?.classList.contains('theme-dark')).toBe(true)
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('keeps the last confirmed look if storage silently refuses, then reloads and saves explicitly', async () => {
    const key='kinora.reader_prefs.v1.default'
    const before='{"theme":"dark","fontSize":18}'
    localStorage.setItem(key,before)
    await act(async ()=>container.querySelector('button')!.click())
    const reader=container.querySelector<HTMLDialogElement>('dialog')!
    await act(async ()=>reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    const sepia=reader.querySelector<HTMLButtonElement>('button[aria-label="sepia theme"]')!
    const original=localStorage.setItem.bind(localStorage)
    const spy=vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{if(name!==key)original(name,value)})
    try {
      await act(async ()=>sepia.click())
      expect(reader.classList.contains('theme-dark')).toBe(true)
      expect(reader.textContent).toContain('Reader appearance could not be saved or confirmed.')
      expect(sepia.disabled).toBe(true)
      expect(localStorage.getItem(key)).toBe(before)
    } finally {spy.mockRestore()}
    await act(async ()=>[...reader.querySelectorAll('button')].find(b=>b.textContent==='Reload appearance')!.click())
    expect(sepia.disabled).toBe(false)
    await act(async ()=>sepia.click())
    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(reader.textContent).not.toContain('Reader appearance could not be saved')
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({theme:'sepia',fontSize:18})
  })

  it('preserves corrupt owner bytes on mount and displays unavailable rather than inventing a saved look', async () => {
    const key='kinora.reader_prefs.v1.default'
    await act(async ()=>root.render(null))
    localStorage.setItem(key,'{broken')
    localStorage.setItem('kinora.reader_prefs.v1','{"theme":"sepia"}')
    await act(async ()=>root.render(<ReaderHarness/>))
    expect(localStorage.getItem(key)).toBe('{broken')
    await act(async ()=>container.querySelector('button')!.click())
    const reader=container.querySelector<HTMLDialogElement>('dialog')!
    expect(reader.classList.contains('theme-dark')).toBe(true)
    expect(reader.textContent).toContain('Reader appearance could not be read. Defaults are shown, not saved.')
    await act(async ()=>reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    expect(reader.querySelector<HTMLButtonElement>('button[aria-label="sepia theme"]')!.disabled).toBe(true)
    expect(localStorage.getItem(key)).toBe('{broken')
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBe('{"theme":"sepia"}')
  })

  it('keeps exact admitted profile appearance isolated on A to B to A re-entry', async () => {
    await act(async ()=>root.render(null))
    seedProfileRegistryFixture('reader-peer')
    const a='kinora.reader_prefs.v1.default', b='kinora.reader_prefs.v1.reader-peer'
    localStorage.setItem(a,'{"theme":"dark","fontSize":18}')
    const peerBytes='{"theme":"light","fontSize":24}'
    localStorage.setItem(b,peerBytes)
    const control:{current:ReturnType<typeof useProfiles>|null}={current:null}
    function Controller(){const p=useProfiles();useEffect(()=>{control.current=p},[p]);return <ReaderHarness/>}
    await act(async ()=>root.render(<ProfileProvider><Controller/></ProfileProvider>))
    for(let i=0;i<10;i++) await act(async ()=>{await Promise.resolve()})
    await act(async ()=>container.querySelector('button')!.click())
    const reader=container.querySelector<HTMLDialogElement>('dialog')!
    await act(async ()=>reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    await act(async ()=>reader.querySelector<HTMLButtonElement>('button[aria-label="sepia theme"]')!.click())
    const ownerBytes=localStorage.getItem(a)
    expect(JSON.parse(ownerBytes!)).toMatchObject({theme:'sepia',fontSize:18})
    await act(async ()=>control.current!.switchProfile('reader-peer'))
    expect(reader.classList.contains('theme-light')).toBe(true)
    expect(reader.querySelector('article')?.getAttribute('style')).toContain('font-size: 24px')
    expect(localStorage.getItem(b)).toBe(peerBytes)
    await act(async ()=>control.current!.switchProfile('default'))
    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(localStorage.getItem(a)).toBe(ownerBytes)
    expect(localStorage.getItem(b)).toBe(peerBytes)
  })


  it('refuses a held appearance callback after close and same-owner reopen without writing', async () => {
    await act(async()=>root.render(null))
    const key='kinora.reader_prefs.v1.default'
    const before='{"theme":"dark","fontSize":18}'
    localStorage.setItem(key,before)
    const captured:{current:ReturnType<typeof useReaderAppearance>|null}={current:null}
    function Probe({open}:{open:boolean}){const state=useReaderAppearance('default',open);useEffect(()=>{captured.current=state},[state]);return null}
    await act(async()=>root.render(<Probe open/>))
    const stale=captured.current!.commit
    await act(async()=>root.render(<Probe open={false}/>))
    const whileClosed=captured.current!.commit
    const spy=vi.spyOn(localStorage,'setItem')
    try {
      expect(stale(p=>({...p,theme:'sepia'}))).toBe(false)
      expect(whileClosed(p=>({...p,theme:'light'}))).toBe(false)
      await act(async()=>root.render(<Probe open/>))
      expect(stale(p=>({...p,theme:'sepia'}))).toBe(false)
      expect(whileClosed(p=>({...p,theme:'light'}))).toBe(false)
      expect(spy.mock.calls.filter(([name])=>name===key)).toHaveLength(0)
      expect(localStorage.getItem(key)).toBe(before)
      await act(async()=>{expect(captured.current!.commit(p=>({...p,theme:'black'}))).toBe(true)})
      expect(spy.mock.calls.filter(([name])=>name===key)).toHaveLength(1)
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({theme:'black',fontSize:18})
    } finally {spy.mockRestore()}
  })

})
