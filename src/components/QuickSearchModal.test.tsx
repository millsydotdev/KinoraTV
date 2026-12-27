// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QuickSearchModal } from './QuickSearchModal'
import { StoreProvider } from '../state/store'

describe('QuickSearchModal Spotlight Search Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('QUICK-SEARCH-01: returns null when closed', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <StoreProvider>
          <QuickSearchModal open={false} onClose={() => {}} />
        </StoreProvider>
      </MemoryRouter>,
    )

    expect(html).toBe('')
  })

  it('QUICK-SEARCH-02: renders modal dialog, input row, and category filter pills when open', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <StoreProvider>
          <QuickSearchModal open={true} onClose={() => {}} />
        </StoreProvider>
      </MemoryRouter>,
    )

    expect(html).toContain('quick-search-backdrop')
    expect(html).toContain('quick-search-modal')
    expect(html).toContain('quick-search-input')
    expect(html).toContain('quick-search-category-pills')
    expect(html).toContain('Live TV')
    expect(html).toContain('Movies')
    expect(html).toContain('Series')
  })

  it('QUICK-SEARCH-03: finds and renders matching items for initial query', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <StoreProvider>
          <QuickSearchModal open={true} onClose={() => {}} initialQuery="Harbour" />
        </StoreProvider>
      </MemoryRouter>,
    )

    expect(html).toContain('quick-search-results-list')
    expect(html).toContain('Harbour')
    expect(html).toContain('Lights')
    expect(html).toContain('Movie')
  })

  it('QUICK-SEARCH-04: shows helpful empty message when no items match query', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <StoreProvider>
          <QuickSearchModal open={true} onClose={() => {}} initialQuery="NonExistentTitleX99Z" />
        </StoreProvider>
      </MemoryRouter>,
    )

    expect(html).toContain('quick-search-empty')
    expect(html).toContain('No matches found for &quot;NonExistentTitleX99Z&quot;')
  })

  it('preserves the open search and its focus on a retargeted drag, rejects synthetic backdrop input and restores the opener on Escape', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
    const host=document.body.appendChild(document.createElement('div'))
    const root=createRoot(host)
    function Example() {
      const [open,setOpen]=useState(false)
      return <>
        <button id="search-opener" onClick={()=>setOpen(true)}>Open search</button>
        <QuickSearchModal open={open} onClose={()=>setOpen(false)} initialQuery="Harbour"/>
      </>
    }
    try {
      await act(async()=>root.render(<MemoryRouter><StoreProvider><Example/></StoreProvider></MemoryRouter>))
      const opener=host.querySelector<HTMLButtonElement>('#search-opener')!
      opener.focus()
      await act(async()=>opener.click())
      const backdrop=host.querySelector('.quick-search-backdrop')!
      const input=host.querySelector<HTMLInputElement>('.quick-search-input')!
      expect(document.activeElement).toBe(input)
      const hit=vi.spyOn(document,'elementFromPoint').mockReturnValue(backdrop)
      const pointer=(target:Element,type:string)=>target.dispatchEvent(new PointerEvent(type,{
        bubbles:true,cancelable:true,isPrimary:true,pointerId:7,pointerType:'mouse',button:0,clientX:1,clientY:1,
      }))
      const click=()=>backdrop.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1,button:0,clientX:1,clientY:1}))
      await act(async()=>{pointer(input,'pointerdown'); pointer(backdrop,'pointerup'); click()})
      expect(backdrop.isConnected).toBe(true)
      expect(document.activeElement).toBe(input)
      expect(input.value).toBe('Harbour')
      // Native touch capture may retarget the up/click to the original
      // backdrop. Keep the exact modal open when the actual hit is inside.
      hit.mockImplementationOnce(()=>backdrop).mockReturnValue(input)
      await act(async()=>{pointer(backdrop,'pointerdown');pointer(backdrop,'pointerup');click()})
      expect(backdrop.isConnected).toBe(true)
      expect(input.value).toBe('Harbour')
      hit.mockReturnValue(backdrop)
      await act(async()=>{pointer(backdrop,'pointerdown');pointer(backdrop,'pointerup');click()})
      expect(backdrop.isConnected).toBe(true)
      expect(input.value).toBe('Harbour')
      await act(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
      expect(backdrop.isConnected).toBe(false)
      expect(document.activeElement).toBe(opener)
      hit.mockRestore()
    } finally {
      await act(async()=>root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it('closes with Escape from a category and returns focus to the opener', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const Example = () => {
      const [open, setOpen] = useState(false)
      return <>
        <button id="quick-search-trigger" onClick={() => setOpen(true)}>Open</button>
        <QuickSearchModal open={open} onClose={() => setOpen(false)} />
      </>
    }
    try {
      await act(async () => root.render(<MemoryRouter><StoreProvider><Example /></StoreProvider></MemoryRouter>))
      const trigger = host.querySelector<HTMLButtonElement>('#quick-search-trigger')!
      trigger.focus()
      await act(async () => trigger.click())
      expect(document.activeElement).toBe(host.querySelector('.quick-search-input'))

      const category = host.querySelector<HTMLButtonElement>('[role="tab"]')!
      category.focus()
      await act(async () => {
        category.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(host.querySelector('[role="dialog"]')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })
})
