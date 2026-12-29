// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({backdrop:true,enabled:false}))
vi.mock('./ReferenceControlBend',()=>({useReferenceControlPolicy:()=>({backdrop:state.backdrop,motion:false})}))
vi.mock('./referenceInputMaterial',()=>({useInputOpticalRole:(_owner:unknown,enabled:boolean)=>{state.enabled=enabled;return null}}))
import {PrismReferenceInput} from './PrismReferenceInput'
it('admits passive disabled material while preserving native activation and fallback',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),click=vi.fn(),change=vi.fn()
 const render=async(disabled:boolean)=>act(async()=>root.render(<PrismReferenceInput referenceStudy disabled={disabled} aria-disabled={disabled||undefined} defaultValue="owned" onClick={click} onChange={change}/>))
 try{
  await render(true);const input=host.querySelector('input')!
  expect(state.enabled).toBe(true);expect(input.disabled).toBe(true);expect(input.getAttribute('aria-disabled')).toBe('true')
  input.click();input.focus();expect(document.activeElement).not.toBe(input);expect(click).not.toHaveBeenCalled();expect(change).not.toHaveBeenCalled()
  expect(host.querySelector('button.ds-input-clear-target')).toBeNull();expect(host.querySelector('canvas')).toBeNull()
  state.backdrop=false;await render(true);expect(state.enabled).toBe(false);expect(input.disabled).toBe(true)
  state.backdrop=true;await render(false);expect(host.querySelector('input')).toBe(input);input.click();expect(click).toHaveBeenCalledTimes(1)
  await render(true);input.click();expect(click).toHaveBeenCalledTimes(1)
 }finally{await act(async()=>root.unmount());host.remove();state.backdrop=true}
})
