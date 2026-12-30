import { useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState } from 'react'
import { createPortal } from 'react-dom'
import { ContextMenu,type ContextMenuItem } from '../design-system/ContextMenu'
import { Icon,type IconName } from '../Icon'
import { PrismOpticalSurface,type PrismOpticalScene } from './PrismOpticalSurface'
import { stockOverlay } from './PrismNeutralOpticalProfile'
import { resolveAnchoredMenuBackdrop,useAnchoredMenuRole,useAnchoredMenuScene,type MenuRoleLease } from './prismAnchoredMenuRole'
import './PrismAnchoredMenu.css'

export { resolveAnchoredMenuBackdrop } from './prismAnchoredMenuRole'
type Geometry={left:number;top:number;width:number;height:number;radius:number}
const keys=['left','top','width','height','radius'] as const
const geometry=(element:HTMLElement):Geometry=>{
  const r=element.getBoundingClientRect(),radius=parseFloat(getComputedStyle(element).borderTopLeftRadius)
  return {left:r.left,top:r.top,width:r.width,height:r.height,radius:Number.isFinite(radius)?radius:Math.min(r.width,r.height)/2}
}
const usable=(r:Geometry)=>keys.every(k=>Number.isFinite(r[k]))&&r.width>0&&r.height>0
const close = (a:number,b:number) => Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<.75
const coincides = (a:DOMRectReadOnly,b:DOMRectReadOnly) =>
  (['left','top','width','height'] as const).every(k=>close(a[k],b[k]))

type Spring={x:number;v:number}
type TravelClock={time:number;target:Geometry}
type TravelState=Record<keyof Geometry,Spring>
/** Use the exact neutral dark-card tint only for the resolver's verified stock
 * Kinora-default overlay; custom menu pigments retain their token-derived tint. */
function anchoredMenuOptics(role:MenuRoleLease, panel:HTMLElement|null){
  return panel && stockOverlay(panel)
    ? {...role.settings,edgeFamily:'panel' as const,profile:'smoke-panel-dark' as const,frost:10.25,tint:[0,0,0] as const,tintAmount:.6}
    : role.settings
}
/** Analytic matrix solution of the ordinary under-damped oscillator.
 * Independent from the old vendor engine; retains prior physical elapsed
 * time, exact settle tolerance, and no borrowed time on target reversal. */
function spring(state:Spring,target:number,frequency:number,damping:number,elapsed:number){
  const offset=state.x-target, velocity=state.v
  const decay=frequency*damping, angular=frequency*Math.sqrt(1-damping*damping)
  const c=Math.cos(angular*elapsed), s=Math.sin(angular*elapsed)/angular, exp=Math.exp(-decay*elapsed)
  state.x=target+exp*((c+decay*s)*offset+s*velocity)
  state.v=exp*((c-decay*s)*velocity-frequency*frequency*s*offset)
  if(Math.abs(state.x-target)<.0005*Math.max(1,Math.abs(target))&&Math.abs(state.v)<.005){
    state.x=target;state.v=0;return false
  }
  return true
}
export function advanceAnchoredMenuTravel(state:TravelState,clock:TravelClock,end:Geometry,time:number):boolean {
  const current=Number.isFinite(time)?Math.max(clock.time,time):clock.time
  const dt=Math.min(60,(current-clock.time)/1000)
  const changed=keys.some(key=>clock.target[key]!==end[key])
  let moving=false
  for(const key of keys){
    const position=key==='left'||key==='top'
    moving=spring(state[key],clock.target[key],position?19:15,position ? .7 : .84,dt)||moving
  }
  clock.time=current
  if(changed)clock.target={...end}
  return moving||changed
}
export function anchoredMenuBackdropContains(owner:HTMLElement,trigger:HTMLElement,target:Pick<Geometry,'left'|'top'|'width'|'height'>){
  if(resolveAnchoredMenuBackdrop(trigger)!==owner)return false
  const box=owner.getBoundingClientRect()
  return [box.left,box.top,box.right,box.bottom,target.left,target.top,target.width,target.height].every(Number.isFinite)&&
    box.width>0&&box.height>0&&target.width>0&&target.height>0&&
    target.left>=box.left-.75&&target.top>=box.top-.75&&target.left+target.width<=box.right+.75&&target.top+target.height<=box.bottom+.75
}

