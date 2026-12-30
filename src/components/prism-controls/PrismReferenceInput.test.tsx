// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { PrismReferenceInput, referenceInputSizes } from './PrismReferenceInput'
import { defaultSpatialMaterial,resolveMaterial } from '../../lib/material'
import { defaultAppearance,resolveAppearance,SPATIAL_ENVIRONMENTS } from '../../lib/theme'

const inputPolicy = vi.hoisted(() => ({ motion: false }))
vi.mock('./ReferenceControlBend', () => ({ useReferenceControlPolicy: () => ({ backdrop: false, motion: inputPolicy.motion }) }))

function publishStockInputRole(owner:HTMLElement){
  const material=resolveMaterial({...defaultSpatialMaterial,values:{...defaultSpatialMaterial.values,tier:'full'},
    surfaces:{...defaultSpatialMaterial.surfaces,content:{tier:'full',blur:8}}})
  const palette=resolveAppearance({theme:'slate',themeMode:'slate',accent:'teal',customAccent:'#0b7d74',
    appearance:{...defaultAppearance,accentIntensity:.62,secondaryAccentMode:'custom',secondaryAccent:SPATIAL_ENVIRONMENTS[0].secondary,environmentTint:SPATIAL_ENVIRONMENTS[0].tint}}).tokens
  Object.assign(owner.dataset,{referenceStudy:'true'})
  const tokens = {...material.tokens,...palette}
  const retained = Array.from(owner.style).filter(key => !(key in tokens)).map(key => key + ':' + owner.style.getPropertyValue(key) + (owner.style.getPropertyPriority(key) ? '!important' : ''))
  const declarations = Object.entries(tokens).map(([key, value]) => key + ':' + value)
  owner.style.cssText = [...retained, ...declarations].join(';')
  return material
}

