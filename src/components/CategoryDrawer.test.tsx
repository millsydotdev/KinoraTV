// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfflineBanner } from './OfflineBanner'
import { CategoryDrawer } from './CategoryDrawer'
import type { Bouquet } from '../lib/bouquetManager'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockBouquets: Bouquet[] = [
  {
    id: 'bq-1',
    name: 'Weekend Sports',
    channelIds: ['ch-1', 'ch-2'],
    icon: 'sports',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  },
]

describe('CategoryDrawer', () => {
  let root: Root
  let host: HTMLDivElement
  let trigger: HTMLButtonElement | null = null

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    trigger?.remove()
    trigger = null
    vi.useRealTimers()
  })

  it('keeps the open drawer below the current shell notice as it wraps and disappears', async () => {
    await act(async () => {
      root.render(<div className="shell">
        <OfflineBanner />
        <main id="main" className="main is-live-page">
          <CategoryDrawer open onClose={() => {}} groups={['All']} activeGroup="All"
            onSelectGroup={() => {}} categoryCounts={new Map()} onOpenManager={() => {}} />
        </main>
      </div>)
    })
    const backdrop = host.querySelector<HTMLElement>('[role="presentation"].category-drawer-backdrop')!
    const main = host.querySelector('main')!
    let height = 60
    vi.spyOn(main, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, height, 960, 800 - height))
    await act(async () => { window.dispatchEvent(new Event('offline')) })
    await vi.waitFor(() => expect(backdrop.style.paddingTop).toBe('60px'))
    height = 86
    window.dispatchEvent(new Event('resize'))
    expect(backdrop.style.paddingTop).toBe('86px')
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(host.querySelector('[role="status"]')).not.toBeNull()
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Dismiss banner"]')!.click() })
    await vi.waitFor(() => expect(backdrop.style.paddingTop).toBe(''))
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('renders nothing when open is false', async () => {
    await act(async () => {
      root.render(
        <CategoryDrawer
          open={false}
          onClose={() => {}}
          groups={['All', 'Sports', 'News']}
          activeGroup="All"
          onSelectGroup={() => {}}
          categoryCounts={new Map([['Sports', 12]])}
          onOpenManager={() => {}}
        />,
      )
    })
    expect(host.querySelector('.category-drawer-backdrop')).toBeNull()
  })

  it('renders categories and custom bouquets when open', async () => {
    await act(async () => {
      root.render(
        <CategoryDrawer
          open={true}
          onClose={() => {}}
          groups={['All', 'Sports', 'News']}
          activeGroup="All"
          onSelectGroup={() => {}}
          categoryCounts={new Map([['Sports', 12]])}
          onOpenManager={() => {}}
          bouquets={mockBouquets}
        />,
      )
    })

    const title = host.querySelector('.category-drawer-title h2')
    expect(title?.textContent).toBe('Categories')

    // Bouquet should be present
    expect(host.textContent).toContain('Weekend Sports')

    const sections = [...host.querySelectorAll('.category-section')]
    expect(sections.map((section) => section.querySelector('.category-section-title')?.textContent)).toEqual(['Custom Bouquets', 'Quick picks', 'Browse categories'])
    expect(sections[1]?.querySelectorAll('.category-item-btn')).toHaveLength(1)
    expect(sections[2]?.querySelectorAll('.category-item-btn')).toHaveLength(2)

    // All categories should be present
    expect(host.textContent).toContain('Sports')
    expect(host.textContent).toContain('News')
  })

  it('shows a custom bouquet only in the Custom Bouquets section', async () => {
    await act(async () => {
      root.render(
        <CategoryDrawer
          open
          onClose={() => {}}
          groups={['All', 'bouquet:bq-1', 'Sports']}
          activeGroup="All"
          onSelectGroup={() => {}}
          categoryCounts={new Map()}
          onOpenManager={() => {}}
          bouquets={mockBouquets}
        />,
      )
    })

    const bouquetButtons = [...host.querySelectorAll('.category-item-btn')]
      .filter((button) => button.textContent?.includes('Weekend Sports'))
    expect(bouquetButtons).toHaveLength(1)
    expect(host.textContent).not.toContain('bouquet:bq-1')
  })

  it('calls onSelectGroup when a category is clicked', async () => {
    const handleSelect = vi.fn()
    const handleClose = vi.fn()

    await act(async () => {
      root.render(
        <CategoryDrawer
          open={true}
          onClose={handleClose}
          groups={['All', 'Sports', 'News']}
          activeGroup="All"
          onSelectGroup={handleSelect}
          categoryCounts={new Map([['Sports', 12]])}
          onOpenManager={() => {}}
          bouquets={mockBouquets}
        />,
      )
    })

    const buttons = host.querySelectorAll('.category-item-btn')
    // Click Sports
    const sportsBtn = Array.from(buttons).find((b) => b.querySelector('.cat-name')?.textContent === 'Sports') as HTMLButtonElement
    expect(sportsBtn).toBeDefined()

    await act(async () => {
      sportsBtn.click()
    })

    expect(handleSelect).toHaveBeenCalledWith('Sports')
    expect(handleClose).toHaveBeenCalled()
  })

  it('searches custom bouquets and reports when no group matches', async () => {
    await act(async () => {
      root.render(
        <CategoryDrawer
          open
          onClose={() => {}}
          groups={['All', 'Sports', 'News']}
          activeGroup="bouquet:bq-1"
          onSelectGroup={() => {}}
          categoryCounts={new Map()}
          onOpenManager={() => {}}
          bouquets={mockBouquets}
        />,
      )
    })

    const search = host.querySelector('[aria-label="Search categories and bouquets"]') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '  Weekend  ')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const bouquet = host.querySelector('.category-item-btn') as HTMLButtonElement
    expect(bouquet.textContent).toContain('Weekend Sports')
    expect(bouquet.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelectorAll('.category-item-btn')).toHaveLength(1)

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'No matching group')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain('No categories or bouquets match')
  })

  it('returns focus to the opener when the category drawer closes', async () => {
    vi.useFakeTimers()
    trigger = document.createElement('button')
    trigger.textContent = 'Open categories'
    document.body.append(trigger)
    trigger.focus()

    function DrawerHarness() {
      const [open, setOpen] = useState(true)
      return (
        <CategoryDrawer
          open={open}
          onClose={() => setOpen(false)}
          groups={['All', 'Sports']}
          activeGroup="All"
          onSelectGroup={() => {}}
          categoryCounts={new Map()}
          onOpenManager={() => {}}
        />
      )
    }

    await act(async () => {
      root.render(<DrawerHarness />)
    })
    await act(async () => {
      vi.advanceTimersByTime(50)
    })
    const search = host.querySelector('[aria-label="Search categories and bouquets"]')
    expect(document.activeElement).toBe(search)

    const close = host.querySelector('[aria-label="Close categories drawer"]') as HTMLButtonElement
    close.focus()
    await act(async () => {
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(host.querySelector('.category-manage-btn'))
    await act(async () => {
      host.querySelector('.category-manage-btn')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(close)

    await act(async () => {
      ;(host.querySelector('[aria-label="Close categories drawer"]') as HTMLButtonElement).click()
    })
    expect(document.activeElement).toBe(trigger)
  })

  it('calls onOpenManager when manage button is clicked', async () => {
    const handleOpenManager = vi.fn()
    const handleClose = vi.fn()

    await act(async () => {
      root.render(
        <CategoryDrawer
          open={true}
          onClose={handleClose}
          groups={['All', 'Sports']}
          activeGroup="All"
          onSelectGroup={() => {}}
          categoryCounts={new Map()}
          onOpenManager={handleOpenManager}
        />,
      )
    })

    const manageBtn = host.querySelector('.category-manage-btn') as HTMLButtonElement
    expect(manageBtn).not.toBeNull()

    await act(async () => {
      manageBtn.click()
    })

    expect(handleClose).toHaveBeenCalled()
    expect(handleOpenManager).toHaveBeenCalled()
  })

  it('shows neutral bouquet icons for malformed persisted names without misidentifying them as Home', async () => {
    const invalid=['constructor','__proto__','unrecognized-icon']
    const bouquets=[...invalid.map((icon,i)=>({...mockBouquets[0]!,id:`bad-${i}`,name:`Saved ${i}`,icon})),mockBouquets[0]!]
    const select=vi.fn()
    await act(async()=>root.render(<CategoryDrawer open onClose={()=>{}} groups={['All','Sports']} activeGroup="All" onSelectGroup={select} categoryCounts={new Map()} onOpenManager={()=>{}} bouquets={bouquets}/>))
    const group=host.querySelector('.category-section')!
    const rows=[...group.querySelectorAll<HTMLButtonElement>('.category-item-btn')]
    expect(rows).toHaveLength(4)
    for(const row of rows.slice(0,3)){
      expect(row.querySelector('.tabler-icon-sparkles')).toBeTruthy()
      expect(row.querySelector('.tabler-icon-home')).toBeNull()
    }
    expect(rows[3]!.querySelector('.tabler-icon-trophy')).toBeTruthy()
    await act(async()=>rows[0]!.click())
    expect(select).toHaveBeenCalledWith('bouquet:bad-0')
    expect(bouquets[0]!.icon).toBe('constructor')
  })

})
