// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { test,expect,vi } from 'vitest'
import { PrismCheckbox } from './PrismCheckbox'
import { checkboxBoundaryInk,checkboxSatinBoundaryInk,checkboxCapDimensions,checkboxCapFieldGeometry,checkboxCapFinish,checkboxComparisonCapDimensions,checkboxCapOptics,observeCheckboxPalette } from './OpticalCheckboxCap'
import { contrast } from '../../lib/theme'
import { pressedLens,stepSpring,refractedSampleSurface } from '../vendor/liquid-glass-slider/physics'
import { scaleOptics } from '../vendor/liquid-glass-slider/draw'
import { sliderOptics } from '../vendor/liquid-glass-slider/physics'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('stock md checkbox face uses the pinned 22px box inside its 44px associated label target',()=>{
  const css=readFileSync('src/components/prism-controls/PrismCheckbox.css','utf8')
  expect(css).toMatch(/\.kp-checkbox \.ds-checkbox-label\{[^}]*min-block-size:44px/)
  expect(css).toMatch(/\.kp-checkbox \.ds-checkbox-box\{[^}]*inline-size:22px;block-size:22px/)
})

test('native label and forms own checked, mixed, disabled and uncontrolled state; no fabricated optical readiness',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const change=vi.fn()
  try{
    act(()=>root.render(<form><PrismCheckbox label="Original audio" description="Source language" name="audio" value="original" defaultChecked onChange={change}/>
      <PrismCheckbox label="Read only" readOnly defaultChecked/><PrismCheckbox label="Unavailable" disabled/>
      <PrismCheckbox label="Mixed" indeterminate checked={false} onChange={()=>{}}/></form>))
    const [input,readOnly,disabled,mixed]=Array.from(host.querySelectorAll('input'))
    if(!input||!readOnly||!disabled||!mixed)throw Error('Missing native controls')
    const form=host.querySelector('form')
    if(!form)throw Error('Missing form')
    expect(new FormData(form).get('audio')).toBe('original')
    expect(input.labels?.length).toBe(1)
    expect(input.getAttribute('aria-describedby')).toBeTruthy()
    act(()=>input.click())
    expect(input.checked).toBe(false)
    expect(change).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ds-checkbox-box')?.classList.contains('is-checked')).toBe(false)
    expect(new FormData(form).has('audio')).toBe(false)
    act(()=>readOnly.click());expect(readOnly.checked).toBe(true)
    act(()=>disabled.click());expect(disabled.checked).toBe(false)
    expect(mixed.indeterminate).toBe(true)
    expect(host.querySelector('[data-glass-ready]')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('native input blur retires keyboard but never cancels an owned primary pointer hold',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const change=vi.fn()
  const dispatch=(target:EventTarget,type:string,id:number,button=0,primary=true)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:id,isPrimary:primary,button}))
  const render=(disabled=false)=>act(()=>root.render(<PrismCheckbox label="Original audio" disabled={disabled} onChange={change}/>))
  try{
    render()
    const input=host.querySelector('input'),label=host.querySelector('label'),face=host.querySelector('.ds-checkbox-box')
    if(!input||!label||!face)throw Error('Missing native checkbox')
    act(()=>input.focus())
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
    expect(label.dataset.kpPressSource).toBe('keyboard')
    act(()=>{dispatch(face,'pointerdown',7);input.blur()})
    expect(label.dataset.kpPressSource).toBe('pointer')
    expect(input.checked).toBe(false)
    expect(change).not.toHaveBeenCalled()
    act(()=>dispatch(window,'pointerup',9))
    expect(label.dataset.kpPressSource).toBe('pointer')
    act(()=>dispatch(window,'pointerup',7))
    expect(label.dataset.kpPressSource).toBeUndefined()
    expect(input.checked).toBe(false)
    act(()=>input.click())
    expect(input.checked).toBe(true)
    expect(change).toHaveBeenCalledTimes(1)
    act(()=>dispatch(face,'pointerdown',8,2))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',8,0,false))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',8))
    expect(label.dataset.kpPressSource).toBe('pointer')
    act(()=>dispatch(window,'pointercancel',8))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',10))
    expect(label.dataset.kpPressSource).toBe('pointer')
    render(true)
    expect(label.dataset.kpPressSource).toBeUndefined()
    expect(change).toHaveBeenCalledTimes(1)
  }finally{act(()=>root.unmount());host.remove()}
})