/** Anchor menu placement retains the reference eight-pixel side gap. Start
 * alignment is the existing default; centered alignment is an explicit opt-in. */
export function placeReferenceAnchoredMenu(anchor:Pick<DOMRect,'left'|'top'|'width'|'height'>,
  width:number,height:number,direction:'ltr'|'rtl',viewport:{left:number;top:number;width:number;height:number},align:'start'|'center'='start'){
  if(![anchor.left,anchor.top,anchor.width,anchor.height,width,height,viewport.left,viewport.top,viewport.width,viewport.height].every(Number.isFinite)||
    anchor.width<=0||anchor.height<=0||width<=0||height<=0||viewport.width<=0||viewport.height<=0)return null
  const minX=viewport.left+8,minY=viewport.top+8,maxX=viewport.left+viewport.width-8,maxY=viewport.top+viewport.height-8
  const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(value,Math.max(min,max)))
  const start=align==='center'?anchor.left+(anchor.width-width)/2:direction==='rtl'?anchor.left+anchor.width-width:anchor.left
  const below=anchor.top+anchor.height+8,above=anchor.top-height-8
  return {x:clamp(start,minX,maxX-width),y:clamp(below+height<=maxY||above<minY?below:above,minY,maxY-height)}
}
const viewport = () => {
  const vv=window.visualViewport
  return {left:vv?.offsetLeft??0,top:vv?.offsetTop??0,width:vv?.width??(document.documentElement.clientWidth||window.innerWidth),height:vv?.height??window.innerHeight}
}
function useReferencePosition(trigger:HTMLButtonElement|null,panel:HTMLDivElement|null,expanded:boolean,align:'start'|'center'){
  useLayoutEffect(()=>{
    if(!expanded||!trigger||!panel)return
    let live=true
    const place=()=>{
      if(!live||!trigger.isConnected||!panel.isConnected)return
      const rect=panel.getBoundingClientRect()
      const target=placeReferenceAnchoredMenu(trigger.getBoundingClientRect(),rect.width,rect.height,
        getComputedStyle(trigger).direction==='rtl'?'rtl':'ltr',viewport(),align)
      if(!target)return
      const left=target.x+'px',top=target.y+'px'
      if(panel.style.left!==left)panel.style.left=left
      if(panel.style.top!==top)panel.style.top=top
    }
    // ContextMenu continues owning the real portal/scroll/focus. Its
    // centered geometry write is reconciled only on this exact panel.
    const observer=new MutationObserver(place)
    observer.observe(panel,{attributes:true,attributeFilter:['style']})
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(place):null
    resize?.observe(trigger);resize?.observe(panel)
    window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
    window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place)
    place()
    return()=>{
      live=false;observer.disconnect();resize?.disconnect()
      window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)
      window.visualViewport?.removeEventListener('resize',place);window.visualViewport?.removeEventListener('scroll',place)
    }
  },[trigger,panel,expanded,align])
}

