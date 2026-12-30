// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { Input } from '../design-system/Input'
import { PrismInput } from './PrismControls'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('stock PrismInput defaults to a clear action when a text value is present',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismInput aria-label="Email" defaultValue="hello@example.test"/>))
    const field=host.querySelector<HTMLInputElement>('input')!
    const clear=host.querySelector<HTMLButtonElement>('button.ds-input-clear-target')!
    expect(clear).toBeTruthy()
    act(()=>clear.click())
    expect(field.value).toBe('')
  }finally{act(()=>root.unmount());host.remove()}
})

test('PrismInput still honors an explicit clearable false override',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismInput aria-label="Email" defaultValue="hello@example.test" clearable={false}/>))
    expect(host.querySelector('button.ds-input-clear-target')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('PrismInput forwards a localized Clear name without changing the field or the native Clear contract', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const cleared = vi.fn()
  const render = (clearLabel?: string) => act(() => root.render(
    <div dir="rtl" lang="ar">
      <PrismInput label="عنوان الخادم" dir="ltr" defaultValue="media.example.invalid/قنوات"
        clearable clearLabel={clearLabel} onClear={cleared} />
    </div>,
  ))
  try {
    render()
    const field = host.querySelector('input')!
    const clear = host.querySelector<HTMLButtonElement>('button.ds-input-clear-target')!
    expect(clear.getAttribute('aria-label')).toBe('Clear input')
    render('  ')
    expect(clear.getAttribute('aria-label')).toBe('Clear input')
    render('مسح الإدخال')
    expect(host.querySelector('button')).toBe(clear)
    expect(clear.getAttribute('aria-label')).toBe('مسح الإدخال')
    expect(clear.querySelector('svg')).not.toBeNull()
    expect(field.hasAttribute('clearlabel')).toBe(false)
    expect(field.dir).toBe('ltr')
    expect(field.value).toBe('media.example.invalid/قنوات')
    expect(host.querySelector('label')!.htmlFor).toBe(field.id)
    act(() => { clear.focus(); clear.click() })
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
    expect(host.querySelector('button')).toBeNull()
    expect(host.querySelector('.ds-input-clear-target')?.getAttribute('aria-hidden')).toBe('true')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('Input describes only its mounted message and retains caller context through recovery', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (error?: string) => act(() => root.render(
    <>
      <p id="owner-context">Local collection</p>
      <Input id="name" label="Name" helperText="Use a short name" error={error} aria-describedby="owner-context" />
    </>,
  ))
  try {
    render('Name required')
    const field = host.querySelector('input')!
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(host.querySelector('[role="alert"]')?.id).toBe('name-error')
    expect(field.getAttribute('aria-describedby')).toBe('name-error owner-context')
    expect(host.querySelector('#name-helper')).toBeNull()
    render()
    expect(host.querySelector('input')).toBe(field)
    expect(field.getAttribute('aria-invalid')).toBe('false')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(field.getAttribute('aria-describedby')).toBe('name-helper owner-context')
    expect(host.querySelector('#name-helper')?.textContent).toBe('Use a short name')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
