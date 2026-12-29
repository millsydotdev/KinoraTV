import { useLayoutEffect, useRef, useState } from 'react'
import { PrismSceneDecoration, type PrismSceneOptions } from './PrismSceneDecoration'
import './PrismMaterialFace.css'

type Surface = 'playbackControls' | 'search' | 'notification'
type Props = { surface: Surface; optical?: PrismSceneOptions }

/** A paint-only slot for existing semantic hosts. The source is explicit.
 * Never infer a backdrop from page text, a CSS selector or an image URL.
 * Match the actual uniform host curvature or leave its CSS face untouched. */
export function PrismMaterialFace({surface, optical}:Props) {
  const node=useRef<HTMLSpanElement>(null)
  const [radius,setRadius]=useState<number|null>(null)
  const scene=optical?.scene
  const quiet=surface==='notification' && optical?.profile==='smoke-panel-dark'
  const [inset,setInset]=useState<string>()
  useLayoutEffect(()=>{
    const host=node.current?.parentElement
    if(!host||!scene||typeof ResizeObserver==='undefined'||typeof MutationObserver==='undefined')return
    const measure=()=>{
      const css=getComputedStyle(host)
      // Absolute children start at the padding edge. Include the actual
      // border in the lens so its crest meets the host's outer silhouette.
      if (quiet) {
        const borders=[css.borderTopWidth,css.borderRightWidth,css.borderBottomWidth,css.borderLeftWidth]
        setInset(borders.map(width => -(Number.parseFloat(width)||0)+'px').join(' '))
      }
      const corners=[css.borderTopLeftRadius,css.borderTopRightRadius,css.borderBottomLeftRadius,css.borderBottomRightRadius]
      const corner=corners[0]??''
      const length=parseFloat(corner)
      setRadius(corners.every(value=>value===corner)&&/^\d+(?:\.\d+)?px$/.test(corner)&&Number.isFinite(length)
        ?Math.min(host.clientWidth/2,host.clientHeight/2,length):null)
    }
    const size=new ResizeObserver(measure)
    size.observe(host)
    const changes=new MutationObserver(measure)
    for(let ancestor:HTMLElement|null=host;ancestor;ancestor=ancestor.parentElement){
      changes.observe(ancestor,{attributes:true,attributeFilter:['style','class','data-theme','data-prism-appearance-choice']})
    }
    measure()
    return ()=>{changes.disconnect();size.disconnect()}
  },[scene,quiet])
  if(!scene||!optical)return null
  const cluster=surface==='playbackControls'
  return <span ref={node} className="kp-material-face" aria-hidden="true" data-prism-surface={surface}
    style={quiet && inset ? {inset} : undefined} data-quiet-notice={quiet||undefined}>
    {radius!==null&&radius>0&&<PrismSceneDecoration
      passiveNotice={quiet && (optical.material ?? 'frosted') === 'frosted'}
      family={cluster?'button':'card'} defaultMaterial={cluster?'hybrid':'frosted'} defaultRadius={radius}
      options={{...optical,radius,role:surface,edgeFamily:cluster?'button':surface==='search'?'input':'panel'}}/>}
  </span>
}
