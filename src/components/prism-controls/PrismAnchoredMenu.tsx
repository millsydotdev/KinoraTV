import { lazy,Suspense,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { ContextMenu,type ContextMenuItem } from '../design-system/ContextMenu'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { backdropNodeAncestry, backdropNodeWasRemoved } from '../../vendor/liquid-glass-source/backdrop-owner'
import { safeHex } from '../../lib/theme'
import { stepSpring,type Spring } from '../vendor/liquid-glass-slider/physics'
import { PrismButton } from './PrismControls'
import './PrismAnchoredMenu.css'

const GlassLayer=lazy<ComponentType<GlassLayerProps>>(()=>import('../../vendor/liquid-glass-source/glass-layer').then(m=>({default:m.GlassLayer}),()=>({default:()=>null})))
type Geometry={left:number;top:number;width:number;height:number;radius:number}
const keys=['left','top','width','height','radius'] as const
const geometry=(element:HTMLElement):Geometry=>{
  const r=element.getBoundingClientRect(),radius=parseFloat(getComputedStyle(element).borderTopLeftRadius)
  return {left:r.left,top:r.top,width:r.width,height:r.height,radius:Number.isFinite(radius)?radius:Math.min(r.width,r.height)/2}
}
const usable=(r:Geometry)=>keys.every(k=>Number.isFinite(r[k]))&&r.width>0&&r.height>0

type TravelClock={time:number;target:Geometry}
type TravelState=Record<keyof Geometry,Spring>
/** The pinned spring solution is analytic, so a late frame must advance by
 * elapsed monotonic time, not an artificial single 32ms frame. A changed
 * target takes effect at its observed boundary; never apply old elapsed time
 * retroactively toward a newly opened, resized or reversed owner. */
export function advanceAnchoredMenuTravel(state:TravelState,clock:TravelClock,end:Geometry,time:number):boolean {
  const current=Number.isFinite(time)?Math.max(clock.time,time):clock.time
  // At 60 real seconds these damped analytic springs have converged far
  // beyond their existing settled tolerance; bound numeric input after sleep.
  const dt=Math.min(60,(current-clock.time)/1000)
  const changed=keys.some(key=>clock.target[key]!==end[key])
  let moving=false
  for(const key of keys){
    const position=key==='left'||key==='top'
    moving=stepSpring(state[key],clock.target[key],position?19:15,position ? .7 : .84,dt)||moving
  }
  clock.time=current
  if(changed)clock.target={...end}
  return moving||changed
}

/** Only the trigger's current explicitly marked backdrop may own its portal. */
export function resolveAnchoredMenuBackdrop(trigger:HTMLElement):HTMLElement|null {
  const owner=trigger.closest<HTMLElement>('[data-kp-menu-backdrop]')
  return trigger.isConnected&&owner?.isConnected&&owner.ownerDocument===trigger.ownerDocument&&owner!==trigger&&owner.contains(trigger)?owner:null
}
export function anchoredMenuBackdropContains(owner:HTMLElement,trigger:HTMLElement,target:Pick<Geometry,'left'|'top'|'width'|'height'>){
  if(resolveAnchoredMenuBackdrop(trigger)!==owner)return false
  const box=owner.getBoundingClientRect()
  return [box.left,box.top,box.right,box.bottom,target.left,target.top,target.width,target.height].every(Number.isFinite)&&
    box.width>0&&box.height>0&&target.width>0&&target.height>0&&
    target.left>=box.left-.75&&target.top>=box.top-.75&&target.left+target.width<=box.right+.75&&target.top+target.height<=box.bottom+.75
}

/** Real optical moving surface only. The native panel is never scaled, made
 * inert or hidden during travel; its fallback remains until actual optical
 * presentation is ready and physically coincides with the final panel. */
function MenuTravelGlass({trigger,panel,backdrop,open,tint,blur}:{trigger:HTMLElement;panel:HTMLElement|null;backdrop:HTMLElement;open:boolean;tint:number;blur:number}){
  const host=useRef<HTMLSpanElement>(null)
  const simulation=useRef<TravelState|null>(null)
  const [surfaceColor,setSurfaceColor]=useState<string|null>(null)
  const presented=useRef<DOMRectReadOnly|null>(null)
  const reconcile=useRef<()=>void>(()=>{})
  useLayoutEffect(()=>{
    const refresh=()=>setSurfaceColor(safeHex(getComputedStyle(panel??trigger).getPropertyValue('--surface-popover').trim()))
    const observer=new MutationObserver(refresh)
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme']})
    refresh();return()=>observer.disconnect()
  },[trigger,panel])
  useLayoutEffect(()=>{
    const node=host.current
    if(!node)return
    let frame=0,settled=false,disposed=false
    let clock:TravelClock|null=null
    const clear=()=>panel?.removeAttribute('data-kp-menu-optical-covered')
    const updateCover=()=>{
      const actual=panel?.getBoundingClientRect(),frameBox=presented.current
      const exact=actual&&frameBox&&(['left','top','width','height'] as const).every(k=>Math.abs(actual[k]-frameBox[k])<.75)
      if(surfaceColor&&open&&panel?.isConnected&&panel.ownerDocument===backdrop.ownerDocument&&
        actual&&frameBox&&anchoredMenuBackdropContains(backdrop,trigger,actual)&&anchoredMenuBackdropContains(backdrop,trigger,frameBox)&&
        settled&&exact&&node.hasAttribute('data-glass-ready'))panel.setAttribute('data-kp-menu-optical-covered','')
      else clear()
    }
    reconcile.current=updateCover
    const target=()=>geometry(open&&panel?.isConnected?panel:trigger)
    const paint=(time:number)=>{
      frame=0
      if(disposed)return
      const end=target()
      if(!usable(end)||!anchoredMenuBackdropContains(backdrop,trigger,end)){
        node.style.visibility='hidden';presented.current=null;clock=null;clear();return
      }
      if(!simulation.current){
        const initial=geometry(trigger)
        simulation.current=Object.fromEntries(keys.map(key=>[key,{x:initial[key],v:0}])) as TravelState
      }
      if(!clock)clock={time,target:{...end}}
      const state=simulation.current
      const moving=advanceAnchoredMenuTravel(state,clock,end,time)
      settled=!moving
      const painted={left:state.left.x,top:state.top.x,width:state.width.x,height:state.height.x}
      if((open||moving)&&anchoredMenuBackdropContains(backdrop,trigger,painted))node.style.visibility='visible'
      else node.style.visibility='hidden'
      node.style.left=state.left.x+'px';node.style.top=state.top.x+'px'
      node.style.width=Math.max(1,state.width.x)+'px';node.style.height=Math.max(1,state.height.x)+'px'
      node.style.borderRadius=Math.max(0,Math.min(state.radius.x,state.width.x/2,state.height.x/2))+'px'
      node.dataset.kpMenuMoving=moving?'true':'false'
      // The exact existing engine binds geometry changes through this event.
      node.dispatchEvent(new Event('glass-measure'))
      updateCover()
      if(moving)frame=requestAnimationFrame(paint)
    }
    const schedule=()=>{settled=false;presented.current=null;clear();if(!frame){if(!clock){const end=target();if(usable(end))clock={time:performance.now(),target:end}}frame=requestAnimationFrame(paint)}}
    const observer=new MutationObserver(updateCover)
    observer.observe(node,{attributes:true,attributeFilter:['data-glass-ready']})
    const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(schedule)
    resize?.observe(backdrop);resize?.observe(trigger);if(panel)resize?.observe(panel)
    // On removal/remount of the actual stage/trigger, revoke coverage before
    // another rendered frame can make the native portal transparent.
    let scoped=resolveAnchoredMenuBackdrop(trigger)===backdrop
    let admittedAncestry=backdropNodeAncestry(backdrop,trigger,node)
    const scopeObserver=new MutationObserver(records=>{
      const current=resolveAnchoredMenuBackdrop(trigger)===backdrop
      const retired=backdropNodeWasRemoved(records,...admittedAncestry)||
        records.some(record=>record.type==='attributes'&&record.target===backdrop)
      if(current===scoped&&!retired)return
      scoped=current;presented.current=null;clock=null;clear()
      node.style.visibility='hidden'
      // The exact portal host must discard cached pixels, not just redraw
      // their old texture. A non-bubbling one-way notification avoids loops.
      node.dispatchEvent(new Event('glass-backdrop-retire'))
      if(current){admittedAncestry=backdropNodeAncestry(backdrop,trigger,node);schedule()}
    })
    scopeObserver.observe(backdrop.ownerDocument,{childList:true,subtree:true,attributes:true,attributeFilter:['data-kp-menu-backdrop']})
    window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true)
    window.visualViewport?.addEventListener('resize',schedule);window.visualViewport?.addEventListener('scroll',schedule)
    schedule()
    return()=>{
      disposed=true;reconcile.current=()=>{};presented.current=null;if(frame)cancelAnimationFrame(frame);clear();observer.disconnect();resize?.disconnect();scopeObserver.disconnect()
      window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true)
      window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule)
    }
  },[trigger,panel,backdrop,open,surfaceColor,tint,blur])
  return createPortal(<span ref={host} aria-hidden="true" className="kp-menu-travel material-surface" data-material-surface="menu" data-glass-host="" data-glass-skip="">
    {surfaceColor&&<Suspense fallback={null}><GlassLayer material="clear" surface="clear" backdropElement={backdrop} except=".kp-menu-travel" tint={tint} blur={blur} optics={{tintColor:surfaceColor}} onFramePresented={box=>{presented.current=box;reconcile.current()}} swell={false} pull={false} live={false}/></Suspense>}
  </span>,backdrop.ownerDocument.body)
}