test('optical neutral satin has an independent visible SDF shoulder through press; checked pigment stays exact',()=>{
  const dark={well:'#252c40',fill:'#0b7d74',ink:'#ffffff',edge:'#a0a8bc',surface:'#20242a'}
  const light={well:'#dedbd6',fill:'#6d54b0',ink:'#ffffff',edge:'#4d5260',surface:'#e7e9ee'}
  const bright={well:'#e7edf3',fill:'#e8a33a',ink:'#111318',edge:'#565d70',surface:'#eff1f5'}
  for(const palette of [dark,light,bright]){
    const off=checkboxCapFinish(palette,false,.75)
    expect(off.frostEdge).toBe(checkboxSatinBoundaryInk(palette.edge,palette.surface))
    expect(contrast(off.frostEdge,palette.surface)).toBeGreaterThanOrEqual(5.5)
    expect(off.opaqueShoulder).toBe(true)
    expect(off).not.toHaveProperty('sampleSurface')
    expect(off.frostCenter).not.toBe(palette.fill)
    expect(off.top).not.toBe(off.bottom)
    expect(off.frostShoulder).toBeGreaterThan(0)
    // The measured failed subpixel core is replaced by an actual opaque
    // 2+ CSS-pixel SDF shoulder, not a separate CSS rectangle or shadow.
    expect(off.frostShoulder*.22).toBeGreaterThanOrEqual(2)
    expect(off.frostShoulder*.22).toBeLessThan(2.5)
    expect(Math.min(1,off.frostAtRest*1.75)).toBeGreaterThan(off.frostAtRest)
    const {rest,held}=checkboxCapDimensions
    const spring={x:0,v:0}
    const initial=pressedLens(spring.x,rest,held,off.frostAtRest)
    for(let i=0;i<180;i++)stepSpring(spring,1,18,.9,1/60)
    const expanded=pressedLens(spring.x,rest,held,off.frostAtRest)
    expect(expanded.hx).toBeGreaterThan(initial.hx)
    expect(expanded.hy-initial.hy).toBeGreaterThan(expanded.hx-initial.hx)
    expect((expanded.hy-initial.hy)*.22).toBeGreaterThan(3)
    expect(initial.frost).toBeGreaterThan(0)
    expect(expanded.frost).toBe(0)
    for(let i=0;i<180;i++)stepSpring(spring,0,18,.9,1/60)
    expect(pressedLens(spring.x,rest,held,off.frostAtRest).frost).toBe(initial.frost)
    const on=checkboxCapFinish(palette,true,.75)
    expect([on.frostCenter,on.frostEdge,on.sampleSurface]).toEqual(Array(3).fill(palette.fill))
    for(const pigment of [on.top,on.bottom,on.glow,on.shade])expect(contrast(pigment,palette.ink)).toBeGreaterThanOrEqual(Math.min(4.5,contrast(palette.fill,palette.ink)))
    expect(on.frostShoulder).toBe(0)
    expect(on.opaqueShoulder).toBe(false)
  }
  expect(checkboxCapFinish(dark,false,.75).top).not.toBe(checkboxCapFinish(light,false,.75).top)
  expect(checkboxCapFinish(light,false,.75).frostAtRest).toBeGreaterThan(checkboxCapFinish(dark,false,.75).frostAtRest)
  expect(checkboxCapFinish(light,false,.75).frostShoulder).toBeGreaterThan(checkboxCapFinish(dark,false,.75).frostShoulder)
  expect(checkboxCapFinish(dark,true,.75).bottom).not.toBe(dark.fill)
})

test('convex checkbox has role-derived distinct spatial poles with no second contour in rest or hold',()=>{
  const dark={well:'#252c40',fill:'#0b7d74',ink:'#ffffff',edge:'#a0a8bc',surface:'#20242a'}
  const bright={well:'#e7edf3',fill:'#e8a33a',ink:'#111318',edge:'#565d70',surface:'#eff1f5'}
  const dimWarm={well:'#2f2b22',fill:'#b5a272',ink:'#211e18',edge:'#c1baae',surface:'#3c351e'}
  for(const palette of [dark,bright,dimWarm]){
    for(const checked of [false,true]){
      const field=checkboxCapFinish(palette,checked,.7)
      // Dark foreground ink must not become the brighter lobe on bright
      // custom action colours. Compare actual luminance via the same black
      // reference, not channel values or a hard-coded theme.
      expect(contrast(field.glow,'#000000')).toBeGreaterThan(contrast(field.shade,'#000000'))
      if(checked){
        expect(field.frostCenter).toBe(palette.fill)
        expect(field.sampleSurface).toBe(palette.fill)
        for(const tone of [field.glow,field.shade])expect(contrast(tone,palette.ink)).toBeGreaterThanOrEqual(Math.min(4.5,contrast(palette.fill,palette.ink)))
      }else expect(field.opaqueShoulder).toBe(true)
    }
  }
  // Altering only the selected action must never tint the neutral cap.
  expect(checkboxCapFinish(dark,false,.7)).toEqual(checkboxCapFinish({...dark,fill:'#ffec21',ink:'#191410'},false,.7))
  for(const dimensions of Object.values(checkboxCapDimensions)){
    const hx=dimensions.w*.22/2,hy=dimensions.h*.22/2
    const [glow,shade]=checkboxCapFieldGeometry(hx,hy)
    expect(glow.x).toBeLessThan(0)
    expect(glow.y).toBeLessThan(0)
    expect(shade.x).toBe(-glow.x)
    expect(shade.y).toBe(-glow.y)
    for(const lobe of [glow,shade])expect(Math.hypot(lobe.x,lobe.y)).toBeGreaterThan(lobe.radius)
  }
})

