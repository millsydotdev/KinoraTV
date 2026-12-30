// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, expect, vi } from 'vitest'
import { PrismAccordion, PrismCounter, PrismProgress } from './PrismDisclosure'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('disclosure is native, counters are quiet by default, and progress exposes only actual values', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (percent?: number) => act(() => root.render(<>
    <PrismAccordion label="Details" groupName="test-details" items={[{key:'example',label:'Audio',panel:'Original audio'}]} />
    <PrismCounter label="Downloads" formattedValue="3 files" />
    <PrismProgress label="Download progress" percent={percent} />
  </>))
  try {
    render(32)
    expect(host.querySelector('details')?.getAttribute('name')).toBe('test-details')
    expect(host.querySelector('summary')?.textContent).toBe('Audio')
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Downloads 3 files')
    expect(host.querySelector('.kp-counter')?.hasAttribute('aria-live')).toBe(false)
    expect(host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('32')
    render(NaN)
    expect(host.querySelector('[role=progressbar]')?.hasAttribute('aria-valuenow')).toBe(false)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('numeric counter rolls changed digits but exposes one immediately updated formatted value',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const render=(value:number,locales='en-US',announce=false,follow=false)=>act(()=>root.render(<PrismCounter label="Distance" value={value} locales={locales} format={{maximumFractionDigits:1}} announce={announce} follow={follow}/>))
  try{
    render(52.1)
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 52.1')
    expect(host.querySelector('.kp-counter-visual')?.getAttribute('aria-hidden')).toBe('true')
    render(8.4)
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 8.4')
    expect(host.querySelector('.kp-counter-wheel-up')).not.toBeNull()
    render(52.1,'en-US',true,true)
    render(8.4,'en-US',true,true)
    expect(host.querySelector('.kp-counter-wheel-down')).not.toBeNull()
    expect(host.querySelector('.kp-counter-wheel-up')).toBeNull()
    render(2480,'de-DE')
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 2.480')
  }finally{act(()=>root.unmount());host.remove()}
})



test('counter rolls each integer place and fraction independently, and rapid retarget replaces the old reel',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const render=(value:number,locales='en-US')=>act(()=>root.render(<PrismCounter label="Distance" value={value} locales={locales} format={{maximumFractionDigits:1}}/>))
  try{
    render(52.1)
    render(8.4)
    expect(host.querySelector('[data-counter-place="integer-0"]')?.getAttribute('data-counter-from')).toBe('2')
    expect(host.querySelector('[data-counter-place="integer-0"]')?.getAttribute('data-counter-to')).toBe('8')
    expect(host.querySelector('[data-counter-place="fraction-0"]')?.getAttribute('data-counter-from')).toBe('1')
    expect(host.querySelector('[data-counter-place="fraction-0"]')?.getAttribute('data-counter-to')).toBe('4')
    expect(host.querySelector('[data-counter-place="integer-1"]')).toBeNull()
    render(2480)
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 2,480')
    expect([...host.querySelectorAll<HTMLElement>('.kp-counter-digit')].map(el=>el.dataset.counterTo)).toEqual(['0'])
    expect(host.querySelector('[data-counter-to="0"]')?.getAttribute('data-counter-from')).toBe('8')
  }finally{act(()=>root.unmount());host.remove()}
})

test('reference counter direction defaults forward; numeric following is opt-in',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismCounter label="Count" value={9} locales="en-US"/>))
    act(()=>root.render(<PrismCounter label="Count" value={1} locales="en-US"/>))
    expect(host.querySelector('.kp-counter-wheel-up')).not.toBeNull()
    act(()=>root.render(<PrismCounter label="Count" value={9} locales="en-US" follow/>))
    act(()=>root.render(<PrismCounter label="Count" value={1} locales="en-US" follow/>))
    expect(host.querySelector('.kp-counter-wheel-down')).not.toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('counter uses locale decimal and grouping while keeping the exact spoken value',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismCounter label="Distance" value={52.1} locales="de-DE" format={{maximumFractionDigits:1}}/>))
    act(()=>root.render(<PrismCounter label="Distance" value={52.4} locales="de-DE" format={{maximumFractionDigits:1}}/>))
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 52,4')
    expect(host.querySelector('[data-counter-place="fraction-0"]')?.getAttribute('data-counter-from')).toBe('1')
    expect(host.querySelector('[data-counter-place="fraction-0"]')?.getAttribute('data-counter-to')).toBe('4')
  }finally{act(()=>root.unmount());host.remove()}
})

