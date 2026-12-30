// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { PrismSegmentedControl } from './PrismSegmentedControl'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

test('segmented-control focus ring sits directly against the selected pill',()=>{
  const css=readFileSync('src/components/prism-controls/prism-segmented-control.css','utf8')
  expect(css).toMatch(/\.kp-segmented-choice:focus-visible\s*\{[^}]*outline-offset:0(?:px)?\s*;/)
  const fixture=readFileSync('src/components/prism-controls/components-parity-lab.css','utf8')
  expect(fixture).toMatch(/@media\s*\(forced-colors:none\)\s*\{[^}]*\.kp-component-parity-lab\[data-family='segmented'\] \.kp-segmented-choice:focus-visible\s*\{outline-color:#3291FF\}/)
})

const options=[
  {value:'day',label:'Day'},
  {value:'week',label:'Week'},
  {value:'month',label:'Month',disabled:true},
  {value:'year',label:'Year'},
]

test('segmented control exposes a radio group, one tab stop and a real named form value',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<form><PrismSegmentedControl label="Range" options={options} selected="week" name="range" onSelectionChange={()=>{}}/></form>))
    expect(host.querySelector('[role=radiogroup]')?.getAttribute('aria-label')).toBe('Range')
    const radios=[...host.querySelectorAll<HTMLButtonElement>('[role=radio]')]
    expect(radios.map(radio=>radio.getAttribute('aria-checked'))).toEqual(['false','true','false','false'])
    expect(radios.map(radio=>radio.tabIndex)).toEqual([-1,0,-1,-1])
    expect(radios[2]?.disabled).toBe(true)
    expect(new FormData(host.querySelector('form')!).get('range')).toBe('week')
  }finally{act(()=>root.unmount());host.remove()}
})

test('horizontal arrows wrap and skip disabled choices while Home and End select the bounds',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const change=vi.fn()
  try{
    act(()=>root.render(<PrismSegmentedControl label="Range" options={options} selected="week" onSelectionChange={change}/>))
    const radios=[...host.querySelectorAll<HTMLButtonElement>('[role=radio]')]
    act(()=>radios[1]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})))
    expect(change).toHaveBeenLastCalledWith('year');expect(document.activeElement).toBe(radios[3])
    act(()=>radios[3]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})))
    expect(change).toHaveBeenLastCalledWith('day')
    act(()=>radios[0]!.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})))
    expect(change).toHaveBeenLastCalledWith('year')
    act(()=>root.render(<PrismSegmentedControl label="Range" options={options} selected="year" onSelectionChange={change}/>))
    change.mockClear()
    const current=host.querySelector<HTMLButtonElement>('[role=radio][aria-checked=true]')!
    act(()=>current.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})))
    act(()=>current.click())
    expect(change).not.toHaveBeenCalled()
    const modified=new KeyboardEvent('keydown',{key:'ArrowLeft',ctrlKey:true,bubbles:true,cancelable:true})
    act(()=>current.dispatchEvent(modified))
    expect(change).not.toHaveBeenCalled()
  }finally{act(()=>root.unmount());host.remove()}
})

test('vertical orientation maps Up and Down and no selection leaves the first enabled radio tabbable',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const change=vi.fn()
  try{
    act(()=>root.render(<PrismSegmentedControl label="Range" options={options} selected={null} orientation="vertical" onSelectionChange={change}/>))
    const radios=[...host.querySelectorAll<HTMLButtonElement>('[role=radio]')]
    expect(radios.map(radio=>radio.tabIndex)).toEqual([0,-1,-1,-1])
    act(()=>radios[0]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true})))
    expect(change).toHaveBeenLastCalledWith('week')
  }finally{act(()=>root.unmount());host.remove()}
})
