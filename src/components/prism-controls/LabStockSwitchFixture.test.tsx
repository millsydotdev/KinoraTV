// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { LabStockSwitchFixture } from './LabStockSwitchFixture'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

test('stock Switch fixture is isolated, source-labelled, medium-sized, and toggles only its own state',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<LabStockSwitchFixture renderLens={()=> <span data-stock-lens="true"/>}/>))
    const stage=host.querySelector('[data-sample="stock-setting-switch"]')!
    const button=stage.querySelector<HTMLButtonElement>('[role="switch"]')!
    const label=stage.querySelector('label')!
    expect(stage).not.toBeNull()
    expect(button.getAttribute('aria-checked')).toBe('true')
    const labelParts=[...label.querySelectorAll('span')]
    expect(labelParts.map(part=>part.textContent)).toEqual(['Notifications','Banners and sounds'])
    expect(button.style.getPropertyValue('--ks-height')).toBe('28px')
    expect(stage.querySelector('[data-stock-lens="true"]')).not.toBeNull()
    act(()=>button.click())
    expect(button.getAttribute('aria-checked')).toBe('false')
    expect(stage.querySelector('[data-stock-lens="true"]')).not.toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})
