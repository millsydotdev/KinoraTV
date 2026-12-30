// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { accordionTileGrid, LabAccordionTiles } from './LabAccordionTiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

test('accordion tile fixture has the pinned 13 by 11 forty-pixel grid and starts with Hours open',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<LabAccordionTiles/>))
    const cells=[...host.querySelectorAll<HTMLElement>('.kp-lab-accordion-grid-cell')]
    expect(accordionTileGrid).toEqual({columns:13,rows:11,cell:40})
    expect(cells).toHaveLength(143)
    expect(cells.find(cell=>cell.dataset.column==='6'&&cell.dataset.row==='5')?.style.opacity).toBe('1')
    expect(cells.find(cell=>cell.dataset.column==='0'&&cell.dataset.row==='0')?.style.opacity).toBe('0')
    expect(host.querySelector('.kp-accordion')?.hasAttribute('data-tiles')).toBe(true)
    expect(host.querySelector('.kp-accordion')?.hasAttribute('data-optical')).toBe(false)
    expect(host.querySelector('details.kp-disclosure-tile')).not.toBeNull()
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    expect(details.map(item=>item.open)).toEqual([true,false,false,false])
    expect(new Set(details.map(item=>item.name)).size).toBe(1)
    expect(details.map(item=>item.dataset.seam??'-')).toEqual(['-','bottom','both','top'])
    act(()=>{
      details[0]!.open=false;details[0]!.dispatchEvent(new Event('toggle'))
      details[1]!.open=true;details[1]!.dispatchEvent(new Event('toggle'))
    })
    expect(details.map(item=>item.open)).toEqual([false,true,false,false])
    expect(details.map(item=>item.dataset.seam??'-')).toEqual(['-','-','bottom','top'])
  }finally{act(()=>root.unmount());host.remove()}
})

test('multiple mode removes native single-open grouping and keeps Hours open when another tile opens',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<LabAccordionTiles multiple/>))
    const details=[...host.querySelectorAll<HTMLDetailsElement>('details')]
    expect(details.map(item=>item.open)).toEqual([true,false,false,false])
    expect(details.every(item=>!item.hasAttribute('name'))).toBe(true)
    act(()=>{details[1]!.open=true;details[1]!.dispatchEvent(new Event('toggle'))})
    expect(details.map(item=>item.open)).toEqual([true,true,false,false])
  }finally{act(()=>root.unmount());host.remove()}
})
