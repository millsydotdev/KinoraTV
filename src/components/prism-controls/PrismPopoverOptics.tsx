import { useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalColor, OpticalMaterial, OpticalSettings } from './prismOpticalSurfaceMath'
import { defaultSpatialMaterial, resolveMaterial } from '../../lib/material'
import { defaultAppearance, resolveAppearance, SPATIAL_ENVIRONMENTS, THEME_PRESETS, type AppearanceInput } from '../../lib/theme'

export interface PrismPopoverOpticalOptions {
  scene: PrismOpticalScene | null
  material?: OpticalMaterial
  /** Retained for compatibility; actual resolved theme owns the material. */
  light?: 'dark' | 'light'
}
export type PopoverGeometryLease = { signal:AbortSignal; isCurrent:()=>boolean }
type SurfaceRole = 'content' | 'popover'
type RoleValue = { key:string; blur:number; opacity:number; settings:OpticalSettings }
type Admission = RoleValue & PopoverGeometryLease

const colorToken=(value:string):OpticalColor|null=>{
  const match=/^#([0-9a-f]{6})$/i.exec(value)
  const v=match?.[1]
  return v?[parseInt(v.slice(0,2),16),parseInt(v.slice(2,4),16),parseInt(v.slice(4,6),16)]:null
}

// This first-party renderer exposes only frost, refraction strength, pigment
// and light/dark. It does NOT implement the independent role saturation,
// highlight, reflection, ambient, elevation or shadow controls. Admit one
// exact canonical stock comparison vector (plus the existing explicit
// 8px content face study), never arbitrary custom material values. The
// ordinary native role retains every custom control when the vector differs.
const stock=resolveMaterial({...defaultSpatialMaterial,surfaces:{content:{tier:'full',blur:8}}})
const roleKeys=['tier','filter','opacity','blur','saturation','tint','edge','highlight','reflection','shadow','elevation','depth','ambient'] as const
const commonFacePaletteKeys=['--material-tint-color','--edge-highlight','--ambient-illumination','--shadow-tint','--text-primary','--line-strong'] as const

// The comparison adapter already used this blue accent for the reference
// specimen. It is not a product palette or an override of Appearance.
export const POPOVER_REFERENCE_BENCHMARK_ACCENT='#3291ff'
/** Pinned dark Popover demos use a neutral smoked surface. Keep their own
 * menu/dialog material roles neutral while the blue action/focus roles remain
 * available to the fixture. This palette is comparison-only. */
export function popoverReferenceAppearance(light=false):AppearanceInput {
  return {theme:light?'light':'dark',accent:'custom',customAccent:POPOVER_REFERENCE_BENCHMARK_ACCENT,
    appearance:{...defaultAppearance,accentDistribution:'custom',accentIntensity:1,
      secondaryAccentMode:'custom',secondaryAccent:light?'#171717':'#ffffff',
      environmentTint:light?'#ffffff':'#000000',
      roleOverrides:{...defaultAppearance.roleOverrides,menus:0,dialogs:0,glassTint:0,primaryActions:1,focus:1}}}
}
const stockSpatialAppearance={...defaultAppearance,accentIntensity:.62,secondaryAccentMode:'custom' as const,
  secondaryAccent:SPATIAL_ENVIRONMENTS[0].secondary,environmentTint:SPATIAL_ENVIRONMENTS[0].tint}
const stockPaletteInputs:AppearanceInput[]=[
  {theme:'slate',accent:'teal',customAccent:'#0b7d74',appearance:stockSpatialAppearance},
  {theme:'light',accent:'teal',customAccent:'#0b7d74',appearance:stockSpatialAppearance},
]
for(const preset of THEME_PRESETS.filter(p=>p.id==='dim-charcoal'||p.id==='kinora-default')){
  stockPaletteInputs.push({theme:preset.theme,accent:preset.accent,customAccent:preset.accentHex,
    appearance:{...defaultAppearance,accentIntensity:preset.glowIntensity,secondaryAccentMode:'inherited'}})
}
const referenceDim=stockPaletteInputs.find(input=>input.theme==='dim')!
const referenceLight=stockPaletteInputs.find(input=>input.theme==='light')!
for(const input of [referenceDim,referenceLight]){
  stockPaletteInputs.push({...input,accent:'custom',customAccent:POPOVER_REFERENCE_BENCHMARK_ACCENT,
    appearance:{...input.appearance,roleOverrides:{primaryActions:1,focus:1}}})
}
stockPaletteInputs.push(popoverReferenceAppearance(false),popoverReferenceAppearance(true))
const stockPalettes=stockPaletteInputs.map(input=>resolveAppearance(input))