/** A distinct anchored nested menu. Generic pointer-context and flat centered
 * DropdownActions remain separate; this controller owns only its trigger and
 * actual native menu. Optical layer is optional and non-interactive. */
export function PrismAnchoredMenu({label,items,optical=false,disabled=false}:{label:string;items:readonly (ContextMenuItem|'separator')[];optical?:boolean;disabled?:boolean}){
  const id=useId(),[trigger,setTrigger]=useState<HTMLButtonElement|null>(null),[panel,setPanel]=useState<HTMLDivElement|null>(null)
  const [open,setOpen]=useState(false)
  const glass=useOpticalLayerSettings('menu')
  const expanded=open&&!disabled
  const backdrop=trigger?resolveAnchoredMenuBackdrop(trigger):null
  useEffect(()=>{if(disabled)setOpen(false)},[disabled])
  const anchor=useMemo(()=>expanded&&trigger?{element:trigger,over:'edge' as const}:undefined,[expanded,trigger])
  return <>
    <PrismButton ref={setTrigger} className="kp-anchored-menu-trigger" icon="more" aria-label={label} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded?id:undefined} disabled={disabled}
      onClick={event=>{if(!expanded)event.currentTarget.focus({preventScroll:true});setOpen(!expanded)}}>{label}</PrismButton>
    <ContextMenu open={expanded&&!!anchor} x={0} y={0} {...(anchor?{anchorPlacement:anchor}:{})} surface="menu" menuId={id} panelElementRef={setPanel}
      panelClassName="kp-lab-nested-menu-panel kp-anchored-menu-panel" items={[...items]} onClose={()=>setOpen(false)}/>
    {optical&&glass&&trigger&&backdrop&&<MenuTravelGlass trigger={trigger} panel={panel} backdrop={backdrop} open={expanded} tint={glass.tint} blur={glass.blur}/>}
  </>
}