/** ContextMenu's actual adjacent portal child only; no global submenu styling. */
export function resolveAnchoredSubmenu(panel:HTMLDivElement|null):HTMLDivElement|null{
  if(!panel?.isConnected)return null
  const parents=panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"][aria-haspopup="menu"][aria-expanded="true"]:not([disabled])')
  if(parents.length!==1)return null
  const label=parents[0]?.querySelector('.ds-context-label')?.textContent
  if(!label||!panel.parentElement)return null
  // React can insert a later portal sibling after a decorative travel host.
  // Require a unique actual active owner and matching native submenu among
  // that exact portal's children; an ambiguous sibling is never styled.
  const siblings=Array.from(panel.parentElement.children)
  const competing=siblings.filter(node=>node.classList.contains('ds-context-menu')&&!node.classList.contains('ds-context-submenu')&&
    Array.from(node.querySelectorAll('[role="menuitem"][aria-haspopup="menu"][aria-expanded="true"]:not([disabled])'))
      .some(item=>item.querySelector('.ds-context-label')?.textContent===label))
  const candidates=siblings.filter((node):node is HTMLDivElement=>node instanceof HTMLDivElement&&node.isConnected&&
    node.classList.contains('ds-context-submenu')&&node.getAttribute('role')==='menu'&&node.getAttribute('data-material-surface')==='submenu'&&
    node.getAttribute('aria-label')===label+' submenu')
  return competing.length===1&&competing[0]===panel&&candidates.length===1?candidates[0]!:null
}
function useMenuFallbackAuthority(panel:HTMLElement|null,role:MenuRoleLease|null){
  useLayoutEffect(()=>{
    if(!panel||!role||!role.current())return
    panel.setAttribute('data-kp-menu-optical-authority','')
    const retire=()=>panel.removeAttribute('data-kp-menu-optical-authority')
    role.signal.addEventListener('abort',retire)
    return()=>{retire();role.signal.removeEventListener('abort',retire)}
  },[panel,role])
}
function useAnchoredSubmenu(panel:HTMLDivElement|null,expanded:boolean){
  const [child,setChild]=useState<HTMLDivElement|null>(null)
  useLayoutEffect(()=>{
    if(!panel||!expanded){setChild(null);return}
    let last:HTMLDivElement|null=null
    let childObserver:MutationObserver|null=null
    const refresh=()=>{
      const next=resolveAnchoredSubmenu(panel)
      if(last!==next){childObserver?.disconnect();childObserver=null;last?.removeAttribute('data-kp-anchored-submenu')}
      if(next){
        next.setAttribute('data-kp-anchored-submenu','')
        const min=Math.min(176,Math.max(0,viewport().width-16))+'px'
        if(next.style.minWidth!==min)next.style.minWidth=min
      }
      if(last!==next){last=next;setChild(next);if(next){childObserver=new MutationObserver(refresh);childObserver.observe(next,{attributes:true,attributeFilter:['style']})}}
    }
    const observer=new MutationObserver(refresh)
    observer.observe(panel,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-expanded','disabled']})
    if(panel.parentElement)observer.observe(panel.parentElement,{childList:true})
    window.addEventListener('resize',refresh)
    window.visualViewport?.addEventListener('resize',refresh)
    refresh()
    return()=>{
      observer.disconnect();childObserver?.disconnect();last?.removeAttribute('data-kp-anchored-submenu')
      window.removeEventListener('resize',refresh);window.visualViewport?.removeEventListener('resize',refresh)
      setChild(null)
    }
  },[panel,expanded])
  return expanded?child:null
}

/** First-party optical surface travels from the exact connected trigger to
 * the actual native panel, never scales or hides the native menu rows.
 * During unqualified moving frames the CSS envelope is honest fallback;
 * only a real settled coincident canvas may retire the panel fill. */
function MenuTravelSurface({trigger,panel,owner,open,role,scene,animate=true}:{
  trigger:HTMLElement;panel:HTMLElement|null;owner:HTMLElement;open:boolean;
  role:MenuRoleLease;scene:PrismOpticalScene;animate?:boolean
}){
  const host=useRef<HTMLSpanElement>(null)
  const simulation=useRef<TravelState|null>(null)
  const reconcile=useRef<()=>void>(()=>{})
  useLayoutEffect(()=>{
    const node=host.current
    if(!node)return
    let frame=0,settled=false,disposed=false
    let clock:TravelClock|null=null
    const clear=()=>panel?.removeAttribute('data-kp-menu-optical-covered')
    const current=()=>!disposed&&role.current()&&!scene.signal.aborted&&scene.isCurrent()&&
      resolveAnchoredMenuBackdrop(trigger)===owner
    const updateCover=()=>{
      const canvas=node.querySelector<HTMLCanvasElement>('canvas[data-optical-ready]')
      const actual=panel?.getBoundingClientRect(),box=canvas?.getBoundingClientRect()
      if(open&&settled&&current()&&panel?.isConnected&&actual&&box&&coincides(actual,box)&&
        anchoredMenuBackdropContains(owner,trigger,actual)&&anchoredMenuBackdropContains(owner,trigger,box))panel.setAttribute('data-kp-menu-optical-covered','')
      else clear()
    }
    reconcile.current=updateCover
    const retire=()=>{
      clear();node.style.visibility='hidden';node.dataset.kpMenuMoving='false'
      if(animate)trigger.removeAttribute('data-kp-menu-travelling')
      if(frame)cancelAnimationFrame(frame);frame=0
    }
    const target=()=>geometry(open&&panel?.isConnected?panel:trigger)
    const paint=(time:number)=>{
      frame=0
      if(!current()){retire();return}
      const end=target()
      if(!usable(end)||!anchoredMenuBackdropContains(owner,trigger,end)){retire();clock=null;return}
      if(!simulation.current||!animate){
        const initial=animate?geometry(trigger):end
        simulation.current=Object.fromEntries(keys.map(key=>[key,{x:initial[key],v:0}])) as TravelState
      }
      if(!clock)clock={time,target:{...end}}
      const state=simulation.current
      const moving=animate&&advanceAnchoredMenuTravel(state,clock,end,time)
      settled=!moving
      const painted={left:state.left.x,top:state.top.x,width:state.width.x,height:state.height.x}
      const visible=(open||moving)&&anchoredMenuBackdropContains(owner,trigger,painted)
      node.style.visibility=visible?'visible':'hidden'
      node.style.left=state.left.x+'px';node.style.top=state.top.x+'px'
      node.style.width=Math.max(1,state.width.x)+'px';node.style.height=Math.max(1,state.height.x)+'px'
      node.style.borderRadius=Math.max(0,Math.min(state.radius.x,state.width.x/2,state.height.x/2))+'px'
      node.dataset.kpMenuMoving=moving?'true':'false'
      if(animate)trigger.toggleAttribute('data-kp-menu-travelling',moving)
      updateCover()
      if(moving)frame=requestAnimationFrame(paint)
    }
    const schedule=()=>{
      clear();settled=false
      if(!frame&&current()){
        if(!clock){const end=target();if(usable(end))clock={time:performance.now(),target:end}}
        frame=requestAnimationFrame(paint)
      }
    }
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null
    resize?.observe(owner);resize?.observe(trigger);if(panel)resize?.observe(panel)
    const position=panel?new MutationObserver(records=>{
      if(records.some(record=>record.attributeName==='style'))schedule()
    }):null
    if(panel)position?.observe(panel,{attributes:true,attributeFilter:['style']})
    role.signal.addEventListener('abort',retire);scene.signal.addEventListener('abort',retire)
    window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true)
    window.visualViewport?.addEventListener('resize',schedule);window.visualViewport?.addEventListener('scroll',schedule)
    schedule()
    return()=>{
      disposed=true;reconcile.current=()=>{};retire();resize?.disconnect();position?.disconnect()
      role.signal.removeEventListener('abort',retire);scene.signal.removeEventListener('abort',retire)
      window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true)
      window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule)
    }
  },[trigger,panel,owner,open,role,scene,animate])
  return createPortal(<span ref={host} aria-hidden="true" className={`kp-menu-travel${animate?'':' kp-menu-sub-travel'}`}>
    <PrismOpticalSurface scene={scene} radius={24} {...anchoredMenuOptics(role,panel)} onReadyChange={()=>reconcile.current()}/>
  </span>,owner.ownerDocument.body)
}

