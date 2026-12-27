// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { SegmentedRadioFixture } from './capture-segmented'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test.each(['icons', 'vertical'] as const)('keeps the %s demo as native form radios', variant => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    act(() => root.render(<SegmentedRadioFixture variant={variant} />))
    const group = container.querySelector('[role="radiogroup"]')
    expect(group).not.toBeNull()
    expect(group?.getAttribute('aria-label')).toBe(variant === 'icons' ? 'Layout' : 'Tools')
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(radios.map(radio => radio.value)).toEqual(variant === 'icons'
      ? ['list', 'grid', 'rows'] : ['select', 'crop', 'text', 'layers'])
    expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual([variant === 'icons' ? 'grid' : 'select'])
    expect(radios.every(radio => radio.name === (variant === 'icons' ? 'range' : 'tool'))).toBe(true)
    const form = radios[0]!.form!
    expect(new FormData(form).get(variant === 'icons' ? 'range' : 'tool')).toBe(variant === 'icons' ? 'grid' : 'select')
    act(() => radios.at(-1)!.click())
    expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual([variant === 'icons' ? 'rows' : 'layers'])
    expect(new FormData(form).get(variant === 'icons' ? 'range' : 'tool')).toBe(variant === 'icons' ? 'rows' : 'layers')
    if (variant === 'vertical') expect(container.querySelector('.segment-tool-hint')?.textContent).toBe('Group, mask and reorder')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

test('keeps the basic range demo labels, selection, and form owner aligned', () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    act(() => root.render(<SegmentedRadioFixture variant="basic" />))
    const group = container.querySelector('[role="radiogroup"]')
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(group?.getAttribute('aria-label')).toBe('Range')
    expect(radios.map(radio => radio.labels?.[0]?.textContent?.trim())).toEqual(['Day', 'Week', 'Month', 'Year'])
    expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual(['week'])
    expect(radios.every(radio => radio.form === radios[0]?.form)).toBe(true)
    expect(container.querySelector('.segment-value')?.textContent?.trim()).toBe('52.1 km')
    expect(container.querySelector('.segment-caption')?.textContent?.trim()).toBe('Distance this week')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

test('disabled option remains visible and is excluded from native form submission', () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    act(() => root.render(<SegmentedRadioFixture variant="icons" disabledValue="rows" />))
    const rows = container.querySelector<HTMLInputElement>('input[value="rows"]')!
    expect(rows.disabled).toBe(true)
    expect(rows.labels?.[0]?.textContent?.trim()).toBe('Rows')
    expect(new FormData(rows.form!).get('range')).toBe('grid')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})
