import {useLayoutEffect,useState} from 'react'
import {defaultSpatialMaterial,resolveMaterial} from '../../lib/material'
import {defaultAppearance,resolveAppearance,SPATIAL_ENVIRONMENTS,THEME_PRESETS,type AppearanceInput} from '../../lib/theme'
import type {OpticalMaterial,OpticalProfile,OpticalSettings} from './prismOpticalSurfaceMath'

const stock=resolveMaterial({...defaultSpatialMaterial,values:{...defaultSpatialMaterial.values,tier:'full'},
  surfaces:{...defaultSpatialMaterial.surfaces,content:{...defaultSpatialMaterial.surfaces.content,tier:'full',blur:8}}})
const globalNames=['--material-opacity-effective-global','--material-blur-effective-global','--material-tier-effective-global','--material-filter-effective-global',
  '--material-tint-strength','--material-edge-strength','--material-highlight-strength','--material-reflection-strength','--material-shadow-strength',
  '--material-elevation-strength','--material-depth-strength','--material-ambient-strength','--material-saturation-global','--material-reflection-effective-global']
export const neutralStockTokens=Object.freeze(Object.fromEntries(Object.entries(stock.tokens).filter(([name])=>
  name.startsWith('--material-content-')&&name.endsWith('-effective')||globalNames.includes(name))))
// These are actual stock Appearance resolver outputs, not labels claiming
// stock or arbitrary palette clamps. Bench accent colours are only the exact
// authored preset variants already exposed by LabParityBenchmark.
const stockPaletteKeys=['--accent','--accent-secondary','--material-tint','--material-tint-color','--effective-environment-tint',
  '--edge-highlight','--ambient-illumination','--shadow-tint','--surface-card','--surface-input','--surface-2','--surface-3',
  '--text-primary','--text-secondary','--line','--line-strong','--role-primary-action','--role-primary-action-ink','--focus'] as const
const stockChoices=['spatial-glass','dim-charcoal','kinora-default'] as const
const benchmarkAccents=['#3291ff','#34c759','#ff9500','#ff2d55'] as const
const stockPalettes=THEME_PRESETS.filter(p=>stockChoices.some(choice=>choice===p.id)).flatMap(p=>{
  const appearance=p.id==='spatial-glass'?{...defaultAppearance,accentIntensity:.62,secondaryAccentMode:'custom' as const,
    secondaryAccent:SPATIAL_ENVIRONMENTS[0].secondary,environmentTint:SPATIAL_ENVIRONMENTS[0].tint}:
    {...defaultAppearance,accentDistribution:'balanced' as const,accentIntensity:p.glowIntensity,secondaryAccentMode:'inherited' as const,
      secondaryAccent:null,environmentTint:null,roleOverrides:{}}
  const input:AppearanceInput={theme:p.theme,themeMode:p.theme,accent:p.accent,customAccent:p.accentHex,appearance}
  return [input,...benchmarkAccents.map(accent=>({...input,accent:'custom' as const,customAccent:accent,
    appearance:{...appearance,roleOverrides:{primaryActions:1,focus:1}}}))].map(candidate=>({choice:p.id,...resolveAppearance(candidate)}))
})
const menuTokens=Object.entries(stock.tokens).filter(([name])=>name.startsWith('--material-menu-')&&name.endsWith('-effective'))
// Only calibrate the resolved local optical role. Any custom pigment or
// material override keeps its existing response.
export function stockOverlay(owner:HTMLElement){
  const root=owner.ownerDocument.documentElement
  if(!owner.isConnected||root.dataset.theme!=='dark'||root.dataset.prismAppearanceChoice!=='kinora-default')return false
  const css=getComputedStyle(owner)
  return menuTokens.every(([k,v])=>css.getPropertyValue(k).trim()===v)&&
    Object.entries(neutralStockTokens).every(([k,v])=>css.getPropertyValue(k).trim()===v)&&
    stockPalettes.some(p=>p.choice==='kinora-default'&&[...stockPaletteKeys,'--surface-popover'].every(name=>
      typeof p.tokens[name]==='string'&&css.getPropertyValue(name).trim()===p.tokens[name]))
}
function exactNeutralOwner(owner:HTMLElement,family:Family){
  if(!(owner instanceof HTMLSpanElement)||!owner.classList.contains('kp-scene-face'))return false
  if(family==='button'){
    const layout=owner.parentElement,button=layout?.parentElement
    return layout instanceof HTMLSpanElement&&layout.classList.contains('kp-scene-button-face-layout')&&button instanceof HTMLButtonElement&&
      ['ds-btn','ds-btn-secondary','kp-scene-host','kp-scene-button'].every(name=>button.classList.contains(name))&&
      !['primary','accent','ghost','destructive','outline'].some(variant=>button.classList.contains('ds-btn-'+variant))
  }
  const card=owner.parentElement
  return card instanceof HTMLDivElement&&['ds-card','ds-card-default','kp-scene-host','kp-scene-card'].every(name=>card.classList.contains(name))&&
    card.dataset.materialSurface==='content'&&!card.classList.contains('is-clickable')&&card.getAttribute('role')!=='button'&&
    !['surface','interactive','outline'].some(variant=>card.classList.contains('ds-card-'+variant))
}
type Family='card'|'button'
type Lease={profile:OpticalProfile;signal:AbortSignal;isCurrent:()=>boolean}