test('numeric counter becomes static when reduced motion is requested',()=>{
  const media={matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}
  vi.stubGlobal('matchMedia',vi.fn(()=>media))
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismCounter label="Distance" value={52.1} locales="en-US"/>))
    act(()=>root.render(<PrismCounter label="Distance" value={8.4} locales="en-US"/>))
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Distance 8.4')
    expect(host.querySelector('.kp-counter-wheel')).toBeNull()
    expect(host.querySelector('.kp-counter-visual')?.textContent).toBe('8.4')
  }finally{act(()=>root.unmount());host.remove();vi.unstubAllGlobals()}
})

test('tile fallback preserves a 60 percent tinted frost and the source rim without an optical canvas',()=>{
  const css=readFileSync('src/components/prism-controls/prism-disclosure-optical.css','utf8')
  expect(css).toContain('var(--surface-card) 60%,transparent')
  expect(css).toContain('color-mix(in srgb,currentColor 8%,transparent)')
  expect(css).toContain('blur(10.25px) saturate(150%)')
  expect(css).toContain('> .kp-disclosure-tile > summary')
  expect(css).toContain('> .kp-disclosure-tile[open] > summary {background:transparent}')
})

test('Appearance reduced-motion token keeps the numeric counter static',async()=>{
  const rootElement=document.documentElement,previous=rootElement.getAttribute('data-motion')
  rootElement.setAttribute('data-motion','reduce')
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    await act(async()=>{root.render(<PrismCounter label="Count" value={9} locales="en-US"/>);await Promise.resolve()})
    await act(async()=>{root.render(<PrismCounter label="Count" value={1} locales="en-US"/>);await Promise.resolve()})
    expect(host.querySelector('.kp-counter-wheel')).toBeNull()
    expect(host.querySelector('.kp-counter-sr')?.textContent).toBe('Count 1')
  }finally{
    act(()=>root.unmount());host.remove()
    if(previous===null)rootElement.removeAttribute('data-motion');else rootElement.setAttribute('data-motion',previous)
  }
})

test('tile accordion opens the authored default item and groups to one open item by default',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const items=[{key:'hours',label:'Hours',panel:'From dawn until sunset'},{key:'zakat',label:'Zakat',panel:'One fortieth'}]
  try{
    act(()=>root.render(<>
      <PrismAccordion tiles label="First" items={items} defaultValue={['hours']}/>
      <PrismAccordion tiles label="Second" items={items} defaultValue={['zakat']}/>
    </>))
    const groups=[...host.querySelectorAll('details')]
    expect(groups.map(item=>item.open)).toEqual([true,false,false,true])
    const names=groups.map(item=>item.getAttribute('name'))
    expect(names[0]).toBeTruthy();expect(names[1]).toBe(names[0])
    expect(names[2]).toBeTruthy();expect(names[3]).toBe(names[2])
    expect(names[0]).not.toBe(names[2])
  }finally{act(()=>root.unmount());host.remove()}
})

test('tile accordion can explicitly opt into multiple open items',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  try{
    act(()=>root.render(<PrismAccordion tiles multiple label="Questions" defaultValue={['a','b']} items={[
      {key:'a',label:'A',panel:'Answer A'},{key:'b',label:'B',panel:'Answer B'},
    ]}/>))
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    expect(details.map(item=>item.open)).toEqual([true,true])
    expect(details.every(item=>item.getAttribute('name')===null)).toBe(true)
  }finally{act(()=>root.unmount());host.remove()}
})

