import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../Icon'
import { PrismButton } from './PrismControls'
import './PrismMediaAccordion.css'

export interface PrismMediaAccordionItem {
  id:string
  title:string
  description?:string
  content:ReactNode
  image?:{src:string;alt:string}
  disabled?:boolean
}
interface Props {
  label:string
  items:readonly PrismMediaAccordionItem[]
  variant?:'pills'|'tiles'
  activeId?:string|null
  defaultActiveId?:string|null
  onActiveChange?:(id:string|null)=>void
}
/** Original first-party expanding media cards; basic native details remains
 * a separate lightweight disclosure. Real buttons, one open item, genuine
 * previous/next/close navigation, and exact focus return. */
export function PrismMediaAccordion({label,items,variant='pills',activeId,defaultActiveId=null,onActiveChange}:Props){
  const id=useId(),[local,setLocal]=useState(defaultActiveId)
  const selected=activeId===undefined?local:activeId
  const active=items.find(item=>item.id===selected&&!item.disabled)?.id??null
  const enabled=items.filter(item=>!item.disabled)
  const index=enabled.findIndex(item=>item.id===active)
  const headers=useRef(new Map<string,HTMLButtonElement>())
  const pendingFocus=useRef<{expected:string|null;header:string;origin:Element|null}|null>(null)
  useLayoutEffect(()=>{
    const pending=pendingFocus.current
    if(pending){pendingFocus.current=null;if(active===pending.expected&&(document.activeElement===pending.origin||document.activeElement===document.body))headers.current.get(pending.header)?.focus({preventScroll:true})}
  },[active])
  const change=(next:string|null,focus?:string)=>{
    if(next===active||next!==null&&!enabled.some(item=>item.id===next))return
    pendingFocus.current=focus?{expected:next,header:focus,origin:document.activeElement}:null
    if(activeId===undefined)setLocal(next)
    onActiveChange?.(next)
  }
  const close=()=>{if(active)change(null,active)}
  const move=(delta:number)=>{
    const target=enabled[index+delta]
    if(target)change(target.id,target.id)
  }
  const moveHeader=(event:KeyboardEvent<HTMLButtonElement>,header:string)=>{
    if(event.altKey||event.ctrlKey||event.metaKey||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return
    const at=enabled.findIndex(item=>item.id===header),next=event.key==='Home'?0:event.key==='End'?enabled.length-1:event.key==='ArrowDown'?Math.min(enabled.length-1,at+1):Math.max(0,at-1)
    const target=enabled[next];if(target){event.preventDefault();headers.current.get(target.id)?.focus()}
  }
  return <section className="kp-media-accordion" data-variant={variant} aria-label={label} role="group"
    onKeyDown={event=>{if(event.key==='Escape'&&active){event.preventDefault();event.stopPropagation();close()}}}>
    {active&&<div className="kp-media-accordion-toolbar" role="group" aria-label="Accordion navigation">
      <PrismButton icon="up" aria-label="Previous card" disabled={index<=0} onClick={()=>move(-1)}/>
      <PrismButton icon="down" aria-label="Next card" disabled={index<0||index>=enabled.length-1} onClick={()=>move(1)}/>
      <PrismButton icon="close" aria-label="Close card" onClick={close}/>
    </div>}
    <div className="kp-media-accordion-list">
      {items.map((item,itemIndex)=>{
        const expanded=item.id===active,buttonId=`${id}-heading-${itemIndex}`,panelId=`${id}-panel-${itemIndex}`
        return <article key={item.id} className="kp-media-accordion-item material-surface" data-material-surface="popover" data-expanded={expanded?'true':undefined}>
          <h3><button ref={node=>{if(node)headers.current.set(item.id,node);else headers.current.delete(item.id)}} type="button" className="kp-media-accordion-header" id={buttonId}
            disabled={item.disabled} aria-expanded={expanded} aria-controls={panelId} onKeyDown={event=>moveHeader(event,item.id)} onClick={()=>change(expanded?null:item.id)}>
            <span>{item.title}</span><Icon name={expanded?'up':'down'} size={18}/></button></h3>
          <div className="kp-media-accordion-fold" data-open={expanded?'true':undefined}>
            <div className="kp-media-accordion-panel" id={panelId} role="region" aria-labelledby={buttonId} aria-hidden={!expanded||undefined} inert={!expanded||undefined}>
              {item.image&&expanded&&<img src={item.image.src} alt={item.image.alt} loading="lazy"/>}
              {item.description&&<p>{item.description}</p>}{item.content}
            </div>
          </div>
        </article>
      })}
    </div>
  </section>
}

export function MediaAccordionStudy(){
  const [variant,setVariant]=useState<'pills'|'tiles'>('pills')
  const [open,setOpen]=useState<string|null>(null)
  return <section className="kp-card" data-sample="accordion-media"><h2>Expanding media accordion</h2>
    <label>Accordion treatment <select value={variant} onChange={event=>setVariant(event.currentTarget.value==='tiles'?'tiles':'pills')}><option value="pills">Pills to cards</option><option value="tiles">Tiles to cards</option></select></label>
    <PrismMediaAccordion activeId={open} onActiveChange={setOpen} label="Media preferences" variant={variant} items={[
      {id:'picture',title:'Picture',description:'Tune the authored sample view.',image:{src:'/art/low-orbit.jpg',alt:'Kinora sample artwork'},content:<p>Picture options keep the actual source metadata separate.</p>},
      {id:'audio',title:'Audio',description:'Choose the original language for this sample.',image:{src:'/art/live-ocean.jpg',alt:'Kinora sample artwork'},content:<p>Audio controls preserve the viewer’s preferences.</p>},
      {id:'blocked',title:'Unavailable',disabled:true,content:null},
      {id:'accessibility',title:'Accessibility',description:'Captions and spoken programme descriptions.',content:<p>Use the viewer’s accessibility preferences.</p>},
    ]}/>
    <output aria-label="Selected media accordion item">{open??'No card open'}</output>
  </section>
}