/** Exact local effective stock role only. Explicit tint/frost/strength, other
 * materials, light palettes or custom material vectors stay on their existing
 * first-party response, never silently coerced to this measured dark profile. */
export function readNeutralOpticalProfile(root:HTMLElement,owner:HTMLElement,family:Family,material:OpticalMaterial,options:OpticalSettings&{role?:string}):OpticalProfile|null{
  const d=root.dataset
  if(!root.contains(owner)||!exactNeutralOwner(owner,family)||d.mode!=='desktop'||d.materialStyle!=='optical'||d.materialCapability!=='backdrop'||
    d.materialAccessibilityFallback!=='inactive'||d.transparency!=='full'||d.materialTier!=='full'||d.prismContentTier!=='full'||
    !['full','refined','minimal'].includes(d.motion??'')||!['dark','dim','slate'].includes(d.theme??'')||!stockChoices.some(choice=>choice===d.prismAppearanceChoice)||
    options.light==='light'||options.tint!==undefined||options.tintAmount!==undefined||options.frost!==undefined||options.strength!==undefined||
    (options.role??'content')!=='content'||material!==(family==='card'?'frosted':'hybrid'))return null
  const css=getComputedStyle(owner)
  if(!Object.entries(neutralStockTokens).every(([name,value])=>css.getPropertyValue(name).trim()===value))return null
  if(!stockPalettes.some(p=>p.choice===d.prismAppearanceChoice&&p.theme===d.theme&&stockPaletteKeys.every(name=>
    typeof p.tokens[name]==='string'&&css.getPropertyValue(name).trim()===p.tokens[name])))return null
  return family==='card'?'neutral-card-dark':'neutral-button-dark'
}

/** Local scope, real ancestor topology/role ABA retirement before reuse. */
export function useNeutralOpticalProfile(owner:HTMLElement|null,family:Family,material:OpticalMaterial,options:OpticalSettings&{role?:string},enabled:boolean){
  const [lease,setLease]=useState<Lease|null>(null)
  const {light,role,tint,tintAmount,frost,strength}=options
  useLayoutEffect(()=>{
    if(!owner||!enabled||typeof MutationObserver!=='function'){setLease(null);return}
    const root=owner.ownerDocument.documentElement
    const ancestry=()=>{const nodes:Node[]=[];for(let n:Node|null=owner;n;n=n.parentNode)nodes.push(n);return nodes}
    let chain=ancestry(),active:AbortController|null=null,live=true,queued=false
    const policy=()=>owner.isConnected?readNeutralOpticalProfile(root,owner,family,material,{light,role,tint,tintAmount,frost,strength}):null
    const relevant=(records:MutationRecord[])=>{const now=ancestry();return now.length!==chain.length||now.some((n,i)=>n!==chain[i])||records.some(r=>r.type==='attributes'?chain.includes(r.target):Array.from(r.removedNodes).some(n=>chain.includes(n)))}
    const retire=()=>{active?.abort();active=null}
    const queue=()=>{if(!queued){queued=true;queueMicrotask(()=>{queued=false;refresh()})}}
    const refresh=()=>{
      if(!live)return;retire();observer.takeRecords();chain=ancestry()
      const profile=policy();if(!profile){setLease(null);return}
      const controller=new AbortController();active=controller
      const isCurrent=()=>{
        if(!live||active!==controller||controller.signal.aborted)return false
        if(relevant(observer.takeRecords())||policy()!==profile){retire();queue();return false}
        return true
      }
      setLease({profile,signal:controller.signal,isCurrent})
    }
    const observer=new MutationObserver(records=>{if(relevant(records)){retire();queue()}})
    observer.observe(owner.ownerDocument,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-mode','data-material-tier',
      'data-material-style','data-material-capability','data-material-accessibility-fallback','data-prism-content-tier','data-transparency','data-motion','data-prism-appearance-choice','data-material-surface','role','hidden','inert']})
    refresh();return()=>{live=false;retire();observer.disconnect()}
  },[owner,family,material,enabled,light,role,tint,tintAmount,frost,strength])
  return enabled?lease:null
}