export const popoverOpticalMaterial=(surface:SurfaceRole):OpticalMaterial=>surface==='content'?'hybrid':'frosted'

/** Actual computed role on this face's own host, including inherited or
 * scoped overrides. Canonical resolver syntax is required; arbitrary CSS
 * filters and parseFloat prefixes cannot confer optical authority. */
export function readPopoverOpticalRole(root:HTMLElement,owner:HTMLElement=root,surface:SurfaceRole='popover'):RoleValue|null{
  const d=root.dataset
  if(root.dataset.mode!=='desktop'||d.materialStyle!=='optical'||d.materialCapability!=='backdrop'||
    d.materialAccessibilityFallback!=='inactive'||d.transparency!=='full'||(d.motion!=='full'&&d.motion!=='refined')||
    (d.theme!=='dark'&&d.theme!=='dim'&&d.theme!=='slate'&&d.theme!=='light')||
    !root.contains(owner)||owner.dataset.materialSurface!==surface)return null
  const css=getComputedStyle(owner),read=(name:string)=>css.getPropertyValue(name).trim()
  const token=(key:typeof roleKeys[number])=>'--material-'+surface+'-'+key+'-effective'
  if(surface==='content'&&d.prismContentTier!=='full')return null
  if(roleKeys.some(key=>read(token(key))!==stock.tokens[token(key)]))return null
  // Unsupported face palette influences also fall back if changed. Actual
  // resolver outputs, not a dataset label or caller's requested preset,
  // authorize the explicit stock-reference palette subset.
  const facePaletteKeys=[surface==='popover'?'--surface-popover':'--surface-2',...commonFacePaletteKeys]
  const palette=stockPalettes.find(candidate=>candidate.theme===d.theme&&
    facePaletteKeys.every(key=>read(key)===candidate.tokens[key]))
  if(!palette)return null
  const base=colorToken(read(surface==='popover'?'--surface-popover':'--surface-2'))
  const pigment=colorToken(read('--material-tint-color'))
  if(!base||!pigment)return null
  const effective=stock.surfaces[surface].effective
  const mixed:OpticalColor=[0,1,2].map(index=>Math.round(base[index]!+(pigment[index]!-base[index]!)*effective.tint)) as unknown as OpticalColor
  // Explicit bounded stock approximation; no claim of pixel calibration or
  // effective implementation of the other role controls. Custom values are
  // handled by the native Appearance fallback, not silently clamped.
  const settings:OpticalSettings={light:d.theme==='light'?'light':'dark',tint:mixed,
    frost:Math.min(10,effective.blur),strength:effective.depth*effective.edge,tintAmount:Math.min(.8,effective.opacity),
    edgeFamily:surface==='popover'?'panel':'surface'}
  return {blur:effective.blur,opacity:effective.opacity*100,settings,
    key:JSON.stringify([surface,d.theme,d.motion,...roleKeys.map(key=>read(token(key))),...facePaletteKeys.map(read)])}

}

