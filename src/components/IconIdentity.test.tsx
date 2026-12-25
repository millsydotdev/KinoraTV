// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { Icon, resolveIconName, type IconName } from './Icon'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

it('renders known icon identities and rejects inherited or unknown raw names to a neutral help mark', async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 try{
  const invalid=['constructor','__proto__','unknown-imported-icon']
  for(const v of invalid)expect(resolveIconName(v,'sparkles')).toBe('sparkles')
  await act(async()=>root.render(<><Icon name="home"/>{invalid.map(name=><Icon key={name} name={name as IconName}/>)}<Icon name="adjustments"/></>))
  const marks=[...host.querySelectorAll('svg')]
  expect(marks).toHaveLength(5)
  expect(marks[0]!.classList.contains('tabler-icon-home')).toBe(true)
  for(const mark of marks.slice(1,4)){
   expect(mark.classList.contains('tabler-icon-help-circle')).toBe(true)
   expect(mark.classList.contains('tabler-icon-home')).toBe(false)
  }
  expect(marks[4]!.classList.contains('tabler-icon-adjustments-horizontal')).toBe(true)
 }finally{await act(async()=>root.unmount());host.remove()}
})
