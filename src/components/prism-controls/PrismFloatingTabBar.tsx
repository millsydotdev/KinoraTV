import { createContext, useCallback, useContext, useId, useMemo, useRef, useEffect, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { getTopOverlay } from '../../lib/overlayFocus'
import { focusAndReveal } from '../../lib/remoteNav'
import type { InputAction, InputSourceKind } from '../../lib/inputManager'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import { usePrismSceneRole } from './PrismSceneDecoration'
import { tabBarLogicalX, tabBarPointerFrame, type TabPointerSlot } from './prismTabBarPointerMotion'
import './PrismFloatingTabBar.css'
import './PrismFloatingTabBar.first-party.css'

export type PrismFloatingTabBarItem<T extends string> = {
  value: T
  label: string
  /** Drawn at 28 px, whatever its own size. */
  icon: ReactNode
  disabled?: boolean
}

export interface PrismFloatingTabBarProps<T extends string> {
  items: readonly PrismFloatingTabBarItem<T>[]
  value: NoInfer<T>
  onValueChange: (value: NoInfer<T>) => void
  'aria-label': string
  children?: ReactNode
  className?: string
  style?: CSSProperties
  /** Explicit, leased stage pixels for the first-party outer glass. Missing or ineligible scenes keep the CSS bar. */
  scene?: PrismOpticalScene | null
  /** Explicit stock, dark appearance from the scene owner. Omit for adaptive roles. */
  opticalProfile?: 'neutral-tabs-dark'
}

export interface PrismFloatingTabBarPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string
  /** Keep inactive panel contents mounted. Defaults to true. */
  keepMounted?: boolean
}

type TabBarContextValue = { prefix: string; values: readonly string[]; selected: string }
const TabBarContext = createContext<TabBarContextValue | null>(null)
const tabId = (prefix: string, index: number) => `${prefix}-tab-${index}`
const panelId = (prefix: string, index: number) => `${prefix}-panel-${index}`

/** A labelled panel paired with a tab in the nearest PrismFloatingTabBar. */
export function PrismFloatingTabBarPanel({ value, keepMounted = true, children, id, ...props }: PrismFloatingTabBarPanelProps) {
  const context = useContext(TabBarContext)
  const index = context?.values.indexOf(value) ?? -1
  const active = context ? context.selected === value : true
  if (!keepMounted && !active) return null
  return <div {...props} id={id ?? (context && index >= 0 ? panelId(context.prefix, index) : undefined)}
    role="tabpanel" aria-labelledby={context && index >= 0 ? tabId(context.prefix, index) : undefined}
    hidden={context ? !active : undefined}>{children}</div>
}

