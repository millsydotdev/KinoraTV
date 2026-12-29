import { useLayoutEffect, useState } from 'react'
import { PrismPopover } from './PrismPopover'
import { POPOVER_REFERENCE_BENCHMARK_ACCENT } from './PrismPopoverOptics'
import { labAppearanceChoices, labCustomDefaults, resolveLabAppearance } from './labAppearance'
import { applyThemeTokensToElement } from '../../lib/theme'
import { useOwnedPopoverScene } from './PrismPopoverOwnedScene'
import './PrismPopoverParityStudy.css'

/** Standalone comparison adapter; the normal Controls Lab and product routes
 * are unchanged. Browser operators mount this under the real DEV Lab root. */
export function PrismPopoverParityStudy({light=false,full=true,reduceTransparency=false,open=false}:{
  light?:boolean;full?:boolean;reduceTransparency?:boolean;open?:boolean
}) {
  const {owner,canvas,scene}=useOwnedPopoverScene(light)
  const [actions,setActions]=useState(0)
  useLayoutEffect(()=>{
    if(!import.meta.env.DEV)return
    const root=document.documentElement
    const previous=new Map(Array.from(root.attributes,attribute=>[attribute.name,attribute.value]))
    const update=()=>{
      // The real standalone browser fixture previews the actual desktop mode.
      // Publish the existing effective material, motion, geometry and text
      // roles; never assert eligibility merely from a requested Full setting.
      root.dataset.mode='desktop'
      const choice=light?'light':'dim-charcoal'
      resolveLabAppearance(root,choice,full?'full':'balanced',reduceTransparency,labCustomDefaults,true)
      const settings=labAppearanceChoices.find(item=>item.id===choice)?.settings
      if(settings)applyThemeTokensToElement(root,settings.theme,'custom',POPOVER_REFERENCE_BENCHMARK_ACCENT,
        {...settings.appearance,roleOverrides:{...settings.appearance.roleOverrides,primaryActions:1,focus:1}},
        settings.themeMode,light?'light':'dark')
    }
    const queries=['(prefers-color-scheme: dark)','(prefers-reduced-transparency: reduce)','(forced-colors: active)','(prefers-contrast: more)','(prefers-reduced-motion: reduce)'].map(query=>matchMedia(query))
    for(const media of queries)media.addEventListener('change',update);update()
    return()=>{for(const media of queries)media.removeEventListener('change',update)
      for(const attribute of Array.from(root.attributes))if(!previous.has(attribute.name))root.removeAttribute(attribute.name)
      for(const [name,value] of previous)root.setAttribute(name,value)}
  },[light,full,reduceTransparency])
  if(!import.meta.env.DEV)return null
  return <main ref={owner} data-popover-parity-study="" data-parity-theme={light?'light':'dark'} data-parity-actions={actions}>
    <canvas className="kp-popover-parity-backdrop" ref={canvas} aria-hidden="true"/>
    <div className="kp-popover-parity-anchor">
      <PrismPopover triggerLabel="Playback options" title="Playback preferences" description="Adjust audio and subtitles."
        defaultOpen={open} over="center" comparison={{scene,light:light?'light':'dark',material:'frosted',closeActionId:'cancel'}}
        actions={[{id:'apply',label:'Apply',variant:'quiet',onSelect:()=>setActions(value=>value+1)},{id:'cancel',label:'Cancel',variant:'quiet'}]}/>
    </div>
  </main>
}
