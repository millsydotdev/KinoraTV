// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BouquetManagerModal } from './BouquetManagerModal'
import { ToastProvider } from './Toast'
import type { Channel } from '../data/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockChannels: Channel[] = [
  {
    id: 'ch-1',
    name: 'Sky Sports Premier League',
    number: 101,
    group: 'Sports',
    categories: ['Sports'],
    logoUrl: null,
    mark: { text: 'SS', tone: 'emerald' },
    streamUrl: 'http://example.com/stream1',
    hd: true,
    sourceId: null,
    tvgId: null,
  },
  {
    id: 'ch-2',
    name: 'BBC News 24',
    number: 102,
    group: 'News',
    categories: ['News'],
    logoUrl: null,
    mark: { text: 'BN', tone: 'rose' },
    streamUrl: 'http://example.com/stream2',
    hd: false,
    sourceId: null,
    tvgId: null,
  },
]

describe('BouquetManagerModal', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    localStorage.clear()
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
        <ToastProvider>
          <BouquetManagerModal
            open={false}
            onClose={() => {}}
            categories={['Sports', 'News']}
            channels={mockChannels}
          />
        </ToastProvider>,
      )
    })
    expect(host.querySelector('.dialog')).toBeNull()
  })

  it('renders category rows and tab controls when open', async () => {
    await act(async () => {
      root.render(
        <ToastProvider>
          <BouquetManagerModal
            open={true}
            onClose={() => {}}
            categories={['Sports', 'News']}
            channels={mockChannels}
          />
        </ToastProvider>,
      )
    })

    const title = host.querySelector('.dialog-head h2')
    expect(title?.textContent).toContain('Category & Bouquet Manager')

    const tabs = host.querySelectorAll('.bouquet-tab-btn')
    expect(tabs.length).toBe(2)

    const categoryNames = Array.from(host.querySelectorAll('.bouquet-category-name')).map(
      (el) => el.textContent,
    )
    expect(categoryNames).toContain('Sports')
    expect(categoryNames).toContain('News')
  })

  it('switches to bouquets tab and starts creation mode', async () => {
    await act(async () => {
      root.render(
        <ToastProvider>
          <BouquetManagerModal
            open={true}
            onClose={() => {}}
            categories={['Sports', 'News']}
            channels={mockChannels}
          />
        </ToastProvider>,
      )
    })

    const bouquetsTab = host.querySelectorAll('.bouquet-tab-btn')[1] as HTMLButtonElement
    await act(async () => {
      bouquetsTab.click()
    })

    expect(host.textContent).toContain('No custom bouquets created yet')

    const createBtn = host.querySelector('.bouquet-empty button') as HTMLButtonElement
    expect(createBtn).not.toBeNull()

    await act(async () => {
      createBtn.click()
    })

    expect(host.textContent).toContain('Create New Bouquet')
    expect(host.querySelector('#bq-name-input')).not.toBeNull()
  })

  it('renders unsupported saved bouquet icons as the declared neutral icon and exposes the edited selection', async () => {
    const bouquetStorageSlot='kinora.bouquets.v1.default'
    const saved=JSON.stringify({version:1,hiddenCategories:[],categoryOrder:[],bouquets:[
      {id:'legacy-icon',name:'Legacy icon bouquet',channelIds:['ch-1'],icon:'constructor',createdAt:1,updatedAt:1},
      {id:'sport-icon',name:'Recognized sport bouquet',channelIds:['ch-1'],icon:'sports',createdAt:1,updatedAt:1},
    ]})
    localStorage.setItem(bouquetStorageSlot,saved)
    await act(async()=>root.render(<ToastProvider><BouquetManagerModal open onClose={()=>{}} categories={['Sports']} channels={mockChannels}/></ToastProvider>))
    await act(async()=>host.querySelectorAll<HTMLButtonElement>('.bouquet-tab-btn')[1]!.click())
    const icons=[...host.querySelectorAll('.bouquet-icon')]
    expect(icons).toHaveLength(2)
    expect(icons[0]!.classList.contains('tabler-icon-sparkles')).toBe(true)
    expect(icons[1]!.classList.contains('tabler-icon-trophy')).toBe(true)
    expect(localStorage.getItem(bouquetStorageSlot)).toBe(saved)
    const edit=[...host.querySelector('.bouquet-card')!.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Edit')
    expect(edit).toBeTruthy()
    await act(async()=>edit!.click())
    expect(host.querySelector('button[aria-label="Sparkles"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('button[aria-label="Sports"]')?.getAttribute('aria-pressed')).toBe('false')
    await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="Sports"]')!.click())
    expect(host.querySelector('button[aria-label="Sparkles"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('button[aria-label="Sports"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem(bouquetStorageSlot)).toBe(saved) // merely viewing/editing never rewrites imported identity
  })


  it('retains an exact recognized saved icon outside the compact palette and permits reselecting it', async () => {
    const bouquetStorageSlot='kinora.bouquets.v1.default'
    const saved=JSON.stringify({version:1,hiddenCategories:[],categoryOrder:[],bouquets:[
      {id:'known-retained',name:'Known retained icon',channelIds:['ch-1'],icon:'home',createdAt:1,updatedAt:1},
    ]})
    localStorage.setItem(bouquetStorageSlot,saved)
    await act(async()=>root.render(<ToastProvider><BouquetManagerModal open onClose={()=>{}} categories={['Sports']} channels={mockChannels}/></ToastProvider>))
    await act(async()=>host.querySelectorAll<HTMLButtonElement>('.bouquet-tab-btn')[1]!.click())
    expect(host.querySelector('.bouquet-card .bouquet-icon.tabler-icon-home')).toBeTruthy()
    const edit=[...host.querySelector('.bouquet-card')!.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Edit')!
    await act(async()=>edit.click())
    const retained=host.querySelector<HTMLButtonElement>('button[aria-label="Retained icon: home"]')!
    expect(retained.getAttribute('aria-pressed')).toBe('true')
    expect(retained.querySelector('.tabler-icon-home')).toBeTruthy()
    const sports=host.querySelector<HTMLButtonElement>('button[aria-label="Sports"]')!
    await act(async()=>sports.click())
    expect(retained.getAttribute('aria-pressed')).toBe('false')
    expect(sports.getAttribute('aria-pressed')).toBe('true')
    await act(async()=>retained.click())
    expect(retained.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem(bouquetStorageSlot)).toBe(saved)
  })


  it('renames an imported unsupported icon bouquet without rewriting its raw icon until explicitly selected', async () => {
    const bouquetStorageSlot='kinora.bouquets.v1.default'
    localStorage.setItem(bouquetStorageSlot,JSON.stringify({version:1,categoryOrder:[],hiddenCategories:[],bouquets:[{id:'unknown',name:'Imported',channelIds:['ch-1'],icon:'constructor',createdAt:1,updatedAt:1}]}))
    await act(async()=>root.render(<ToastProvider><BouquetManagerModal open onClose={()=>{}} categories={['Sports']} channels={mockChannels}/></ToastProvider>))
    await act(async()=>host.querySelectorAll<HTMLButtonElement>('.bouquet-tab-btn')[1]!.click())
    const openEditor=async()=>await act(async()=>[...host.querySelector('.bouquet-card')!.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Edit')!.click())
    const save=async()=>await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Save Bouquet')!.click())
    await openEditor()
    const input=host.querySelector<HTMLInputElement>('#bq-name-input')!
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Renamed');input.dispatchEvent(new Event('input',{bubbles:true}))})
    await save()
    expect(JSON.parse(localStorage.getItem(bouquetStorageSlot)!).bouquets[0]).toMatchObject({name:'Renamed',icon:'constructor',channelIds:['ch-1']})
    await openEditor()
    await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="Sparkles"]')!.click())
    await save()
    expect(JSON.parse(localStorage.getItem(bouquetStorageSlot)!).bouquets[0]).toMatchObject({name:'Renamed',icon:'sparkles',channelIds:['ch-1']})
  })

})