function useTabBarPointer<T extends string>(
  listRef:RefObject<HTMLDivElement|null>,barRef:RefObject<HTMLDivElement|null>,lensRef:RefObject<HTMLSpanElement|null>,
  items:readonly PrismFloatingTabBarItem<T>[],value:T,onValueChange:(value:T)=>void,
){
  const current=useRef({items,value,onValueChange})
  current.current={items,value,onValueChange}
  useEffect(()=>{
    const host=listRef.current,bar=barRef.current,lens=lensRef.current
    if(!host||!bar||!lens)return
    type Active={pointerId:number;downTarget:HTMLButtonElement;rect:DOMRect;barRect:DOMRect;rtl:boolean;slots:TabPointerSlot[];startX:number;startY:number;startCenter:number;index:number}
    let active:Active|null=null,finishTimer=0,suppressUntil=0,suppressTarget:HTMLButtonElement|null=null
    const tabNodes=()=>Array.from(host.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]'))
    const logicalOffset=(gesture:Active)=>gesture.rtl?gesture.barRect.right-gesture.rect.right:gesture.rect.left-gesture.barRect.left
    const blockOffset=(gesture:Active)=>gesture.rect.top-gesture.barRect.top
    const apply=(gesture:Active,frame:NonNullable<ReturnType<typeof tabBarPointerFrame>>)=>{
      lens.style.insetInlineStart=`${logicalOffset(gesture)+frame.lensInlineStart}px`
      lens.style.insetBlockStart=`${blockOffset(gesture)+(gesture.rect.height-frame.lensHeight)/2}px`
      lens.style.width=`${frame.lensWidth}px`
      lens.style.height=`${frame.lensHeight}px`
      lens.hidden=false;lens.dataset.active=''
      bar.style.transition='none'
      bar.style.transform=`translate3d(${frame.barX.toFixed(2)}px,${frame.barY.toFixed(2)}px,0) scale(${frame.scaleX.toFixed(4)},${frame.scaleY.toFixed(4)})`
      host.dataset.pointerLens='';host.dataset.pointerPressed='';host.dataset.glassMoving='';bar.dataset.pointerActive=''
    }
    const clearActive=()=>{
      active=null
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',up)
      window.removeEventListener('pointercancel',cancel)
      window.removeEventListener('keydown',cancel,true)
    }
    const frameFor=(gesture:Active,x:number,y:number)=>{
      const logical=tabBarLogicalX(x,gesture.rect.left,gesture.rect.right,gesture.rtl)
      return tabBarPointerFrame({width:gesture.rect.width,height:gesture.rect.height,slots:gesture.slots,
        startX:gesture.startX,startY:gesture.startY,startCenter:gesture.startCenter,x:logical,y:y-gesture.rect.top,rtl:gesture.rtl})
    }
    const move=(event:PointerEvent)=>{
      if(!active||event.pointerId!==active.pointerId)return
      const frame=frameFor(active,event.clientX,event.clientY)
      if(frame){active.index=frame.index;apply(active,frame)}
    }
    const finish=(event:PointerEvent,choose:boolean)=>{
      if(!active||event.pointerId!==active.pointerId)return
      const gesture=active,frame=choose?frameFor(gesture,event.clientX,event.clientY):null
      const index=choose?(frame?.index??gesture.index):current.current.items.findIndex(item=>item.value===current.current.value&&!item.disabled)
      clearActive()
      if(choose&&frame)apply(gesture,frame)
      const item=current.current.items[index]
      if(choose&&item&&!item.disabled&&item.value!==current.current.value)current.current.onValueChange(item.value)
      const tab=tabNodes()[index]
      if(choose&&tab&&!tab.disabled)tab.focus({preventScroll:true})
      if(choose){suppressUntil=performance.now()+500;suppressTarget=gesture.downTarget}
      const targetSlot=gesture.slots[index]
      if(targetSlot){
        lens.style.insetInlineStart=`${logicalOffset(gesture)+targetSlot.center-(targetSlot.width+8)/2}px`
        lens.style.insetBlockStart=`${blockOffset(gesture)+4}px`
        lens.style.width=`${targetSlot.width+8}px`
        lens.style.height=`${Math.max(0,gesture.rect.height-8)}px`
      }
      lens.removeAttribute('data-active');lens.dataset.settling=''
      bar.style.transition='transform 280ms cubic-bezier(.2,.75,.2,1)';bar.style.transform='none'
      host.removeAttribute('data-pointer-pressed');bar.removeAttribute('data-pointer-active')
      finishTimer=window.setTimeout(()=>{
        lens.hidden=true;lens.removeAttribute('data-settling')
        lens.style.removeProperty('width');lens.style.removeProperty('inset-block-start');lens.style.removeProperty('height')
        host.removeAttribute('data-pointer-lens');host.removeAttribute('data-glass-moving')
        bar.style.removeProperty('transition')
      },280)
    }
    const up=(event:PointerEvent)=>finish(event,true)
    const cancel=(event:Event)=>{
      if(!active)return
      const pointerId='pointerId' in event?(event as PointerEvent).pointerId:undefined
      if(pointerId!==undefined&&pointerId!==active.pointerId)return
      finish(pointerId===undefined?{pointerId:active.pointerId} as PointerEvent:event as PointerEvent,false)
    }
    const down=(event:PointerEvent)=>{
      host.setAttribute('data-pointer-pointed','')
      if(event.button!==0||event.isPrimary===false||active)return
      suppressUntil=0;suppressTarget=null
      if(document.documentElement.dataset.motion==='reduce'||(typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches))return
      const target=event.target instanceof Element?event.target.closest<HTMLButtonElement>('[role="tab"]'):null
      if(!target||!host.contains(target)||target.disabled||target.getAttribute('aria-disabled')==='true')return
      const tabs=tabNodes(),index=tabs.indexOf(target)
      if(index<0)return
      const rect=host.getBoundingClientRect(),barRect=bar.getBoundingClientRect(),rtl=getComputedStyle(host).direction==='rtl'
      const slots=tabs.map(tab=>{
        const r=tab.getBoundingClientRect(),outside=r.right<=rect.left||r.left>=rect.right
        return {center:rtl?rect.right-(r.left+r.width/2):(r.left+r.width/2)-rect.left,width:r.width,disabled:tab.disabled||tab.getAttribute('aria-disabled')==='true'||outside}
      })
      const slot=slots[index]!
      active={pointerId:event.pointerId,downTarget:target,rect,barRect,rtl,slots,
        startX:tabBarLogicalX(event.clientX,rect.left,rect.right,rtl),startY:event.clientY-rect.top,startCenter:slot.center,index}
      window.clearTimeout(finishTimer)
      const initial=frameFor(active,event.clientX,event.clientY)
      if(initial)apply(active,initial)
      window.addEventListener('pointermove',move)
      window.addEventListener('pointerup',up)
      window.addEventListener('pointercancel',cancel)
      window.addEventListener('keydown',cancel,true)
    }
    const clickCapture=(event:MouseEvent)=>{
      if(!suppressUntil||performance.now()>suppressUntil||event.detail===0)return
      const target=event.target instanceof Element?event.target.closest('[role="tab"]'):null
      if(!target||target!==suppressTarget||!host.contains(target))return
      event.preventDefault();event.stopImmediatePropagation();suppressUntil=0;suppressTarget=null
    }
    const clearPointed=()=>host.removeAttribute('data-pointer-pointed')
    host.addEventListener('pointerdown',down)
    host.addEventListener('click',clickCapture,true)
    window.addEventListener('keydown',clearPointed,true)
    return()=>{
      clearActive();window.clearTimeout(finishTimer)
      host.removeEventListener('pointerdown',down);host.removeEventListener('click',clickCapture,true)
      window.removeEventListener('keydown',clearPointed,true)
      host.removeAttribute('data-pointer-lens');host.removeAttribute('data-pointer-pressed');host.removeAttribute('data-pointer-pointed');host.removeAttribute('data-glass-moving')
      bar.removeAttribute('data-pointer-active');bar.style.removeProperty('transform');bar.style.removeProperty('transition')
      lens.hidden=true;lens.removeAttribute('data-active');lens.removeAttribute('data-settling')
      lens.style.removeProperty('inset-inline-start');lens.style.removeProperty('inset-block-start');lens.style.removeProperty('width');lens.style.removeProperty('height')
    }
  },[items,listRef,barRef,lensRef])
}

