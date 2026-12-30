import { useCallback, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { PrismButton } from './PrismControls'
import type { IconName } from '../Icon'
import { PrismPopoverOptics, type PrismPopoverOpticalOptions, type PopoverGeometryLease } from './PrismPopoverOptics'
import './PrismPopover.css'

type Rect = { left: number; top: number; width: number; height: number }
type Side = 'top' | 'bottom'
type Align = 'start' | 'center' | 'end'
type Over = 'center' | 'edge'
export type PrismPopoverModal = boolean | 'trap-focus'
interface Placement { left: number; top: number; maxWidth: number; maxHeight: number; side: 'center' | Side; originX: number; originY: number; shadowBlurLimit: number; shadowOffsetLimit: number; startScaleX: number; startScaleY: number }
const clamp = (value: number, lower: number, upper: number) => Math.round(Math.max(lower, Math.min(upper, value)))

/** Compute only from the actual anchor, viewport and panel, with logical RTL alignment. */
export function placePrismPopover(anchor: Rect, size: { width: number; height: number }, viewport: Rect,
  over: Over = 'center', preferredSide: Side = 'bottom', align: Align = 'center', rtl = false, coverEdge = false): Placement {
  const inset = Math.min(12, Math.max(0, Math.min(viewport.width, viewport.height) / 4))
  const minX = viewport.left + inset, minY = viewport.top + inset
  const maxX = viewport.left + viewport.width - inset, maxY = viewport.top + viewport.height - inset
  const maxWidth = Math.max(0, Math.floor(maxX - minX))
  const width = Math.min(size.width, maxWidth)
  const viewportRoom = Math.max(0, maxY - minY)
  const roomAbove = Math.min(viewportRoom, Math.max(0, anchor.top + (coverEdge ? anchor.height : -8) - minY))
  const roomBelow = Math.min(viewportRoom, Math.max(0, maxY - anchor.top - (coverEdge ? 0 : anchor.height + 8)))
  const room = preferredSide === 'top' ? roomAbove : roomBelow
  const otherRoom = preferredSide === 'top' ? roomBelow : roomAbove
  const side: Placement['side'] = over === 'center' || Math.max(room, otherRoom) < Math.min(44, size.height) ? 'center' : room >= size.height || room >= otherRoom ? preferredSide : preferredSide === 'top' ? 'bottom' : 'top'
  const maxHeight = Math.max(0, Math.floor(side === 'center' ? maxY - minY : side === 'top' ? roomAbove : roomBelow))
  const height = Math.min(size.height, maxHeight)
  const logicalStart = rtl ? anchor.left + anchor.width - width : anchor.left
  const logicalEnd = rtl ? anchor.left : anchor.left + anchor.width - width
  const centerX = anchor.left + anchor.width / 2, centerY = anchor.top + anchor.height / 2
  const left = clamp(align === 'start' ? logicalStart : align === 'end' ? logicalEnd : centerX - width / 2, minX, Math.max(minX, maxX - width))
  // Snap the anchor center once, keeping the true half-height of a fractional panel.
  const top = coverEdge && side === 'center'
    ? Math.max(minY, Math.min(maxY - height, Math.round(centerY) - height / 2))
    : clamp(side === 'center' ? centerY - height / 2 : side === 'top' ? anchor.top - height + (coverEdge ? anchor.height : -8) : anchor.top + (coverEdge ? 0 : anchor.height + 8), minY, Math.max(minY, maxY - height))
  // Reserve room for the downward cast and its 1.5 blur-radius paint
  // envelope without moving the trigger or shrinking action targets.
  const below = Math.max(0, viewport.top + viewport.height - top - height)
  const shadowOffsetLimit = Math.floor(below / 4)
  const shadowRoom = Math.min(left - viewport.left, viewport.left + viewport.width - left - width,
    top - viewport.top, below - shadowOffsetLimit)
  const shadowBlurLimit = Math.floor(Math.max(0, shadowRoom) / 1.5)
  return { left, top, maxWidth, maxHeight, side, shadowBlurLimit, shadowOffsetLimit, originX: clamp(centerX - left, 0, width), originY: clamp(centerY - top, 0, height),
    startScaleX: width > 0 ? Math.max(.05,Math.min(1,anchor.width / width)) : 1,
    startScaleY: height > 0 ? Math.max(.05,Math.min(1,anchor.height / height)) : 1 }
}

export interface PrismPopoverAction { id: string; label: string; icon?: IconName; onSelect?: () => void; disabled?: boolean; variant?: 'quiet' | 'solid' }
interface PrismPopoverProps {
  triggerLabel: string; triggerIcon?: IconName; title: string; description?: string
  actions?: readonly PrismPopoverAction[]
  children?: ReactNode
  over?: Over; side?: Side; align?: Align
  open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; disabled?: boolean
  /** `true` makes the rest of the document inert; `trap-focus` keeps Tab inside while leaving the page usable. */
  modal?: PrismPopoverModal
  /** Hide the visible Close button when the surrounding interaction already supplies dismissal (Escape/outside). */
  showCloseButton?: boolean
  /** Explicit first-party compact comparison. Ordinary Popovers retain their existing layout. */
  comparison?: PrismPopoverOpticalOptions & {
    closeActionId?: string
    /** Some reference specimens dismiss after every selected action. */
    dismissOnAction?: boolean
    /** Isolated comparison artwork, keyed to the same actions on either side. */
    actionGlyphs?: ReadonlyMap<string,ReactNode>
  }
}
type FocusReturnMode = 'immediate' | 'after-pointer'
type PointerReturn = { phase: 'waiting' | 'released' | 'retired'; onReleased?: () => void; cancel: () => void }
type FocusReturnOwner = { mode: FocusReturnMode; anchor: HTMLButtonElement; panel: HTMLDivElement; pointer?: PointerReturn; expiry?: number }
function retireFocusOwner(owner: FocusReturnOwner | null): void {
  if (!owner) return
  owner.pointer?.cancel()
  if (owner.expiry !== undefined) window.clearTimeout(owner.expiry)
  owner.expiry = undefined
}
// A captured pointerdown can precede touch focus by an entire held gesture.
// Subscribe at admission so even a controlled close that commits after release
// can distinguish its exact current pointer. Never return focus while held.
function waitForPointerRelease(pointerId: number, abandon: () => void): PointerReturn {
  let deadline = 0, uncommitted = 0
  const remove = () => {
    window.removeEventListener('pointerup', finish, true)
    window.removeEventListener('pointercancel', finish, true)
    window.clearTimeout(deadline)
  }
  const pointer: PointerReturn = {
    phase: 'waiting',
    cancel: () => {
      remove(); window.removeEventListener('blur', retire); window.removeEventListener('pointerdown', retireOnNext, true); window.clearTimeout(uncommitted)
      pointer.phase = 'retired'; pointer.onReleased = undefined
    },
  }
  function retire() { pointer.cancel(); abandon() }
  // The original pointerdown already passed window capture before this
  // listener was installed. Any subsequent down is a new interaction,
  // even if the browser later reuses the same pointerId.
  function retireOnNext() { retire() }
  function finish(event: PointerEvent) {
    if (event.pointerId !== pointerId || pointer.phase !== 'waiting') return
    remove(); pointer.phase = 'released'
    if (pointer.onReleased) pointer.onReleased()
    else {
      // An ignored controlled close must not confer focus authority on a
      // later unrelated programmatic close. Allow this gesture's commit only.
      uncommitted = window.setTimeout(() => { if (!pointer.onReleased) retire() }, 0)
    }
  }
  window.addEventListener('pointerup', finish, true)
  window.addEventListener('pointercancel', finish, true)
  window.addEventListener('pointerdown', retireOnNext, true)
  window.addEventListener('blur', retire)
  // An abandoned gesture (lost release, backgrounded window) cannot leave
  // a lasting listener or later steal focus. Expiry never restores focus.
  deadline = window.setTimeout(retire, 15_000)
  return pointer
}
function canReturnFocus(anchor: HTMLButtonElement): boolean {
  if (!anchor.isConnected || anchor.disabled || anchor.matches(':disabled') || anchor.closest('[hidden],[inert],[aria-hidden="true"]')) return false
  for (let element: HTMLElement | null = anchor; element; element = element.parentElement) {
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden') return false
  }
  return true
}
const focusable = 'button:not(:disabled),a[href],input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'
type ModalBranch = { trigger: HTMLElement; panel: HTMLElement }
const modalBranches = new WeakMap<Document, Set<ModalBranch>>()
const modalInerted = new WeakMap<Document, Map<HTMLElement, boolean>>()
const focusScopes = new WeakMap<Document, Set<ModalBranch>>()
const bodyScrollLocks = new WeakMap<HTMLElement, { count: number; overflow: string }>()
function syncModalInert(doc: Document) {
  const branches = modalBranches.get(doc)
  if (!branches?.size) return
  const path = new Set<HTMLElement>()
  const allowedBranches = new Set([...branches, ...(focusScopes.get(doc) ?? [])])
  for (const { trigger, panel } of allowedBranches) {
    for (const start of [trigger, panel]) for (let node: HTMLElement | null = start; node && node !== doc.body; node = node.parentElement) path.add(node)
  }
  const desired = new Set<HTMLElement>()
  for (const ancestor of path) for (const sibling of Array.from(ancestor.parentElement?.children ?? [])) {
    if (sibling instanceof HTMLElement && !path.has(sibling)) desired.add(sibling)
  }
  let current = modalInerted.get(doc)
  if (!current) modalInerted.set(doc, current = new Map())
  for (const [element, wasInert] of current) if (!desired.has(element)) { element.inert = wasInert; current.delete(element) }
  for (const element of desired) if (!current.has(element)) { current.set(element, element.inert); element.inert = true }
}
function registerModalBranch(doc: Document, branch: ModalBranch) {
  let branches = modalBranches.get(doc)
  if (!branches) modalBranches.set(doc, branches = new Set())
  branches.add(branch); syncModalInert(doc)
  return () => {
    branches?.delete(branch)
    if (branches?.size) syncModalInert(doc)
    else { modalBranches.delete(doc); const current = modalInerted.get(doc); if (current) { for (const [element, wasInert] of current) element.inert = wasInert; current.clear() }; modalInerted.delete(doc) }
  }
}
function registerFocusScope(doc:Document,branch:ModalBranch){
  let scopes=focusScopes.get(doc)
  if(!scopes)focusScopes.set(doc,scopes=new Set())
  scopes.add(branch);syncModalInert(doc)
  return()=>{scopes?.delete(branch);if(!scopes?.size)focusScopes.delete(doc);syncModalInert(doc)}
}
function isTopFocusScope(doc:Document,panel:HTMLElement|null){
  const scopes=focusScopes.get(doc)
  return !scopes?.size||[...scopes][scopes.size-1]?.panel===panel
}
function acquireBodyScrollLock(body: HTMLElement) {
  let lock = bodyScrollLocks.get(body)
  if (lock) lock.count++
  else { lock = { count: 1, overflow: body.style.overflow }; bodyScrollLocks.set(body, lock); body.style.overflow = 'hidden' }
  return () => { if (!lock || --lock.count > 0) return; body.style.overflow = lock.overflow; bodyScrollLocks.delete(body) }
}
const visibleViewport = ():Rect => {
  const viewport = window.visualViewport
  return viewport ? {left:viewport.offsetLeft,top:viewport.offsetTop,width:viewport.width,height:viewport.height}
    : {left:0,top:0,width:window.innerWidth,height:window.innerHeight}
}

// Static optics may begin only after the actual expanded panel and its
// content settle, not because an animation event was dispatched.
const finiteRect = (rect:Rect) => [rect.left,rect.top,rect.width,rect.height,rect.left+rect.width,rect.top+rect.height].every(Number.isFinite)&&rect.width>0&&rect.height>0
const near = (a:number,b:number) => Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1
function exactIdentity(transform:string){
  if(transform==='none')return true
  if(!transform||typeof DOMMatrixReadOnly!=='function')return false
  try{return new DOMMatrixReadOnly(transform).isIdentity}catch{return false}
}
function activeAnimations(node:HTMLElement):Animation[]|null{
  if(typeof node.getAnimations!=='function')return null
  try{return node.getAnimations().filter(animation=>animation.playState!=='finished'&&animation.playState!=='idle'||animation.pending)}catch{return null}
}
export function measureSettledPopover(node:HTMLDivElement,inner:HTMLDivElement,placement:Placement,viewport:Rect):Rect|null{
  if(!node.isConnected||!inner.isConnected||inner.parentElement!==node||node.dataset.state!=='open'||
    node.dataset.positioned!=='true'||node.inert||node.getAttribute('aria-hidden')==='true'||node.getAttribute('role')!=='dialog')return null
  if(node.hasAttribute('popover')&&typeof node.showPopover==='function'){
    try{if(!node.matches(':popover-open'))return null}catch{return null}
  }
  for(const element of [node,inner]){
    const style=getComputedStyle(element),animations=activeAnimations(element)
    if(!animations||animations.length||style.visibility!=='visible'||style.display==='none'||Number(style.opacity)!==1||
      !exactIdentity(style.transform)||style.scale&&style.scale!=='none'&&style.scale!=='1'||
      style.rotate&&style.rotate!=='none'&&style.rotate!=='0deg'||style.translate&&style.translate!=='none'&&style.translate!=='0px')return null
  }
  const panelStyle=getComputedStyle(node)
  if(!['none','kp-popover-reference-unfold'].includes(panelStyle.animationName)||
    !['none','kp-popover-reference-content'].includes(getComputedStyle(inner).animationName))return null
  const b=node.getBoundingClientRect(),c=inner.getBoundingClientRect()
  if(!finiteRect(b)||!finiteRect(c)||!finiteRect(viewport)||!near(b.left,placement.left)||!near(b.top,placement.top)||
    !near(b.width,node.offsetWidth)||!near(b.height,node.offsetHeight)||b.width>placement.maxWidth+1||b.height>placement.maxHeight+1||
    b.left<viewport.left-1||b.top<viewport.top-1||b.right>viewport.left+viewport.width+1||b.bottom>viewport.top+viewport.height+1||
    c.left<b.left-1||c.top<b.top-1||c.right>b.right+1||c.bottom>b.bottom+1)return null
  return {left:b.left,top:b.top,width:b.width,height:b.height}
}

/** Relevant geometry records include the exact content owner and its actual
 * subtree, but NOT the sibling canvas insertion/readiness attributes. */
export function popoverGeometryMutationRelevant(records:MutationRecord[],node:HTMLDivElement,inner:HTMLDivElement){
  return records.some(record=>{
    if(record.target===node){
      return record.type==='attributes'||record.type==='childList'&&
        [...Array.from(record.removedNodes),...Array.from(record.addedNodes)].includes(inner)
    }
    return record.target===inner||inner.contains(record.target)
  })
}

/** Bind a settled panel AND inner receipt to its real mutation observer.
 * The owner retires any previous lease before calling this publication.
 * Pending geometry records are drained before the fresh snapshot, and every
 * subsequent permission synchronously consumes its own pending records. */
export function createSettledPopoverGeometryLease(node:HTMLDivElement,inner:HTMLDivElement,placement:Placement,
  viewport:()=>Rect,observer:MutationObserver,controller:AbortController,isOwner:()=>boolean,onInvalidate:()=>void):PopoverGeometryLease|null{
  const read=()=>{
    const panel=measureSettledPopover(node,inner,placement,viewport())
    if(!panel)return null
    const c=inner.getBoundingClientRect()
    return finiteRect(c)?{panel,inner:{left:c.left,top:c.top,width:c.width,height:c.height}}:null
  }
  const same=(a:Rect,b:Rect)=>(['left','top','width','height'] as const).every(key=>a[key]===b[key])
  observer.takeRecords()
  const actual=read()
  if(!actual)return null
  const isCurrent=()=>{
    if(controller.signal.aborted||!isOwner())return false
    if(popoverGeometryMutationRelevant(observer.takeRecords(),node,inner)){
      controller.abort();onInvalidate();return false
    }
    const next=read()
    if(!next||!same(next.panel,actual.panel)||!same(next.inner,actual.inner)){
      controller.abort();onInvalidate();return false
    }
    return true
  }
  return {signal:controller.signal,isCurrent}
}

/** Nonmodal, local-only popover. Native manual top-layer where available; no dependency or global keyboard traps. */
export function PrismPopover({ triggerLabel, triggerIcon, title, description, actions = [], children, over = 'center', side = 'bottom', align = 'center',
  open, defaultOpen = false, onOpenChange, disabled = false, modal = false, showCloseButton = true, comparison }: PrismPopoverProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null)
  const [uncontrolled, setUncontrolled] = useState(defaultOpen)
  const expanded = (open ?? uncontrolled) && !disabled
  const [retained, setRetained] = useState(expanded)
  const mounted = expanded || retained
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [settled, setSettled] = useState<PopoverGeometryLease | null>(null)
  const geometryOwner=useRef<AbortController|null>(null)
  const [geometryEpoch,setGeometryEpoch]=useState(0)
  const retireGeometry=useCallback(()=>{geometryOwner.current?.abort();geometryOwner.current=null;setSettled(null)},[])
  const compact = !!comparison
  // Side-effect actions normally keep a separate Close path. Some stock
  // comparison specimens instead dismiss after every selected action.
  const hasCloseAlternative = !!comparison?.closeActionId &&
    actions.some(action => action.id === comparison.closeActionId && !action.disabled && !action.onSelect)
  const hasEnabledAction = actions.some(action => !action.disabled &&
    (!compact || comparison?.dismissOnAction || !action.onSelect && (!comparison?.closeActionId || action.id === comparison.closeActionId)))
  // A suppressed compact trigger cannot provide the last visible dismissal
  // path. Keep an actual focusable Close control when no enabled row can close.
  const shouldShowCloseButton = showCloseButton || !hasEnabledAction
  const restore = useRef<FocusReturnOwner | null>(null), focused = useRef(false)
  const request = useCallback((next: boolean, returnFocus?: FocusReturnMode, pointerEvent?: PointerEvent) => {
    if (next === expanded || next && disabled) return
    if (next) { retireFocusOwner(restore.current); restore.current = null }
    else if (returnFocus && trigger.current && panel.current) {
      retireFocusOwner(restore.current)
      const owner: FocusReturnOwner = { mode: returnFocus, anchor: trigger.current, panel: panel.current }
      if (returnFocus === 'after-pointer' && pointerEvent) {
        owner.pointer = waitForPointerRelease(pointerEvent.pointerId, () => {
          if (restore.current === owner) restore.current = null
        })
      }
      restore.current = owner
      if (returnFocus === 'immediate') {
        // A controlled parent may ignore Escape/action/toggle. Only a close
        // committed in this action's task may use its focus-return owner.
        owner.expiry = window.setTimeout(() => {
          if (restore.current === owner) { restore.current = null; retireFocusOwner(owner) }
        }, 0)
      }
    } else if (restore.current?.mode === 'immediate') {
      // A later focus-only dismissal cannot adopt an ignored close.
      retireFocusOwner(restore.current); restore.current = null
    }
    // focusin can follow an outside pointer in the same browser interaction.
    // Keep its pending owner; an actual newly focused outside control wins
    // when the deferred return checks document.activeElement after close.
    if (open === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }, [expanded, disabled, open, onOpenChange])

  useLayoutEffect(() => () => { retireFocusOwner(restore.current); restore.current = null }, [])

  // Focus return belongs to the actual open/closed lifetime, not the retained
  // animation shell. Reduced motion can unmount that shell synchronously.
  useLayoutEffect(() => {
    if (expanded) { retireFocusOwner(restore.current); restore.current = null; return }
    focused.current = false
    const owner = restore.current
    restore.current = null
    if (!owner) return
    const returnIfUnclaimed = () => {
      if (trigger.current !== owner.anchor || !canReturnFocus(owner.anchor)) return
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement || owner.panel.contains(active)) {
        owner.anchor.focus({ preventScroll: true })
      }
    }
    if (owner.mode === 'immediate') { retireFocusOwner(owner); returnIfUnclaimed(); return }
    // Wait for this exact pointer's release/cancel, then defer past native
    // pointerup/click default focus. A held or expired touch cannot restore.
    const pointer = owner.pointer
    if (!pointer || pointer.phase === 'retired') return
    let pending = 0
    const schedule = () => {
      if (pointer.phase !== 'released') return
      pending = window.setTimeout(() => {
        if (pointer.phase === 'released') returnIfUnclaimed()
        retireFocusOwner(owner)
      }, 0)
    }
    pointer.onReleased = schedule
    if (pointer.phase === 'released') schedule()
    return () => { window.clearTimeout(pending); retireFocusOwner(owner) }
  }, [expanded])

  // Keep the visual shell for a short close animation, immediately retire all
  // interaction/accessibility during that animation.
  useLayoutEffect(() => {
    if (expanded) { setRetained(true); return }
    if (!retained) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce') { setRetained(false); return }
    const timer = window.setTimeout(() => setRetained(false), 350)
    return () => window.clearTimeout(timer)
  }, [expanded, retained])

  // Top-layer placement is independent of page transforms/scroll clipping. On a
  // browser without this API, the same actual panel remains an anchored fixed div.
  useLayoutEffect(() => {
    if (!mounted || !panel.current || !trigger.current || !content.current) { setPlacement(null); return }
    const node = panel.current, anchor = trigger.current, inner = content.current
    let frame = 0
    try { if (typeof node.showPopover === 'function') node.showPopover() } catch { node.removeAttribute('popover') }
    const update = () => {
      frame = 0
      if (!node.isConnected || !anchor.isConnected) return
      const viewport = visibleViewport()
      // Set width limit before measuring content; inner scrollHeight remains its
      // real un-clipped height even when the panel has a maximum height.
      node.style.maxWidth = `${Math.max(0, viewport.width - 24)}px`
      const border = node.offsetHeight - node.clientHeight
      // scrollHeight rounds to integer pixels. A fitted compact border box
      // retains fractional line-height and is unaffected by the opening scale.
      const fitted = compact && inner.scrollHeight === inner.clientHeight
        ? parseFloat(getComputedStyle(inner).height) : NaN
      const height = Math.abs(fitted - inner.scrollHeight) <= .5 ? fitted : inner.scrollHeight
      const next = placePrismPopover(anchor.getBoundingClientRect(), { width: node.offsetWidth, height: height + border }, viewport, over, side, align, getComputedStyle(anchor).direction === 'rtl', compact)
      setPlacement(previous => previous && Object.keys(next).every(key => previous[key as keyof Placement] === next[key as keyof Placement]) ? previous : next)
    }
    const queue = () => {
      if(compact)retireGeometry()
      if(!frame)frame=requestAnimationFrame(()=>{update();if(compact)setGeometryEpoch(value=>value+1)})
    }
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null
    observer?.observe(anchor); observer?.observe(inner)
    window.addEventListener('resize', queue); document.addEventListener('scroll', queue, true)
    window.visualViewport?.addEventListener('resize', queue); window.visualViewport?.addEventListener('scroll', queue)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect(); window.removeEventListener('resize',queue); document.removeEventListener('scroll',queue,true)
      window.visualViewport?.removeEventListener('resize',queue); window.visualViewport?.removeEventListener('scroll',queue)
      try { if (typeof node.hidePopover === 'function') node.hidePopover() } catch { /* Already closed or unmounted. */ }
    }
  }, [mounted, over, side, align, compact, retireGeometry])

  // The exact expanded geometry lease is invalidated before repositioning;
  // animation events alone never publish an optical face.
  useLayoutEffect(()=>{
    retireGeometry()
    const node=panel.current,inner=content.current
    if(!compact||!expanded||!placement||!node||!inner)return
    let live=true,frame=0,waiting=false
    const schedule=()=>{if(live&&!frame)frame=requestAnimationFrame(verify)}
    const verify=()=>{
      frame=0
      if(!live||panel.current!==node||content.current!==inner)return
      const animations=activeAnimations(node),contentAnimations=activeAnimations(inner)
      if(!animations||!contentAnimations)return
      const running=[...animations,...contentAnimations]
      if(running.length){
        // Only genuine browser-owned running animations may schedule a
        // follow-up. A paused/unknown animation has no settled witness.
        if(waiting||running.some(animation=>animation.playState!=='running'&&!animation.pending))return
        waiting=true
        void Promise.allSettled(running.map(animation=>animation.finished)).then(()=>{waiting=false;schedule()})
        return
      }
      geometryOwner.current?.abort();geometryOwner.current=null
      const controller=new AbortController()
      const lease=createSettledPopoverGeometryLease(node,inner,placement,visibleViewport,observer,controller,
        ()=>live&&geometryOwner.current===controller&&panel.current===node&&content.current===inner,invalidate)
      if(!lease){setSettled(null);return}
      geometryOwner.current=controller
      setSettled(lease)
    }
    const invalidate=()=>{if(!live)return;retireGeometry();schedule()}
    const animationChanged=(event:Event)=>{if(event.target===node||event.target===inner)invalidate()}
    const events=['animationstart','animationcancel','animationend','transitionrun','transitioncancel','transitionend']
    for(const event of events)node.addEventListener(event,animationChanged)
    if(typeof MutationObserver!=='function'){
      for(const event of events)node.removeEventListener(event,animationChanged)
      return
    }
    const observer=new MutationObserver(records=>{
      if(popoverGeometryMutationRelevant(records,node,inner))invalidate()
    })
    const attributeFilter=['style','class','data-state','data-positioned','hidden','inert','aria-hidden','popover','role']
    observer.observe(node,{attributes:true,attributeFilter,childList:true})
    observer.observe(inner,{attributes:true,attributeFilter,childList:true,subtree:true,characterData:true})
    schedule()
    return()=>{
      live=false;if(frame)cancelAnimationFrame(frame);geometryOwner.current?.abort();geometryOwner.current=null
      observer.disconnect();for(const event of events)node.removeEventListener(event,animationChanged)
    }
  },[compact,expanded,placement,geometryEpoch,retireGeometry])

  useLayoutEffect(() => {
    if (!expanded || !placement || focused.current || !panel.current) return
    focused.current = true
    const available = [...panel.current.querySelectorAll<HTMLElement>(focusable)].filter(element => !element.closest('[hidden],[inert],[aria-hidden=true]'))
    const first = available.find(element => !element.classList.contains('kp-popover-close')) ?? available[0] ?? panel.current
    first.focus({preventScroll:true})
  }, [expanded, placement])
  useLayoutEffect(()=>{
    if(!expanded||modal===false||!panel.current||!trigger.current)return
    return registerFocusScope(document,{trigger:trigger.current,panel:panel.current})
  },[expanded,modal])
  useLayoutEffect(() => {
    if (!expanded) return
    const owns = (target: EventTarget | null) => target instanceof Node && (trigger.current?.contains(target) || panel.current?.contains(target))
    const outsidePointer = (event: PointerEvent) => {
      if (modal !== false && !isTopFocusScope(document, panel.current)) return
      if (!event.composedPath().some(owns)) request(false, 'after-pointer', event)
    }
    const outsideFocus = (event: FocusEvent) => {
      if (owns(event.target)) return
      if (modal !== false) {
        if (!isTopFocusScope(document, panel.current)) return
        const available = [...(panel.current?.querySelectorAll<HTMLElement>(focusable) ?? [])].filter(element => !element.closest('[hidden],[inert],[aria-hidden=true]'))
        ;(available[0] ?? panel.current)?.focus({preventScroll:true})
      } else request(false)
    }
    const tab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || modal === false || !owns(event.target)) return
      if (!isTopFocusScope(document, panel.current)) return
      const available = [...(panel.current?.querySelectorAll<HTMLElement>(focusable) ?? [])].filter(element => !element.closest('[hidden],[inert],[aria-hidden=true]'))
      if (!available.length) { event.preventDefault(); panel.current?.focus({preventScroll:true}); return }
      const first = available[0]!, last = available[available.length - 1]!, active = document.activeElement
      if (event.shiftKey && (active === first || !panel.current?.contains(active))) { event.preventDefault(); last.focus({preventScroll:true}) }
      else if (!event.shiftKey && (active === last || !panel.current?.contains(active))) { event.preventDefault(); first.focus({preventScroll:true}) }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !owns(event.target)) return
      event.preventDefault(); event.stopPropagation(); request(false, 'immediate')
    }
    document.addEventListener('pointerdown', outsidePointer, true)
    document.addEventListener('focusin', outsideFocus)
    document.addEventListener('keydown', escape)
    document.addEventListener('keydown', tab, true)
    return () => { document.removeEventListener('pointerdown',outsidePointer,true); document.removeEventListener('focusin',outsideFocus); document.removeEventListener('keydown',escape); document.removeEventListener('keydown',tab,true) }
  }, [expanded, modal, request])

  // Make every branch outside the trigger/panel path inert while modal. The
  // saved values are restored exactly, including pre-existing inert regions.
  useLayoutEffect(() => {
    if (!expanded || modal !== true || !trigger.current) return
    const body = document.body, doc = document
    const releaseScroll = acquireBodyScrollLock(body)
    const sync = () => {
      if (trigger.current && panel.current) syncModalInert(doc)
    }
    const releaseBranch = trigger.current && panel.current ? registerModalBranch(doc, {trigger:trigger.current,panel:panel.current}) : () => {}
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(sync) : null
    observer?.observe(body, {childList:true, subtree:true})
    return () => { observer?.disconnect(); releaseBranch(); releaseScroll() }
  }, [expanded, modal])

  const style = placement ? { left: placement.left, top: placement.top, maxWidth: placement.maxWidth, maxHeight: placement.maxHeight,
    '--kp-popover-shadow-blur-limit': `${placement.shadowBlurLimit}px`, '--kp-popover-shadow-offset-limit': `${placement.shadowOffsetLimit}px`,
    '--kp-popover-origin-x': `${placement.originX}px`, '--kp-popover-origin-y': `${placement.originY}px`,
    '--kp-popover-start-scale-x': placement.startScaleX, '--kp-popover-start-scale-y': placement.startScaleY,
    '--kp-popover-content-limit': `${placement.maxHeight}px` } as CSSProperties : undefined
  return <div className="kp-popover-anchor" data-popover-comparison={compact ? 'compact' : undefined}>
    <PrismButton ref={trigger} icon={triggerIcon} iconSize={compact ? 16 : undefined} className={compact ? "kp-popover-trigger material-surface" : "kp-popover-trigger"} data-material-surface={compact ? "content" : undefined} disabled={disabled}
      decoration={comparison && !expanded && !retained ? <PrismPopoverOptics options={{...comparison,material:'hybrid'}}
        owner={trigger} surface="content" radius={24} className="kp-popover-trigger-optical-face" /> : undefined}
      data-trigger-suppressed={compact && expanded && !!placement || undefined}
      tabIndex={compact && expanded && !!placement ? -1 : undefined} aria-haspopup="dialog" aria-expanded={expanded}
      aria-controls={mounted ? id : undefined} onClick={() => request(!expanded, expanded ? 'immediate' : undefined)}>{triggerLabel}</PrismButton>
    {mounted && <div ref={panel} id={id} role="dialog" aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-description` : undefined}
      tabIndex={-1} popover="manual" aria-modal={modal === true ? true : false} aria-hidden={!expanded || undefined} inert={!expanded || undefined}
      className="kp-popover-panel material-surface" data-material-surface="popover" data-popover-comparison={compact ? 'compact' : undefined} data-state={expanded ? 'open' : 'closing'}
      data-placement={placement?.side} data-positioned={Boolean(placement) || undefined} style={style}
      onAnimationEnd={event => {
        if (event.target !== event.currentTarget) return
        if (!expanded) setRetained(false)
      }}>
      {comparison && expanded && placement && settled && <PrismPopoverOptics options={comparison} owner={panel} surface="popover" geometry={settled} />}
      <div ref={content} className="kp-popover-content">
        <header><h2 id={`${id}-title`}>{title}</h2>{shouldShowCloseButton && !hasCloseAlternative && <button className="kp-popover-close" type="button" aria-label="Close popover" onClick={() => request(false,'immediate')}>Close</button>}</header>
        {description && <p id={`${id}-description`}>{description}</p>}
        {children}
        {actions.length > 0 && <div className="kp-popover-actions">{actions.map(action => {
          const glyph=compact?comparison?.actionGlyphs?.get(action.id):undefined
          return <PrismButton key={action.id}
          decoration={glyph ? <span className="kp-popover-glyph" aria-hidden="true" inert>{glyph}</span> : undefined}
          className="kp-popover-action" icon={glyph?undefined:action.icon} iconSize={compact ? 16 : undefined} variant={action.variant === 'solid' ? 'primary' : 'secondary'} disabled={action.disabled}
          onClick={() => { action.onSelect?.(); request(false,'immediate') }}>{action.label}</PrismButton>})}</div>}
      </div>
    </div>}
  </div>
}