export function usePopoverAdmission(enabled:boolean,ownerRef:RefObject<HTMLElement|null>,surface:SurfaceRole){
  const [role,setRole]=useState<Admission|null>(null)
  useLayoutEffect(()=>{
    const host=ownerRef.current
    if(!enabled||!host||!host.isConnected||typeof matchMedia!=='function'||typeof MutationObserver==='undefined'){setRole(null);return}
    const root=host.ownerDocument.documentElement
    const chain=()=>{const ancestry:Node[]=[];for(let current:Node|null=host;current;current=current.parentNode)ancestry.push(current);return ancestry}
    const sameChain=(before:readonly Node[],after:readonly Node[])=>before.length===after.length&&before.every((node,index)=>node===after[index])
    let ancestors=chain()
    const queries=['(forced-colors: active)','(prefers-contrast: more)','(prefers-reduced-motion: reduce)',
      '(prefers-reduced-transparency: reduce)','(hover: none)','(pointer: coarse)'].map(query=>matchMedia(query))
    const policy=()=>ownerRef.current===host&&host.isConnected&&host.ownerDocument.documentElement===root&&root.contains(host)&&!queries.some(query=>query.matches)?
      readPopoverOpticalRole(root,host,surface):null
    let live=true,active:AbortController|null=null,queued=false
    const relevant=(records:MutationRecord[],before:readonly Node[],after:readonly Node[])=>{
      if(!sameChain(before,after))return true
      const owned=new Set([...before,...after])
      return records.some(record=>record.type==='attributes'
        ?owned.has(record.target):[...Array.from(record.removedNodes),...Array.from(record.addedNodes)].some(node=>owned.has(node)))
    }
    const queue=()=>{if(!queued){queued=true;queueMicrotask(()=>{queued=false;refresh()})}}
    const retire=()=>{active?.abort();active=null}
    const refresh=()=>{
      if(!live)return
      retire()
      // No previous lease can survive this checkpoint. Drain its queued
      // records before building the NEW exact actual ancestry and role.
      observer.takeRecords()
      ancestors=chain()
      const value=policy()
      if(!value){setRole(null);return}
      const controller=new AbortController();active=controller
      const admittedChain=ancestors
      const isCurrent=()=>{
        if(!live||active!==controller||controller.signal.aborted)return false
        const currentChain=chain()
        if(relevant(observer.takeRecords(),admittedChain,currentChain)||policy()?.key!==value.key){
          retire();queue();return false
        }
        return true
      }
      setRole({...value,signal:controller.signal,isCurrent})
    }
    const observer=new MutationObserver(records=>{if(relevant(records,ancestors,chain())){retire();queue()}})
    observer.observe(host.ownerDocument,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-mode',
      'data-material-surface','data-material-tier','data-prism-content-tier','data-material-style','data-material-capability','data-material-accessibility-fallback',
      'data-prism-appearance-choice','data-geometry-preset','data-transparency','data-motion','data-state','data-positioned','hidden','inert','aria-hidden']})
    const changed=()=>{retire();queue()}
    for(const query of queries)query.addEventListener('change',changed)
    refresh()
    return()=>{live=false;retire();observer.disconnect();for(const query of queries)query.removeEventListener('change',changed)}
  },[enabled,ownerRef,surface])
  return enabled?role:null
}

export function PrismPopoverOptics({options,owner,surface,geometry,radius=26,className='kp-popover-optical-face'}:{
  options:PrismPopoverOpticalOptions;owner:RefObject<HTMLElement|null>;surface:SurfaceRole;
  geometry?:PopoverGeometryLease|null;radius?:number;className?:string
}){
  const source=options.scene
  const expectedMaterial=popoverOpticalMaterial(surface)
  const role=usePopoverAdmission(!!source&&(options.material??expectedMaterial)===expectedMaterial,owner,surface)
  const scene=useMemo<PrismOpticalScene|null>(()=>{
    if(!source||!role||surface==='popover'&&!geometry||typeof AbortSignal.any!=='function')return null
    const signal=AbortSignal.any([source.signal,role.signal,...(geometry?[geometry.signal]:[])])
    const roleAndGeometry=()=>!signal.aborted&&role.isCurrent()&&(!geometry||geometry.isCurrent())
    const frame=source.ownedFrame
    return {...source,signal,isCurrent:()=>roleAndGeometry()&&source.isCurrent()&&!signal.aborted,
      ownedFrame:frame?{isCurrent:()=>roleAndGeometry()&&frame.isCurrent(),
        readSample:request=>roleAndGeometry()?frame.readSample(request):null}:undefined}
  },[source,role,surface,geometry])
  if(!scene||!role)return null
  // The open stock panel is a smoked lens. Its opacity absorbs the
  // background light instead of painting the solid fallback pigment over it.
  const face = surface === 'popover' && role.settings.light === 'dark'
    ? {...role.settings, tint: [0,0,0] as const, tintAmount: role.settings.tintAmount! * .88}
    : role.settings
  return <PrismOpticalSurface scene={scene} radius={radius} material={expectedMaterial}
    {...face} className={className}/>
}
