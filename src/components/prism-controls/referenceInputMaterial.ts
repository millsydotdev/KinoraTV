import { controlFallbackMedia } from './opticalControlMedia'
import { useLayoutEffect,useState,type RefObject } from 'react'
import { defaultSpatialMaterial,resolveMaterial } from '../../lib/material'
import { defaultAppearance,resolveAppearance,SPATIAL_ENVIRONMENTS } from '../../lib/theme'
import type { OpticalSettings } from './prismOpticalSurfaceMath'

type Value={key:string;settings:OpticalSettings;neutralFocus:boolean}
export type InputRoleLease=Value&{signal:AbortSignal;isCurrent:()=>boolean}
// The calibrated directional interface is qualified only for the exact
// existing stock Spatial Glass Lab preset with its explicit Full content
// study. The generic renderer has not implemented every custom role axis.
const stockMaterial=resolveMaterial({...defaultSpatialMaterial,values:{...defaultSpatialMaterial.values,tier:'full'},
  surfaces:{...defaultSpatialMaterial.surfaces,content:{...defaultSpatialMaterial.surfaces.content,tier:'full',blur:8}}})
const stockPalette=resolveAppearance({theme:'slate',themeMode:'slate',accent:'teal',customAccent:'#0b7d74',
  appearance:{...defaultAppearance,accentIntensity:.62,secondaryAccentMode:'custom',secondaryAccent:SPATIAL_ENVIRONMENTS[0].secondary,
    environmentTint:SPATIAL_ENVIRONMENTS[0].tint}}).tokens
const globalKeys=['--material-opacity-effective-global','--material-blur-effective-global','--material-tier-effective-global',
  '--material-filter-effective-global','--material-tint-strength','--material-edge-strength','--material-highlight-strength',
  '--material-reflection-strength','--material-shadow-strength','--material-elevation-strength','--material-depth-strength',
  '--material-ambient-strength','--material-saturation-global','--material-reflection-effective-global']
const signature=Object.entries(stockMaterial.tokens).filter(([key])=>
  key.startsWith('--material-content-')&&key.endsWith('-effective')||globalKeys.includes(key))
for(const key of ['--accent','--accent-secondary','--effective-environment-tint','--material-tint','--material-tint-color','--edge-highlight',
  '--ambient-illumination','--surface-card','--surface-input','--line','--line-strong','--text-primary','--text-secondary','--focus','--state-error','--shadow-tint']){
  const value=stockPalette[key]
  if(value!==undefined)signature.push([key,value])
}
const effective=stockMaterial.surfaces.content.effective
const settings:OpticalSettings={material:'hybrid',light:'dark',tint:[52,57,65],tintAmount:Math.min(.8,effective.opacity*.79),
  frost:Math.min(3.5,effective.blur),strength:(effective.edge+effective.depth)/2,edgeFamily:'input',profile:'neutral-input-dark'}
const key=JSON.stringify([signature,settings])

/** Compare the entire actual local effective content material plus relevant
 * global material and palette vector, not just a preset name or the root
 * requested style. Unqualified custom values retain the real native face. */
export function readInputOpticalRole(root:HTMLElement,owner:HTMLElement):Value|null{
  const data=root.dataset
  if(data.mode!=='desktop'||data.materialStyle!=='optical'||data.materialCapability!=='backdrop'||
    data.materialAccessibilityFallback!=='inactive'||data.transparency!=='full'||data.prismContentTier!=='full'||data.materialTier!=='full'||
    !['full','refined','minimal'].includes(data.motion??'')||data.theme!=='slate'||data.prismAppearanceChoice!=='spatial-glass'||
    owner.dataset.referenceStudy!=='true')return null
  const css=getComputedStyle(owner)
  if(signature.some(([name,value])=>css.getPropertyValue(name).trim()!==value))return null
  // Do not desaturate a locally chosen focus colour. The component and
  // presentation aliases may change even when the material stays stock.
  const focus=css.getPropertyValue('--focus').trim()
  const neutralFocus=!!focus && ['--focus-color','--kp-ref-input-focus'].every(name=>{
    const local=css.getPropertyValue(name).trim()
    return !local || local===focus
  })
  return {key:neutralFocus ? key : key+'-local-focus',settings,neutralFocus}
}
export function useInputOpticalRole(ref:RefObject<HTMLElement|null>,enabled:boolean){
  const [value,setValue]=useState<InputRoleLease|null>(null)
  useLayoutEffect(()=>{
    const host=ref.current
    if(!host||!enabled||typeof matchMedia!=='function'||typeof MutationObserver!=='function'){setValue(null);return}
    const root=host.ownerDocument.documentElement
    const ancestors=()=>{const nodes:Node[]=[];for(let n:Node|null=host;n;n=n.parentNode)nodes.push(n);return nodes}
    let chain=ancestors()
    const sameChain=()=>{const now=ancestors();return now.length===chain.length&&now.every((node,i)=>node===chain[i])}
    const media=matchMedia(controlFallbackMedia(true))
    let live=true,active:AbortController|null=null,queued=false
    const policy=()=>ref.current===host&&host.isConnected&&!media.matches?readInputOpticalRole(root,host):null
    const relevant=(records:MutationRecord[])=>records.some(r=>r.type==='attributes'?chain.includes(r.target):Array.from(r.removedNodes).some(n=>chain.includes(n)))
    const retire=()=>{active?.abort();active=null}
    const queue=()=>{if(!queued){queued=true;queueMicrotask(()=>{queued=false;refresh()})}}
    const refresh=()=>{
      if(!live)return
      retire();chain=ancestors();const next=policy()
      if(!next){setValue(null);return}
      const lease=new AbortController();active=lease
      const current=()=>{
        if(!live||active!==lease||lease.signal.aborted)return false
        if(!sameChain()||relevant(observer.takeRecords())||policy()?.key!==next.key){retire();queue();return false}
        return true
      }
      setValue({...next,signal:lease.signal,isCurrent:current})
    }
    const observer=new MutationObserver(records=>{if(relevant(records)){retire();queue()}})
    observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-mode','data-material-tier',
      'data-material-style','data-material-capability','data-material-accessibility-fallback','data-prism-content-tier','data-transparency','data-motion','data-prism-appearance-choice','data-reference-study','dir','hidden','inert']})
    const changed=()=>{retire();queue()}
    media.addEventListener('change',changed);refresh()
    return()=>{live=false;retire();observer.disconnect();media.removeEventListener('change',changed)}
  },[ref,enabled])
  return enabled?value:null
}
