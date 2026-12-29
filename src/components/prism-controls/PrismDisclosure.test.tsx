// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, expect } from 'vitest'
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
    expect(host.querySelector('.kp-counter')?.textContent).toBe('Downloads 3 files')
    expect(host.querySelector('.kp-counter')?.hasAttribute('aria-live')).toBe(false)
    expect(host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('32')
    render(NaN)
    expect(host.querySelector('[role=progressbar]')?.hasAttribute('aria-valuenow')).toBe(false)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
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