export function PrismFloatingTabBar<T extends string>({
  items,
  value,
  onValueChange,
  'aria-label': label,
  children,
  className = '',
  style,
  scene = null, opticalProfile,
}: PrismFloatingTabBarProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLSpanElement>(null)
  const pointerLensRef = useRef<HTMLSpanElement>(null)
  const prefix = `kp-tabbar-${useId().replace(/:/g, '')}`
  const sceneRole = usePrismSceneRole('content', !!scene)
  // Optical paint is admitted only while both the caller's exact scene lease
  // and the current Appearance role lease remain live. AbortSignal.any retires
  // the renderer synchronously; the composed predicate also rejects stale
  // same-turn policy/scene ABA before a frame can be published.
  const admittedScene = useMemo(() => {
    if (!scene || !sceneRole || typeof AbortSignal.any !== 'function') return null
    const signal = AbortSignal.any([scene.signal, sceneRole.signal])
    return {
      ...scene,
      signal,
      isCurrent: () => !signal.aborted && sceneRole.isCurrent() && scene.isCurrent(),
    }
  }, [scene, sceneRole])

  // Own only navigation within this exact native tablist. The browser still owns
  // click, Enter, Space, focus, disabled state, and the single native tab stop.
  const navigationTarget = useCallback((key: 'left' | 'right' | 'first' | 'last') => {
    const root = rootRef.current
    const focused = document.activeElement
    if (!root || !(focused instanceof HTMLButtonElement) || focused.getAttribute('role') !== 'tab' ||
        focused.closest('.kp-floating-tabbar-frame') !== root) return null
    const list = focused.closest<HTMLElement>('[role="tablist"].kp-floating-tabbar-list')
    if (!list || list.closest('.kp-floating-tabbar-frame') !== root || focused.closest('[inert], [hidden], [aria-hidden="true"]')) return null
    const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .filter(tab => tab.closest('[role="tablist"]') === list)
    if (tabs.length !== items.length) return null
    const enabled = tabs.flatMap((tab, index) => {
      const item = items[index]
      return item && !item.disabled && !tab.disabled && tab.getAttribute('aria-disabled') !== 'true'
        ? [{ tab, item }] : []
    })
    const index = enabled.findIndex(entry => entry.tab === focused)
    if (index < 0) return null
    const direction = focused.closest('[dir]')?.getAttribute('dir')?.toLowerCase()
    const rtl = direction === 'rtl' || (direction !== 'ltr' && getComputedStyle(focused).direction === 'rtl')
    const forward = key === 'right' ? !rtl : rtl
    const next = key === 'first' ? 0 : key === 'last' ? enabled.length - 1
      : (index + (forward ? 1 : enabled.length - 1)) % enabled.length
    return enabled[next] ?? null
  }, [items])

  const activateNavigation = useCallback((target: NonNullable<ReturnType<typeof navigationTarget>>, source: InputSourceKind) => {
    if (document.activeElement !== target.tab) focusAndReveal(target.tab, true, source)
    if (target.item.value !== value) onValueChange(target.item.value)
  }, [onValueChange, value, navigationTarget])

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.nativeEvent.isComposing || event.target !== document.activeElement) return
    const key = event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right'
      : event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null
    if (!key) return
    const target = navigationTarget(key)
    if (!target) return
    event.preventDefault()
    event.stopPropagation()
    activateNavigation(target, 'keyboard')
  }

  useEffect(() => {
    const onInputAction = (event: Event) => {
      if (event.defaultPrevented || getTopOverlay()) return
      const detail = (event as CustomEvent<{ action: InputAction; source: InputSourceKind }>).detail
      if (!detail || (detail.source !== 'remote' && detail.source !== 'gamepad')) return
      if (detail.action !== 'left' && detail.action !== 'right') return
      const target = navigationTarget(detail.action)
      // A one-enabled-tab strip must not trap spatial remote focus.
      if (!target || target.tab === document.activeElement) return
      event.preventDefault()
      activateNavigation(target, detail.source)
    }
    window.addEventListener('kinora:input-action', onInputAction)
    return () => window.removeEventListener('kinora:input-action', onInputAction)
  }, [activateNavigation, navigationTarget])

  const preferredWidth = Math.max(0, items.length * 86 + 16)
  const barStyle: CSSProperties = { ...style, width: `min(100%, ${preferredWidth}px)` }
  const selectedIndex = items.findIndex(item => item.value === value && !item.disabled)
  const firstEnabled = items.findIndex(item => !item.disabled)
  const selectedOffset = selectedIndex <= 0 ? '4px' : `calc(4px + ${Array.from({ length: selectedIndex }, () => 'var(--kp-tabbar-column)').join(' + ')})`
  const rootValues = items.map(item => item.value)
  const context: TabBarContextValue = { prefix, values: rootValues, selected: value }
  useTabBarPointer(listRef, barRef, pointerLensRef, items, value, onValueChange)

  return (
    <div ref={rootRef} onKeyDownCapture={onKeyDownCapture} className={`kp-floating-tabbar-frame ${className}`.trim()}>
      <div ref={barRef} className="kp-floating-tabbar" style={barStyle}>
        <span ref={pointerLensRef} className="kp-tabbar-pointer-lens" aria-hidden="true" hidden />
        <TabBarContext.Provider value={context}>
          {children}
          <div ref={listRef} role="tablist" aria-label={label} aria-orientation="horizontal" className="kp-floating-tabbar-list"
            style={{ ['--kp-tabbar-count' as string]: Math.max(1, items.length) }}>
            {admittedScene && sceneRole && <PrismOpticalSurface className="kp-floating-tabbar-optical" scene={admittedScene}
              radius={31} material="frosted" edgeFamily="tabs" profile={opticalProfile} strength={sceneRole.opacity} frost={sceneRole.blur} />}
            <span ref={highlightRef} aria-hidden="true" data-glass-highlight="" hidden={selectedIndex < 0}
              style={{ insetInlineStart: selectedOffset, ['--tab-bar-pill' as string]: `calc(var(--kp-tabbar-column) + 8px)` }} />
            {items.map((item, index) => {
              const selected = item.value === value
              return <button key={item.value} type="button" role="tab" id={tabId(prefix, index)}
                aria-selected={selected} aria-controls={panelId(prefix, index)} disabled={item.disabled}
                tabIndex={selected && !item.disabled ? 0 : selectedIndex < 0 && index === firstEnabled ? 0 : -1}
                onClick={() => { if (!item.disabled && item.value !== value) onValueChange(item.value) }}>
                <span aria-hidden="true">{item.icon}</span><span>{item.label}</span>
              </button>
            })}
          </div>
        </TabBarContext.Provider>
      </div>
    </div>
  )
}