it('retains the real native field, reference sizes, localized clear and form/reset owner', async () => {
  expect(Object.values(referenceInputSizes).map(size => [size.height,size.font,size.icon,size.padding])).toEqual([[32,13,14,12],[40,14,16,16],[48,16,18,18]])
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host), ref=createRef<HTMLInputElement>(), clear=vi.fn()
  try {
    await act(async()=>root.render(<form><PrismReferenceInput ref={ref} name="collection" label="Collection" defaultValue="Owned"
      size="small" clearLabel="Clear collection" optical={false} onClear={clear} /></form>))
    const input=ref.current!,form=host.querySelector('form')!,shell=host.querySelector<HTMLElement>('.kp-reference-input-shell')!
    expect(input).toBe(host.querySelector('input'))
    expect(shell.style.getPropertyValue('--kp-ref-input-face')).toBe('32px')
    expect(shell.dataset.referenceOptical).toBe('fallback')
    expect(new FormData(form).get('collection')).toBe('Owned')
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Clear collection"]')!.click())
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[aria-label="Clear collection"]')).toBeNull()
    expect(new FormData(form).get('collection')).toBe('')
    await act(async()=>{form.reset();await new Promise(resolve=>setTimeout(resolve,0))})
    expect(input.value).toBe('Owned')
    expect(host.querySelector('[aria-label="Clear collection"]')).not.toBeNull()
  } finally {await act(async()=>root.unmount());host.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('uses the pinned Mail01 glyph and large-input 18px geometry in the comparison fixture',()=>{
  const lab=readFileSync('src/components/prism-controls/LabInputStudy.tsx','utf8')
  const css=readFileSync('src/components/prism-controls/PrismReferenceInput.css','utf8')
  const input=readFileSync('src/components/prism-controls/PrismReferenceInput.tsx','utf8')
  expect(lab).toContain('size="large"')
  expect(lab).toContain('viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5"')
  expect(lab).toContain('d="M2 6L8.91302 9.91697C11.4616 11.361 12.5384 11.361 15.087 9.91697L22 6"')
  expect(lab).toContain('d="M2.01577 13.4756C2.08114 16.5412 2.11383 18.0739 3.24496 19.2094C4.37608 20.3448 5.95033 20.3843 9.09883 20.4634C11.0393 20.5122 12.9607 20.5122 14.9012 20.4634C18.0497 20.3843 19.6239 20.3448 20.7551 19.2094C21.8862 18.0739 21.9189 16.5412 21.9842 13.4756C22.0053 12.4899 22.0053 11.5101 21.9842 10.5244C21.9189 7.45886 21.8862 5.92609 20.7551 4.79066C19.6239 3.65523 18.0497 3.61568 14.9012 3.53657C12.9607 3.48781 11.0393 3.48781 9.09882 3.53656C5.95033 3.61566 4.37608 3.65521 3.24495 4.79065C2.11382 5.92608 2.08114 7.45885 2.01576 10.5244C1.99474 11.5101 1.99475 12.4899 2.01577 13.4756Z"')
  expect(lab).not.toContain('strokeLinecap=')
  expect(referenceInputSizes.large.icon).toBe(18)
  expect(input).toContain("'--kp-ref-input-icon': s.icon + 'px'")
  expect(css).toContain('.kp-reference-input-shell .ds-input-adornment svg,.kp-reference-input-shell svg.ds-input-icon {inline-size:var(--kp-ref-input-icon);block-size:var(--kp-ref-input-icon)}')
})

it('keeps controlled readonly/error semantics and does not invent a Clear action', async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try {
    await act(async()=>root.render(<PrismReferenceInput referenceStudy optical={false} value="Caller" label="Name" readOnly error="Check name" />))
    const input=host.querySelector('input')!, error=host.querySelector('[role="alert"]')!
    expect(input.readOnly).toBe(true)
    expect(input.value).toBe('Caller')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toContain(error.id)
    expect(error.textContent).toBe('Check name')
    expect(host.querySelector('button.ds-input-clear-target')).toBeNull()
  } finally {await act(async()=>root.unmount());host.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('uses the pinned ease on each Input shake keyframe, preserving the 200ms timeline', async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previousAct=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  inputPolicy.motion=true
  const animate=vi.spyOn(HTMLElement.prototype,'animate').mockImplementation(() => ({cancel:vi.fn()} as unknown as Animation))
  try {
    await act(async()=>root.render(<PrismReferenceInput aria-label="Email" optical={false}/>))
    const input=host.querySelector<HTMLInputElement>('input')!
    await act(async()=>input.dispatchEvent(new Event('invalid',{bubbles:true,cancelable:true})))
    expect(animate).toHaveBeenCalled()
    const [frames,timing]=animate.mock.calls[0]!
    expect(frames).toEqual([
      {transform:'translateX(0px)',easing:'cubic-bezier(.42,0,1,1)'},
      {transform:'translateX(-2px)',easing:'cubic-bezier(.42,0,1,1)'},
      {transform:'translateX(2px)',easing:'cubic-bezier(.42,0,1,1)'},
      {transform:'translateX(-2px)',easing:'cubic-bezier(.42,0,1,1)'},
      {transform:'translateX(2px)',easing:'cubic-bezier(.42,0,1,1)'},
      {transform:'translateX(0px)',easing:'cubic-bezier(.42,0,1,1)'},
    ])
    expect(timing).toEqual({duration:200})
  } finally { await act(async()=>root.unmount()); animate.mockRestore(); inputPolicy.motion=false; host.remove(); (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previousAct }
})

it('measures the real middle Clear button without painting the password or end adornment',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  // Happy DOM does not perform layout. The actual mounted native elements
  // report authored rects, exercising geometry/owner transitions, not paint.
  const original=HTMLElement.prototype.getBoundingClientRect
  const rect=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    if(this.classList.contains('kp-reference-input-shell'))return new DOMRect(10,20,300,100)
    if(this.classList.contains('ds-input-container'))return new DOMRect(20,40,288,48)
    if(this.matches('button.ds-input-clear-target'))return new DOMRect(210,40,48,48)
    return original.call(this)
  })
  vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
  try{
    await act(async()=>root.render(<PrismReferenceInput label="Password" type="password" defaultValue="owned-fixture"
      clearLabel="Clear password" size="large" optical={false} endAdornment=".example" />))
    const face=(kind:string)=>host.querySelector<HTMLElement>('[data-reference-face="'+kind+'"]')!
    const password=host.querySelector<HTMLInputElement>('input')!
    expect(face('drop').style.left).toBe('200px')
    expect(face('body').style.width).toBe('178px')
    expect(face('tail').style.left).toBe('260px')
    expect(face('tail').style.width).toBe('38px')
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Show password"]')!.click())
    expect(password.type).toBe('text')
    expect(face('drop').style.left).toBe('200px')
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Clear password"]')!.click())
    expect(password.value).toBe('')
    expect(document.activeElement).toBe(password)
    expect(face('drop').hidden).toBe(true)
    expect(face('tail').hidden).toBe(true)
    expect(face('body').style.width).toBe('288px')
    expect(host.querySelector('[aria-label="Hide password"]')).not.toBeNull()
  } finally {await act(async()=>root.unmount());host.remove();rect.mockRestore();vi.unstubAllGlobals();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('preserves native Clear focus when the actual button cannot qualify a decorative drop',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const original=HTMLElement.prototype.getBoundingClientRect
  const rect=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    if(this.classList.contains('kp-reference-input-shell'))return new DOMRect(10,20,300,100)
    if(this.classList.contains('ds-input-container'))return new DOMRect(20,40,288,48)
    if(this.matches('button.ds-input-clear-target'))return new DOMRect(280,40,20,48)
    return original.call(this)
  })
  vi.stubGlobal('ResizeObserver',class {observe(){}unobserve(){}disconnect(){}})
  try{
    await act(async()=>root.render(<PrismReferenceInput label="Name" defaultValue="Owned" size="large" optical={false}/>))
    const shell=host.querySelector<HTMLElement>('.kp-reference-input-shell')!,button=host.querySelector<HTMLButtonElement>('button.ds-input-clear-target')!
    await act(async()=>button.focus())
    expect(document.activeElement).toBe(button)
    expect(shell.dataset.referenceGeometryReady).toBe('true')
    expect(shell.dataset.referenceDropReady).toBe('false')
    expect(host.querySelector<HTMLElement>('[data-reference-face="drop"]')?.hidden).toBe(true)
    const css=readFileSync('src/components/prism-controls/PrismReferenceInput.css','utf8')
    expect(css).toMatch(/\.kp-reference-input-shell button\.ds-input-clear-target:focus-visible\s*\{outline:2px/)
    expect(css).toMatch(/\[data-reference-drop-ready="true"\] button\.ds-input-clear-target:focus-visible\s*\{outline:none/)
    expect(css).not.toMatch(/\[data-reference-geometry-ready="true"\] button\.ds-input-clear-target:focus-visible\s*\{outline:none/)
  }finally{await act(async()=>root.unmount());host.remove();rect.mockRestore();vi.unstubAllGlobals();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('uses edge-aligned stock label geometry and preserves an accessible input target',()=>{
  const css=readFileSync('src/components/prism-controls/PrismReferenceInput.css','utf8')
  expect(css).toMatch(/\.kp-reference-input-shell \.ds-field-label\s*\{[^}]*font-size:calc\(16px \* var\(--type-scale-body,1\)\)[^}]*padding-inline:0/)
  expect(css).toMatch(/\.kp-reference-input-shell \.kp-reference-input\s*\{[^}]*gap:2px/)
  expect(css).toMatch(/\.kp-reference-input-shell \.ds-input-container \.ds-input\s*\{[^}]*min-block-size:max\(44px,calc\(var\(--kp-ref-input-face\) - 2px\)\)/)
})

it('admits only strict computed Full content input material with calibrated role pigment',async()=>{
  const {readInputOpticalRole}=await import('./referenceInputMaterial')
  const owner=document.createElement('div');document.body.append(owner)
  try{
    Object.assign(owner.dataset,{theme:'slate',mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',prismContentTier:'full',materialTier:'full',motion:'full',prismAppearanceChoice:'spatial-glass'})
    const material=publishStockInputRole(owner)
    expect(readInputOpticalRole(owner,owner)?.settings).toMatchObject({material:'hybrid',tint:[52,57,65],frost:3.5,strength:(material.surfaces.content.effective.edge+material.surfaces.content.effective.depth)/2})
    expect(readInputOpticalRole(owner,owner)?.settings.tintAmount).toBeCloseTo(.7426)
    owner.style.setProperty('--material-content-filter-effective','saturate(1.3) blur(20junk)')
    expect(readInputOpticalRole(owner,owner)).toBeNull()
    owner.style.setProperty('--material-content-filter-effective',material.tokens['--material-content-filter-effective']!)
    owner.style.setProperty('--material-content-tier-effective','balanced')
    expect(readInputOpticalRole(owner,owner)).toBeNull()
    publishStockInputRole(owner)
    for(const key of ['tint','highlight','reflection','shadow','elevation','ambient','saturation']){
      const property='--material-content-'+key+'-effective'
      owner.style.setProperty(property,'0')
      expect(readInputOpticalRole(owner,owner)).toBeNull()
      owner.style.setProperty(property,material.tokens[property]!)
    }
    expect(readInputOpticalRole(owner,owner)).not.toBeNull()
    owner.style.setProperty('--material-tint-color','#abcdef')
    expect(readInputOpticalRole(owner,owner)).toBeNull()
    publishStockInputRole(owner);owner.dataset.prismAppearanceChoice='custom-roles'
    expect(readInputOpticalRole(owner,owner)).toBeNull()
  }finally{owner.remove()}
})

it('unregistered scene never publishes an optical frame; static native form remains visible',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  try{
    await act(async()=>root.render(<PrismReferenceInput label="Email" scene={null} size="large" name="email" defaultValue="local@example.test"/>))
    expect(host.querySelector('input')?.value).toBe('local@example.test')
    expect(host.querySelector('[data-optical-ready]')).toBeNull()
    expect(host.querySelector('.kp-reference-input-canvas')).toBeNull()
    const css=readFileSync('src/components/prism-controls/PrismReferenceInput.css','utf8')
    expect(css).toContain('inset -2px 0 1px');expect(css).toContain('0 0 0 .65px rgb(0 0 0 / .13)')
    expect(css).not.toContain('data-reference-optical="filter-requested"')
  }finally{await act(async()=>root.unmount());host.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('issues and retires real mounted local Input optical role leases, including policy ABA and ancestor replacement',async()=>{
  const {useInputOpticalRole}=await import('./referenceInputMaterial')
  const {useRef,useLayoutEffect}=await import('react')
  const rootElement=document.documentElement,priorAttributes=new Map(Array.from(rootElement.attributes).map(a=>[a.name,a.value]))
  Object.assign(rootElement.dataset,{theme:'slate',mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',prismContentTier:'full',materialTier:'full',motion:'refined',prismAppearanceChoice:'spatial-glass'})
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const matches={matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}
  vi.stubGlobal('matchMedia',()=>matches)
  let lease:ReturnType<typeof useInputOpticalRole>=null
  function Owner(){
    const owner=useRef<HTMLDivElement>(null)
    useLayoutEffect(()=>{
      const el=owner.current!
      publishStockInputRole(el)
    },[])
    lease=useInputOpticalRole(owner,true)
    return <div ref={owner}/>
  }
  const admitted=()=>{if(!lease)throw Error('Missing actual role publication');return lease}
  try{
    await act(async()=>root.render(<Owner/>))
    const first=admitted();expect(first.isCurrent()).toBe(true)
    await act(async()=>{rootElement.dataset.transparency='reduced';rootElement.dataset.transparency='full';await Promise.resolve()})
    expect(first.signal.aborted).toBe(true);expect(first.isCurrent()).toBe(false)
    const renewed=admitted();expect(renewed.signal).not.toBe(first.signal);expect(renewed.isCurrent()).toBe(true)
    const wrapper=document.createElement('div');document.body.append(wrapper)
    await act(async()=>{wrapper.append(host);await Promise.resolve()})
    expect(renewed.signal.aborted).toBe(true)
    const reparented=admitted();expect(reparented.isCurrent()).toBe(true)
    await act(async()=>{wrapper.style.setProperty('--material-content-depth-effective','0');await Promise.resolve()})
    expect(reparented.signal.aborted).toBe(true)
    await act(async()=>{rootElement.dataset.motion='';await Promise.resolve()})
    expect(lease).toBeNull()
    await act(async()=>root.unmount());wrapper.remove()
  }finally{
    if(host.isConnected)await act(async()=>root.unmount())
    host.remove();vi.unstubAllGlobals()
    for(const attr of Array.from(rootElement.attributes))if(!priorAttributes.has(attr.name))rootElement.removeAttribute(attr.name)
    for(const [name,value] of priorAttributes)rootElement.setAttribute(name,value)
    ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous
  }
})

it('retires face fill only inside eligible root/media CSS and scales native input and messages without shrinking hit targets',()=>{
  const css=readFileSync('src/components/prism-controls/PrismReferenceInput.css','utf8')
  expect(css).toContain("[data-prism-content-tier='full']:is([data-motion='full'],[data-motion='refined'],[data-motion='minimal'])")
  expect(css).toContain("background:var(--kp-ref-input-surface)!important")
  expect(css).toContain('background:Canvas!important')
  expect(css).not.toMatch(/background:transparent!important;backdrop-filter:none!important/)
  expect(css).toContain('--kp-ref-input-actual-font:calc(var(--kp-ref-input-font) * var(--type-scale-body,1))')
  expect(css).toContain('font-size:calc(14px * var(--type-scale-supporting,1))')
  expect(css).toContain('font-size:calc(12px * var(--type-scale-supporting,1))')
  expect(css).toContain('min-inline-size:max(44px,var(--kp-ref-input-painted-face))')
})

it('requires a bounded static control for touch and never omits system accessibility exclusions', async () => {
  const {controlFallbackMedia} = await import('./opticalControlMedia')
  for (const eligible of [true, false]) {
    const media = controlFallbackMedia(eligible).split(', ')
    expect(media).toEqual(expect.arrayContaining(['(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)']))
    for (const input of ['(hover: none)', '(pointer: coarse)']) {
      expect(media).toContain(eligible ? input+' and (resolution > 2dppx)' : input)
    }
  }
})

it('publishes the full role with per-property CSSOM replacement and priority semantics',()=>{
  const clean=document.createElement('div');publishStockInputRole(clean)
  const owner=document.createElement('div'),expected=document.createElement('div')
  owner.style.cssText='--material-content-blur-effective:999!important;--unrelated:preserved!important;color:red!important'
  expected.style.cssText=owner.style.cssText
  for(const key of ['--material-content-blur-effective'])expected.style.setProperty(key,clean.style.getPropertyValue(key))
  publishStockInputRole(owner)
  const complete=document.createElement('div')
  complete.style.cssText='--unrelated:preserved!important;color:red!important;'+clean.style.cssText
  expect(owner.style.cssText).toBe(complete.style.cssText)
  for(const key of Array.from(expected.style)){
    expect(owner.style.getPropertyValue(key),key).toBe(expected.style.getPropertyValue(key))
    expect(owner.style.getPropertyPriority(key),key).toBe(expected.style.getPropertyPriority(key))
  }
})

it('distinguishes a stock focus contour from a custom focus alias without dropping the optical face',async()=>{
  const {readInputOpticalRole}=await import('./referenceInputMaterial')
  const owner=document.createElement('div')
  document.body.append(owner)
  try{
    Object.assign(owner.dataset,{theme:'slate',mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',
      materialAccessibilityFallback:'inactive',transparency:'full',prismContentTier:'full',materialTier:'full',
      motion:'full',prismAppearanceChoice:'spatial-glass'})
    publishStockInputRole(owner)
    const current=()=>readInputOpticalRole(owner,owner)
    const stock=current()
    expect(stock?.neutralFocus).toBe(true)
    const focus=getComputedStyle(owner).getPropertyValue('--focus').trim()
    for(const name of ['--focus-color','--kp-ref-input-focus']){
      owner.style.setProperty(name,focus)
      expect(current()?.key).toBe(stock?.key)
      owner.style.setProperty(name,'#cd407b')
      const customized=current()
      expect(customized?.neutralFocus).toBe(false)
      expect(customized?.settings).toEqual(stock?.settings)
      expect(customized?.key).not.toBe(stock?.key)
      owner.style.removeProperty(name)
      expect(current()?.key).toBe(stock?.key)
    }
    owner.dataset.transparency='reduced'
    expect(current()).toBeNull()
  }finally{owner.remove()}
})

it('gives native email focus to the envelope and surrounding padding without synthesizing input clicks',async()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host),clicked=vi.fn(),changed=vi.fn()
  try{
    await act(async()=>root.render(<PrismReferenceInput optical={false} type="email" name="address" autoComplete="email"
      startAdornment={<span data-envelope="">Email</span>} endAdornment="@example.com"
      onChange={changed} onClick={clicked}/>))
    const field=host.querySelector('input')!
    for(const selector of ['[data-envelope]','.ds-input-container','.ds-input-adornment-end']){
      await act(async()=>host.querySelector<HTMLElement>(selector)!.click())
      expect(document.activeElement).toBe(field)
      field.blur()
    }
    expect(field.type).toBe('email')
    expect(field.value).toBe('')
    expect(changed).not.toHaveBeenCalled()
    expect(clicked).not.toHaveBeenCalled()
    await act(async()=>field.click())
    expect(clicked).toHaveBeenCalledTimes(1)
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('does not steal an interactive adornment, cancelled press, or disabled email field',async()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host),fired=vi.fn()
  try{
    const render=async(disabled=false,aria=false)=>act(async()=>root.render(<PrismReferenceInput type="email" optical={false}
      disabled={disabled} aria-disabled={aria||undefined} startAdornment={<button type="button" onClick={fired}><span>Choose</span></button>}
      endAdornment={<span data-stop="" onClick={event=>event.preventDefault()}>Privacy</span>} />))
    await render()
    const action=host.querySelector('button')!
    action.focus()
    await act(async()=>action.querySelector('span')!.click())
    expect(document.activeElement).toBe(action)
    expect(fired).toHaveBeenCalledTimes(1)
    await act(async()=>host.querySelector<HTMLElement>('[data-stop]')!.click())
    expect(document.activeElement).toBe(action)
    for(const aria of [false,true]){
      await render(!aria,aria)
      await act(async()=>host.querySelector<HTMLElement>('.ds-input-container')!.click())
      expect(document.activeElement).not.toBe(host.querySelector('input'))
    }
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('allows read-only email focus without editing or moving focus out of a nested link',async()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host),changed=vi.fn()
  try{
    await act(async()=>root.render(<PrismReferenceInput type="email" readOnly defaultValue="local@example.org" onChange={changed}
      startAdornment="Contact" endAdornment={<a href="#details"><span>Details</span></a>}/>))
    const field=host.querySelector('input')!, link=host.querySelector('a')!
    await act(async()=>host.querySelector<HTMLElement>('.ds-input-adornment-start')!.click())
    expect(document.activeElement).toBe(field)
    link.focus()
    await act(async()=>link.querySelector('span')!.click())
    expect(document.activeElement).toBe(link)
    expect(field.value).toBe('local@example.org')
    expect(changed).not.toHaveBeenCalled()
  }finally{await act(async()=>root.unmount());host.remove()}
})
