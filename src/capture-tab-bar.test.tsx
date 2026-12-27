// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { TabBarComparison } from './capture-tab-bar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(mode: 'basic' | 'lens') {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(<TabBarComparison mode={mode} />))
  return { container, root }
}

test('basic Tab Bar keeps accessible tabs, matched labels and linked selected panel', () => {
  const { container, root } = mount('basic')
  try {
    const list = container.querySelector('[role="tablist"]')!
    const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(list.getAttribute('aria-label')).toBe('Music library')
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['Music', 'Library', 'Saved', 'Profile'])
    expect(tabs.every(tab => tab.querySelector('svg')?.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(tabs.filter(tab => tab.getAttribute('aria-selected') === 'true').map(tab => tab.textContent?.trim())).toEqual(['Music'])
    expect(tabs.filter(tab => tab.tabIndex === 0)).toEqual([tabs[0]])
    expect([...container.querySelectorAll('[role="tabpanel"]')].map(panel => panel.textContent?.trim())).toEqual(['Music', 'Library', 'Saved', 'Profile'])
    act(() => tabs[2]!.click())
    expect(tabs.filter(tab => tab.getAttribute('aria-selected') === 'true')).toEqual([tabs[2]])
    expect(container.querySelector<HTMLDivElement>(`#${tabs[2]!.getAttribute('aria-controls')}`)?.hidden).toBe(false)
    expect(container.querySelector<HTMLDivElement>(`#${tabs[0]!.getAttribute('aria-controls')}`)?.hidden).toBe(true)
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

test('lens variants remain independent tab lists and use arrow-key selection', () => {
  const { container, root } = mount('lens')
  try {
    const lists = [...container.querySelectorAll<HTMLElement>('[role="tablist"]')]
    expect(lists.map(list => list.getAttribute('aria-label'))).toEqual(['Frosted lens', 'Liquid lens'])
    const first = [...lists[0]!.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const second = [...lists[1]!.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(first.map(tab => tab.textContent?.trim())).toEqual(['Home', 'Search', 'Inbox', 'Profile'])
    act(() => {
      first[0]!.focus()
      first[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(first[1]!.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(first[1])
    expect(second[0]!.getAttribute('aria-selected')).toBe('true')
    act(() => second[3]!.click())
    expect(second[3]!.getAttribute('aria-selected')).toBe('true')
    expect(first[1]!.getAttribute('aria-selected')).toBe('true')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

test('RTL ArrowRight follows the RTL visual order', () => {
  const previous = document.documentElement.dir
  document.documentElement.dir = 'rtl'
  const { container, root } = mount('basic')
  try {
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    act(() => {
      tabs[0]!.focus()
      tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(tabs[3]!.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs[3])
  } finally {
    act(() => root.unmount())
    container.remove()
    document.documentElement.dir = previous
  }
})

test('reference palette is explicit and decorative icon never owns the label geometry', () => {
  const container=document.body.appendChild(document.createElement('div'))
  const root=createRoot(container)
  try {
    act(()=>root.render(<TabBarComparison mode="lens" />))
    expect(container.querySelector('main')?.dataset.tabbarPalette).toBe('kinora')
    act(()=>root.render(<TabBarComparison mode="lens" palette="reference" />))
    expect(container.querySelector('main')?.dataset.tabbarPalette).toBe('reference')
    for(const item of container.querySelectorAll('[role="tab"]')){
      expect(item.querySelector(':scope > span[aria-hidden="true"] svg')).not.toBeNull()
      expect(item.querySelector(':scope > span:not([aria-hidden])')?.textContent).toBe(item.textContent)
    }
  } finally { act(()=>root.unmount()); container.remove() }
})