test('enclosed pigment affects only an admitted lens sample and does not carry into ordinary controls',()=>{
  expect(refractedSampleSurface('#0b7d74','#20242a','#17181c')).toBe('#0b7d74')
  expect(refractedSampleSurface(undefined,'#20242a','#17181c')).toBe('#20242a')
  expect(refractedSampleSurface('malformed','#e7e9ee','#dedfe2')).toBe('#e7e9ee')
  expect(refractedSampleSurface(undefined,'var(--surface)','#dedfe2')).toBe('#dedfe2')
})

// Adversarial custom themes may assign near-identical role and surface tones.
// Already strong role colours survive exactly; otherwise a neutral endpoint
// is used only as far as required by the available contrast.
test('checkbox boundary derives from the actual role and arbitrary current surface',()=>{
  expect(checkboxBoundaryInk('#435166','#f3f4f6')).toBe('#435166')
  for(const [role,surface] of [['#e1e3e8','#e7e9ee'],['#31363a','#20242a'],['#777777','#777777']] as const){
    const ink=checkboxBoundaryInk(role,surface)
    const maxNeutral=Math.max(contrast('#000000',surface),contrast('#ffffff',surface))
    expect(contrast(ink,surface)).toBeGreaterThanOrEqual(Math.min(5.5,maxNeutral))
  }
})

// Excessively strong neutral roles remain identifiable without one flat
// high-contrast ring. Both light and dark, and a custom coloured surface,
// use exactly their own pigments and preserve the prior contrast headroom.
test('satin checkbox quiets excess neutral contrast without sacrificing the boundary floor',()=>{
  for(const [role,surface] of [['#10141d','#eef0f5'],['#eef0f5','#20242a'],['#e9d9ab','#3c351e']] as const){
    const original=checkboxBoundaryInk(role,surface)
    const satin=checkboxSatinBoundaryInk(role,surface)
    expect(contrast(satin,surface)).toBeGreaterThanOrEqual(5.5)
    expect(contrast(satin,surface)).toBeLessThan(contrast(original,surface))
    expect(satin).not.toBe(original)
    expect(satin).not.toBe(surface)
  }
  for(const [role,surface] of [['#e1e3e8','#e7e9ee'],['#31363a','#20242a'],['#777777','#777777']] as const){
    const boundary=checkboxBoundaryInk(role,surface)
    expect(contrast(checkboxSatinBoundaryInk(role,surface),surface)).toBeGreaterThanOrEqual(Math.min(5.5,contrast(boundary,surface)))
  }
})

test('the native check retains its weight at both sizes and a held lens stays close to square', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    act(() => root.render(<>
      <PrismCheckbox optical defaultChecked label="Audio" />
      <PrismCheckbox defaultChecked label="Subtitles" />
    </>))
    const marks = Array.from(host.querySelectorAll<SVGElement>('.ds-checkbox-icon'))
    expect(marks).toHaveLength(2)
    for (const mark of marks) {
      const stroke = Number(mark.getAttribute('stroke-width')) * Number(mark.getAttribute('width')) / 24
      expect(stroke).toBeGreaterThanOrEqual(2.25)
      expect(stroke).toBeLessThanOrEqual(3)
    }
    const { rest, held } = checkboxCapDimensions
    expect(held.w / rest.w).toBeGreaterThanOrEqual(1.12)
    expect(held.h / held.w).toBeGreaterThan(1)
    expect(held.h / held.w).toBeLessThan(1.1)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('reference study is explicit, retains one native label and only changes comparison optical extent',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismCheckbox optical comparisonStudy label="Remember this device" defaultChecked/>))
    const input=host.querySelector('input')!
    expect(input.checked).toBe(true)
    expect(input.labels?.length).toBe(1)
    expect(host.querySelector('.kp-checkbox')?.getAttribute('data-checkbox-comparison')).toBe('true')
    expect(checkboxComparisonCapDimensions.rest.w).toBeLessThan(checkboxCapDimensions.rest.w)
    expect(checkboxComparisonCapDimensions.held.h-checkboxComparisonCapDimensions.rest.h).toBeGreaterThan(checkboxComparisonCapDimensions.held.w-checkboxComparisonCapDimensions.rest.w)
    act(()=>root.render(<PrismCheckbox optical label="Ordinary"/>))
    expect(host.querySelector('.kp-checkbox')?.hasAttribute('data-checkbox-comparison')).toBe(false)
    expect(host.querySelector('input')?.labels?.length).toBe(1)
  }finally{act(()=>root.unmount());host.remove()}
})