/** Distinct nested Menu; flat DropdownActions and shared pointer-context
 * menus remain unchanged. Explicit scene lease is optional on the real owner. */
export function PrismAnchoredMenu({label,items,optical=false,disabled=false,icon,iconOnly=false,scene,align='start'}:{
  label:string;items:readonly (ContextMenuItem|'separator')[];optical?:boolean;disabled?:boolean;align?:'start'|'center';
  icon?:IconName;iconOnly?:boolean;scene?:PrismOpticalScene|null
}){
  const id=useId(),[trigger,setTrigger]=useState<HTMLButtonElement|null>(null),[panel,setPanel]=useState<HTMLDivElement|null>(null)
  const [open,setOpen]=useState(false)
  const expanded=open&&!disabled
  const backdrop=trigger?resolveAnchoredMenuBackdrop(trigger):null
  const role=useAnchoredMenuRole('menu',optical&&!disabled)
  const stock=!!role&&document.documentElement.dataset.theme==='dark'&&stockOverlay(document.documentElement)
  const submenu=useAnchoredSubmenu(panel,expanded)
  const subRole=useAnchoredMenuRole('submenu',optical&&!!submenu)
  const exactScene=useAnchoredMenuScene(trigger,scene,role)
  const exactSubScene=useAnchoredMenuScene(trigger,scene,subRole)
  useEffect(()=>{if(disabled)setOpen(false)},[disabled])
  const anchor=useMemo(()=>expanded&&trigger?{element:trigger,over:'edge' as const}:undefined,[expanded,trigger])
  useReferencePosition(trigger,panel,expanded,align)
  useMenuFallbackAuthority(panel,role);useMenuFallbackAuthority(submenu,subRole)
  useLayoutEffect(()=>{
    if(!trigger)return
    const admitted=!!(exactScene&&!exactScene.signal.aborted&&exactScene.isCurrent())
    trigger.toggleAttribute('data-kp-menu-morph',admitted)
    const retire=()=>trigger.removeAttribute('data-kp-menu-morph')
    exactScene?.signal.addEventListener('abort',retire)
    return()=>{retire();exactScene?.signal.removeEventListener('abort',retire)}
  },[trigger,exactScene])
  const triggerReady=useCallback((ready:boolean)=>{
    const canvas=trigger?.querySelector<HTMLCanvasElement>('canvas[data-optical-ready]')
    trigger?.toggleAttribute('data-kp-menu-trigger-covered',!!(ready&&!expanded&&canvas&&role?.current()&&
      exactScene?.isCurrent()&&coincides(canvas.getBoundingClientRect(),trigger.getBoundingClientRect())))
  },[trigger,expanded,role,exactScene])
  useLayoutEffect(()=>{
    if(expanded||!exactScene)trigger?.removeAttribute('data-kp-menu-trigger-covered')
    return()=>trigger?.removeAttribute('data-kp-menu-trigger-covered')
  },[trigger,expanded,exactScene])
  return <>
    <button ref={setTrigger} type="button" className="kp-anchored-menu-trigger" aria-label={label} aria-haspopup="menu" aria-expanded={expanded} data-menu-align={align}
      aria-controls={expanded?id:undefined} disabled={disabled} data-menu-trigger-icon={Boolean(icon)||iconOnly||undefined} data-menu-trigger-icon-only={iconOnly||undefined}
      onClick={event=>{if(!expanded)event.currentTarget.focus({preventScroll:true});setOpen(!expanded)}}>
      {!expanded&&role&&exactScene&&<PrismOpticalSurface scene={exactScene} radius={24} {...anchoredMenuOptics(role,null)} onReadyChange={triggerReady}/>}
      <span className="kp-menu-trigger-glyph" aria-hidden="true"><Icon name={icon??'more'} size={16}/></span>
      <span className="ds-btn-label kp-menu-trigger-label">{label}</span>
    </button>
    <ContextMenu open={expanded&&!!anchor} x={0} y={0} {...(anchor?{anchorPlacement:anchor}:{})} surface="menu" menuId={id} menuLabel={label}
      panelElementRef={setPanel} panelClassName={stock?'kp-anchored-menu-panel kp-anchored-menu-stock':'kp-anchored-menu-panel'} items={[...items]} onClose={()=>setOpen(false)}/>
    {role&&exactScene&&trigger&&backdrop&&<MenuTravelSurface trigger={trigger} panel={panel} owner={backdrop} open={expanded} role={role} scene={exactScene}/>}
    {subRole&&exactSubScene&&trigger&&backdrop&&submenu&&<MenuTravelSurface trigger={trigger} panel={submenu} owner={backdrop} open={true}
      role={subRole} scene={exactSubScene} animate={false}/>}
  </>
}