test('optical accordion opts in per tile while closed and open tiles keep the native summary', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    act(() => root.render(<PrismAccordion label="Questions" optical={{ scene: null, radius: 18 }} items={[
      { key: 'closed', label: 'Closed question', panel: 'Closed answer' },
      { key: 'open', label: 'Open question', panel: 'Open answer' },
    ]} />))
    const shells = [...host.querySelectorAll<HTMLElement>('.kp-disclosure-optical-shell')]
    const tiles = shells.map(shell => shell.querySelector<HTMLDetailsElement>(':scope > details.kp-disclosure-optical')!)
    expect(tiles).toHaveLength(2)
    expect(tiles.map(tile => tile.open)).toEqual([false, false])
    expect(shells.every(shell => shell.firstElementChild?.classList.contains('kp-scene-face'))).toBe(true)
    expect(tiles.map(tile => tile.querySelector(':scope > summary')?.textContent)).toEqual([
      'Closed question', 'Open question',
    ])
    act(() => { tiles[1]!.open = true })
    expect(tiles.map(tile => tile.open)).toEqual([false, true])
    expect(shells[1]!.querySelector(':scope > .kp-scene-face')).not.toBeNull()
    expect(tiles[1]!.querySelector(':scope > .kp-disclosure-content')?.textContent).toBe('Open answer')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('opening a native tile releases the adjoining seams and closing restores the stack', () => {
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host)
  try {
    const items=['One','Two','Three'].map(label=>({label,key:label,panel:'Answer'}))
    act(()=>root.render(<PrismAccordion tiles optical={{scene:null}} label="Help" items={items}/>))
    const joins=()=>[...host.querySelectorAll<HTMLElement>('.kp-disclosure-optical-shell')].map(row=>row.dataset.seam??'-')
    const middle=host.querySelectorAll('details')[1]!
    expect(joins()).toEqual(['bottom','both','top'])
    act(()=>{middle.open=true;middle.dispatchEvent(new Event('toggle'))})
    expect(joins()).toEqual(['-','-','-'])
    expect(host.querySelectorAll('details')[1]).toBe(middle)
    act(()=>{middle.open=false;middle.dispatchEvent(new Event('toggle'))})
    expect(joins()).toEqual(['bottom','both','top'])
  } finally { act(()=>root.unmount());host.remove() }
})

test('controlled accordion keeps the owner value authoritative and reports requested changes',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const onValueChange=vi.fn()
  const items=[{key:'hours',label:'Hours',panel:'Hours panel'},{key:'zakat',label:'Zakat',panel:'Zakat panel'}]
  const render=(value:readonly string[])=>act(()=>root.render(<PrismAccordion label="Help" items={items} value={value} onValueChange={onValueChange}/>))
  try{
    render(['hours'])
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    expect(details.map(item=>item.open)).toEqual([true,false])
    act(()=>host.querySelectorAll('summary')[0]!.click())
    expect(onValueChange).toHaveBeenCalledWith([])
    expect(details.map(item=>item.open)).toEqual([true,false])
    render(['zakat'])
    expect(details.map(item=>item.open)).toEqual([false,true])
  }finally{act(()=>root.unmount());host.remove()}
})

test('noncollapsible accordion keeps the open item expanded and exposes its trigger as disabled',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismAccordion label="Help" collapsible={false} defaultValue={['hours']} items={[
      {key:'hours',label:'Hours',panel:'Hours panel'},{key:'zakat',label:'Zakat',panel:'Zakat panel'},
    ]}/>))
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    const summary=details[0]!.querySelector('summary')!
    expect(details[0]!.open).toBe(true)
    expect(summary.getAttribute('aria-disabled')).toBe('true')
    act(()=>summary.click())
    expect(details[0]!.open).toBe(true)
  }finally{act(()=>root.unmount());host.remove()}
})

test('disabled accordion roots and items stay tabbable but do not toggle',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<>
      <PrismAccordion label="Disabled root" disabled items={[{key:'root',label:'Root disabled',panel:'Root panel'}]}/>
      <PrismAccordion label="Disabled item" items={[{key:'item',label:'Item disabled',panel:'Item panel',disabled:true}]}/>
    </>))
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    const summaries=[...host.querySelectorAll('summary')]
    expect(summaries.map(item=>item.tabIndex)).toEqual([0,0])
    expect(summaries.map(item=>item.getAttribute('aria-disabled'))).toEqual(['true','true'])
    act(()=>{summaries[0]!.click();summaries[1]!.click()})
    expect(details.map(item=>item.open)).toEqual([false,false])
  }finally{act(()=>root.unmount());host.remove()}
})