test('comparison checkbox preserves pinned GlassCheckbox optical baseline for checked and unchecked states',()=>{
  const cap=1.13,swell=1.24,box=22,radius=box*.3
  const baseline=scaleOptics(sliderOptics,(100*cap*swell)/120)
  for(const on of [false,true]){
    const actual=checkboxCapOptics(true,on,10)
    for(const field of ['rimIntensity','dispersion','causticStrength','frostBlur','innerShading','topReflection','shadowOpacity'] as const){
      expect(actual[field],`${field} (checked=${on})`).toBe(baseline[field])
    }
    expect(actual.restRefraction).toBe(baseline.refraction*.55)
    expect(actual.cornerRadius).toBe((radius/box)*100*cap*swell)
  }
})

test('ordinary checkbox retains its role-derived finish independently of comparison optics',()=>{
  const actual=checkboxCapOptics(false,true,10)
  const baseline=scaleOptics(sliderOptics,(100*1.2*1.24)/120)
  expect(actual.rimIntensity).toBe(baseline.rimIntensity*.81)
  expect(actual.dispersion).toBe(baseline.dispersion*.67)
  expect(actual.causticStrength).toBe(baseline.causticStrength*.62)
  expect(actual.restRefraction).toBe(baseline.refraction*.64)
  expect(actual.frostBlur).toBe(Math.min(10/(22/100),8))
  expect(actual.innerShading).toBe(baseline.innerShading*1.06)
  expect(actual.topReflection).toBe(baseline.topReflection*1.12)
  expect(actual.shadowOpacity).toBe(baseline.shadowOpacity*.76)
})

test('reference comparison focus follows the pinned dark and light ring colors',()=>{
  const style=readFileSync('src/components/prism-controls/PrismCheckbox.css','utf8')
  expect(style).toMatch(/--kp-checkbox-reference-focus:\s*#3291ff/)
  expect(style).toMatch(/--kp-checkbox-reference-focus:\s*#2788f5/)
  expect(style).toMatch(/\.kp-checkbox\[data-checkbox-comparison="true"\] \.ds-checkbox-input:focus-visible \+ \.ds-checkbox-box\s*\{\s*outline-color:\s*var\(--kp-checkbox-reference-focus\)/)
})

test('same connected checkbox owner resolves actual comparison palette and returns to ordinary roles', async()=>{
  const owner=document.createElement('div');owner.id='checkbox-palette-owner-test'
  const styles=document.createElement('style')
  styles.textContent=`#checkbox-palette-owner-test{--surface-input:#111111;--role-primary-action:#207060;--role-primary-action-ink:#ffffff;--glass-surface:#20242a;--text-secondary:#c0c0c0;--text-primary:#ffffff}#checkbox-palette-owner-test[data-checkbox-comparison="true"]{--role-primary-action:#3291ff}`
  document.head.append(styles);document.body.append(owner)
  const fills:string[]=[]
  const disconnect=observeCheckboxPalette(owner,next=>{if(next)fills.push(next.fill)})
  try{
    expect(getComputedStyle(owner).getPropertyValue('--role-primary-action').trim()).toBe('#207060')
    expect(fills.at(-1)).toBe('#207060')
    owner.setAttribute('data-checkbox-comparison','true')
    await new Promise(resolve=>setTimeout(resolve,0))
    expect(getComputedStyle(owner).getPropertyValue('--role-primary-action').trim()).toBe('#3291ff')
    expect(fills.at(-1)).toBe('#3291ff')
    owner.removeAttribute('data-checkbox-comparison')
    await new Promise(resolve=>setTimeout(resolve,0))
    expect(fills.at(-1)).toBe('#207060')
  }finally{disconnect();owner.remove();styles.remove()}
})
