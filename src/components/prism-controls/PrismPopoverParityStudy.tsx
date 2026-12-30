import { useLayoutEffect, useState } from 'react'
import { PrismPopover } from './PrismPopover'
import { popoverReferenceAppearance } from './PrismPopoverOptics'
import { labCustomDefaults, resolveLabAppearance } from './labAppearance'
import { applyThemeTokensToElement } from '../../lib/theme'
import { useOwnedPopoverScene } from './PrismPopoverOwnedScene'
import './PrismPopoverParityStudy.css'

/** Standalone comparison adapter; the normal Controls Lab and product routes
 * are unchanged. Browser operators mount this under the real DEV Lab root. */
export function PrismPopoverParityStudy({light=false,full=true,reduceTransparency=false,open=false}:{
  light?:boolean;full?:boolean;reduceTransparency?:boolean;open?:boolean
}) {
  const {owner,canvas,scene}=useOwnedPopoverScene(light)
  const [picked,setPicked]=useState<string|null>(null)
  useLayoutEffect(()=>{
    if(!import.meta.env.DEV)return
    const root=document.documentElement
    const previous=new Map(Array.from(root.attributes,attribute=>[attribute.name,attribute.value]))
    const update=()=>{
      // The real standalone browser fixture previews the actual desktop mode.
      // Publish the existing effective material, motion, geometry and text
      // roles; never assert eligibility merely from a requested Full setting.
      root.dataset.mode='desktop'
      const choice=light?'light':'kinora-default'
      resolveLabAppearance(root,choice,full?'full':'balanced',reduceTransparency,labCustomDefaults,true)
      const appearance=popoverReferenceAppearance(light)
      applyThemeTokensToElement(root,appearance.theme,appearance.accent,appearance.customAccent!,
        appearance.appearance,appearance.theme,light?'light':'dark')
    }
    const queries=['(prefers-color-scheme: dark)','(prefers-reduced-transparency: reduce)','(forced-colors: active)','(prefers-contrast: more)','(prefers-reduced-motion: reduce)'].map(query=>matchMedia(query))
    for(const media of queries)media.addEventListener('change',update);update()
    return()=>{for(const media of queries)media.removeEventListener('change',update)
      for(const attribute of Array.from(root.attributes))if(!previous.has(attribute.name))root.removeAttribute(attribute.name)
      for(const [name,value] of previous)root.setAttribute(name,value)}
  },[light,full,reduceTransparency])
  if(!import.meta.env.DEV)return null
  return <main ref={owner} data-popover-parity-study="" data-parity-theme={light?'light':'dark'} data-parity-selection={picked??'none'}>
    <canvas className="kp-popover-parity-backdrop" ref={canvas} aria-hidden="true"/>
    <div className="kp-popover-parity-anchor">
      <PrismPopover triggerLabel={picked??'Remind me'} triggerIcon="alarm" title="Remind me"
        description="We will send one notification, then leave you alone."
        defaultOpen={open} over="center" showCloseButton={false}
        comparison={{scene,light:light?'light':'dark',material:'frosted',dismissOnAction:true}}
        actions={[
          {id:'hour',label:'In an hour',icon:'alarm',onSelect:()=>setPicked('In an hour')},
          {id:'tonight',label:'Tonight at 8',icon:'moon',onSelect:()=>setPicked('Tonight at 8')},
          {id:'tomorrow',label:'Tomorrow morning',icon:'sunrise',onSelect:()=>setPicked('Tomorrow morning')},
        ]}/>
    </div>
  </main>
}
