import { getTopOverlay } from '../../lib/overlayFocus'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '../Icon'
import { createContextMenuTypeahead } from './contextMenuTypeahead'
import './ContextMenu.css'

/** Exact measured anchor/panel positioning for the flat action dropdown.
 * Generic ContextMenu callers retain their original x/y behavior. */
export function placeAnchoredActionMenu(anchor:Pick<DOMRect,'left'|'top'|'width'|'height'>,width:number,height:number,over:'center'|'edge',viewport={left:window.visualViewport?.offsetLeft??0,top:window.visualViewport?.offsetTop??0,width:window.visualViewport?.width??(document.documentElement.clientWidth||window.innerWidth),height:window.visualViewport?.height??window.innerHeight}){
  const inset=8,minX=viewport.left+inset,minY=viewport.top+inset,maxX=viewport.left+viewport.width-inset,maxY=viewport.top+viewport.height-inset
  const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,Math.max(min,max)))
  const centerX=anchor.left+(anchor.width-width)/2
  const below=anchor.top+anchor.height+6,above=anchor.top-height-6
  const y=over==='center'?anchor.top+(anchor.height-height)/2:below+height<=maxY||above<minY?below:above
  return {x:clamp(centerX,minX,maxX-width),y:clamp(y,minY,maxY-height)}
}

type MenuViewport={left:number;top:number;width:number;height:number;layoutWidth:number}
function readSubmenuViewport():MenuViewport{
  if(typeof window==='undefined')return {left:0,top:0,width:0,height:0,layoutWidth:0}
  const viewport=window.visualViewport
  return {left:viewport?.offsetLeft??0,top:viewport?.offsetTop??0,
    width:viewport?.width??(document.documentElement.clientWidth||window.innerWidth),
    height:viewport?.height??window.innerHeight,layoutWidth:window.innerWidth}
}
function submenuLimits(viewport:MenuViewport){
  return {width:Math.max(0,Math.min(292,viewport.width-16)),height:Math.max(0,viewport.height-16)}
}
function placeMeasuredSubmenu(anchor:DOMRect,width:number,height:number,root:{x:number;y:number},compact:boolean,viewport:MenuViewport){
  const minX=viewport.left+8,minY=viewport.top+8,maxX=viewport.left+viewport.width-8,maxY=viewport.top+viewport.height-8
  const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,Math.max(min,max)))
  const fitsRight=anchor.right+4+width<=maxX
  const x=compact?root.x:fitsRight?anchor.right+4:anchor.left-width-4
  return {x:clamp(x,minX,maxX-width),y:clamp(compact?root.y:anchor.top-6,minY,maxY-height)}
}
/** Scroll only the actual owning submenu, never the containing document. */
function revealSubmenuItem(panel:HTMLElement,item:HTMLElement){
  if(!panel.contains(item)||item.closest('[role="menu"]')!==panel)return
  const bounds=panel.getBoundingClientRect(),row=item.getBoundingClientRect()
  const top=bounds.top+panel.clientTop,bottom=top+panel.clientHeight
  if(panel.clientHeight<=0||row.height<=0)return
  if(row.top<top||row.height>panel.clientHeight)panel.scrollTop+=row.top-top
  else if(row.bottom>bottom)panel.scrollTop+=row.bottom-bottom
}
function focusSubmenuItem(panel:HTMLElement,item:HTMLElement|null|undefined){
  if(!item||!panel.contains(item))return
  item.focus({preventScroll:true})
  if(document.activeElement===item)revealSubmenuItem(panel,item)
}

export interface ContextMenuItem {
  id: string
  label: string
  icon?: IconName
  shortcut?: string
  destructive?: boolean
  disabled?: boolean
  /** A selectable checkbox row. Uncontrolled state starts at defaultChecked. */
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  run?: () => void
  /** The action owns a follow-on surface and will close this menu through its state. */
  closeOnSelect?: boolean
  children?: ContextMenuEntry[]
}

export interface ContextMenuRadioOption {
  id: string
  label: string
  value: string
  disabled?: boolean
  /** Radio choices stay open by default, as in the pinned menu contract. */
  closeOnSelect?: boolean
}

export interface ContextMenuRadioGroup {
  type: 'radio-group'
  id: string
  name?: string
  label: string
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string) => void
  items: ContextMenuRadioOption[]
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuRadioGroup | 'separator'

function isRadioGroup(item: ContextMenuEntry): item is ContextMenuRadioGroup {
  return item !== 'separator' && 'type' in item && item.type === 'radio-group'
}

function initialRadioValues(items: ContextMenuEntry[]): Record<string, string | null> {
  const values: Record<string, string | null> = {}
  for (const item of items) {
    if (item === 'separator') continue
    if (isRadioGroup(item)) {
      if (item.value === undefined) values[item.id] = item.defaultValue ?? null
    } else if (item.children) {
      Object.assign(values, initialRadioValues(item.children))
    }
  }
  return values
}

export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose,
  header,
  portalContainer,
  mediaCardLabel,
  inputScope,
  anchorPlacement,
  menuLabel,
  menuId,
  panelClassName='',
  surface='contextMenu',
  panelElementRef,
}: {
  open: boolean
  x: number
  y: number
  items: ContextMenuEntry[]
  onClose: () => void
  header?: ReactNode
  portalContainer?: HTMLElement | null
  mediaCardLabel?: string
  inputScope?: 'live-guide-channel-context'
  anchorPlacement?: { element:HTMLElement; over:'center'|'edge' }
  menuLabel?:string
  menuId?:string
  panelClassName?:string
  surface?:'contextMenu'|'menu'
  panelElementRef?:(node:HTMLDivElement|null)=>void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [rootPanel,setRootPanel]=useState<HTMLDivElement|null>(null)
  const [uncontrolledChecks, setUncontrolledChecks] = useState<Record<string, boolean>>({})
  const [uncontrolledRadioValues, setUncontrolledRadioValues] = useState<Record<string, string | null>>(() => initialRadioValues(items))
  const renderRadioGroup = (item: ContextMenuRadioGroup) => {
    const hasLocalValue = Object.prototype.hasOwnProperty.call(uncontrolledRadioValues, item.id)
    const selectedValue = item.value !== undefined ? item.value
      : hasLocalValue ? uncontrolledRadioValues[item.id] ?? null : item.defaultValue ?? null
    return (
      <div className="ds-context-radio-group" role="group" aria-label={item.label}
        data-radio-group-id={item.id} data-radio-group-name={item.name ?? item.id}>
        {item.items.map(option => {
          const checked = selectedValue === option.value
          return (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              aria-disabled={option.disabled || undefined}
              data-radio-item-id={option.id}
              data-radio-group-id={item.id}
              className="ds-context-item ds-context-radio-item"
              onClick={() => {
                if (option.disabled || selectedValue === option.value) return
                if (item.value === undefined) setUncontrolledRadioValues(previous => ({ ...previous, [item.id]: option.value }))
                item.onValueChange?.(option.value)
                if (option.closeOnSelect === true) onClose()
              }}
            >
              <span className={`ds-context-radio-dot${checked ? ' is-checked' : ''}`} aria-hidden="true" />
              <span className="ds-context-label">{option.label}</span>
            </button>
          )
        })}
      </div>
    )
  }
  const assignRootPanel=useCallback((node:HTMLDivElement|null)=>{menuRef.current=node;setRootPanel(node);panelElementRef?.(node)},[panelElementRef])
  const submenuRef = useRef<HTMLDivElement>(null)
  const [submenuPanel,setSubmenuPanel]=useState<HTMLDivElement|null>(null)
  const assignSubmenuPanel=useCallback((node:HTMLDivElement|null)=>{submenuRef.current=node;setSubmenuPanel(node)},[])
  const lastMenuFocus=useRef<{scope:'root'|'submenu';node:HTMLElement;panel:HTMLDivElement;parentId:string|null}|null>(null)
  const itemsRef = useRef(items)
  const onCloseRef = useRef(onClose)
  const anchorPlacementRef=useRef(anchorPlacement)
  useLayoutEffect(()=>{anchorPlacementRef.current=anchorPlacement},[anchorPlacement])
  const openSubmenuIdRef = useRef<string | null>(null)
  const typeaheadRef = useRef<ReturnType<typeof createContextMenuTypeahead> | null>(null)
  if (!typeaheadRef.current) typeaheadRef.current = createContextMenuTypeahead()
  const focusSubmenuOnOpenRef = useRef(false)
  const pendingParentFocusRef = useRef<string | null>(null)
  const mediaCard = Boolean(mediaCardLabel)
  const compactMedia = mediaCard && typeof window !== 'undefined' && window.innerWidth < 600
  const closeSubmenu = (id: string) => {
    if (mediaCard) pendingParentFocusRef.current = id
    setOpenSubmenuId(null)
    if (!mediaCard) menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }
  const [position, setPosition] = useState({ x, y })
  const [anchorViewport,setAnchorViewport]=useState<{width:number;height:number}|null>(null)
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null)
  const activeSubmenuItem=openSubmenuId?items.find((item):item is ContextMenuItem=>item!=='separator'&&!isRadioGroup(item)&&item.id===openSubmenuId&&!item.disabled&&Boolean(item.children?.length)):undefined
  const activeSubmenuId=activeSubmenuItem?.id??null
  const previousCompact=useRef(compactMedia)
  const [submenuPos, setSubmenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [submenuViewport,setSubmenuViewport]=useState(readSubmenuViewport)
  // Re-read the actual visual viewport on each open and follow both zoom/
  // keyboard resize and pan offsets. Root anchored behavior remains separate.
  useLayoutEffect(()=>{
    if(!open)return
    const update=()=>{
      const next=readSubmenuViewport()
      setSubmenuViewport(old=>old.left===next.left&&old.top===next.top&&old.width===next.width&&old.height===next.height&&old.layoutWidth===next.layoutWidth?old:next)
    }
    update()
    const viewport=window.visualViewport
    window.addEventListener('resize',update)
    viewport?.addEventListener('resize',update)
    viewport?.addEventListener('scroll',update)
    return ()=>{window.removeEventListener('resize',update);viewport?.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update)}
  },[open])
  itemsRef.current = items
  onCloseRef.current = onClose
  // Hover can change the submenu while the root retains the exact focused
  // element. Retire the query at the committed transition, not by restarting
  // the open-menu listener or moving focus.
  useLayoutEffect(() => {
    if (openSubmenuIdRef.current !== activeSubmenuId) {
      openSubmenuIdRef.current = activeSubmenuId
      typeaheadRef.current?.reset()
    }
    if(open&&openSubmenuId&&!activeSubmenuId){
      focusSubmenuOnOpenRef.current=false
      pendingParentFocusRef.current=null
      setOpenSubmenuId(null)
      const previous=lastMenuFocus.current,current=document.activeElement,menu=menuRef.current
      // The exact child occurrence was removed or its parent disabled.
      // Do not pull a newly focused exterior control into the root.
      if(previous?.scope==='submenu'&&previous.parentId===openSubmenuId&&menu&&
        (current===document.body||current===null||!current.isConnected||previous.panel.contains(current))){
        const fallback=menu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])')
        fallback?.focus({preventScroll:true})
      }
    }
  }, [open,openSubmenuId,activeSubmenuId])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!open || !menu) return
    const positionMenu = () => {
      const { width, height } = menu.getBoundingClientRect()
      if(anchorPlacement){const viewport={width:window.visualViewport?.width??(document.documentElement.clientWidth||window.innerWidth),height:window.visualViewport?.height??window.innerHeight};setAnchorViewport(old=>old?.width===viewport.width&&old.height===viewport.height?old:viewport)}
      const next=anchorPlacement?placeAnchoredActionMenu(anchorPlacement.element.getBoundingClientRect(),width,height,anchorPlacement.over):{
        x: Math.min(Math.max(8, x), Math.max(8, (document.documentElement.clientWidth || window.innerWidth) - width - 8)),
        y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - height - 8)),
      }
      setPosition(old=>old.x===next.x&&old.y===next.y?old:next)
    }
    positionMenu()
    window.addEventListener('resize', positionMenu)
    if(anchorPlacement)window.addEventListener('scroll',positionMenu,true)
    const viewport=anchorPlacement?window.visualViewport:null
    viewport?.addEventListener('resize',positionMenu)
    viewport?.addEventListener('scroll',positionMenu)
    const observer=anchorPlacement&&typeof ResizeObserver!=='undefined'?new ResizeObserver(positionMenu):null
    observer?.observe(menu)
    if(anchorPlacement)observer?.observe(anchorPlacement.element)
    return () => {window.removeEventListener('resize', positionMenu);if(anchorPlacement)window.removeEventListener('scroll',positionMenu,true);viewport?.removeEventListener('resize',positionMenu);viewport?.removeEventListener('scroll',positionMenu);observer?.disconnect()}
  }, [open, x, y, anchorPlacement,rootPanel])

  useLayoutEffect(() => {
    if (openSubmenuId || !pendingParentFocusRef.current) return
    const id = pendingParentFocusRef.current
    pendingParentFocusRef.current = null
    menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }, [openSubmenuId])

  useLayoutEffect(() => {
    if (!open || !activeSubmenuId || !rootPanel || !submenuPanel || rootPanel!==menuRef.current || submenuPanel!==submenuRef.current) return
    const menu = rootPanel
    const submenu = submenuPanel
    const parentBtn=menu.querySelector<HTMLButtonElement>(`[data-menu-item-id="${CSS.escape(activeSubmenuId)}"]`)
    if(!parentBtn||parentBtn.disabled)return
    let observing=true
    const current=()=>observing&&openSubmenuIdRef.current===activeSubmenuId&&menuRef.current===menu&&submenuRef.current===submenu&&
      menu.isConnected&&submenu.isConnected&&parentBtn.isConnected&&!parentBtn.disabled&&menu.querySelector(`[data-menu-item-id="${CSS.escape(activeSubmenuId)}"]`)===parentBtn
    const positionSubmenu = () => {
      if(!current())return
      // Inline border-box limits are already committed before this effect.
      const anchor = parentBtn.getBoundingClientRect()
      const subRect = submenu.getBoundingClientRect()
      const limits=submenuLimits(submenuViewport)
      const next=placeMeasuredSubmenu(anchor,Math.min(subRect.width,limits.width),Math.min(subRect.height,limits.height),position,compactMedia,submenuViewport)
      // Native layout reads and queued React updater execution are separate
      // boundaries. A retired callback must not publish into a newer same-ID pane.
      if(!current())return
      setSubmenuPos(prev => !current()||(prev.x===next.x&&prev.y===next.y)?prev:next)
      const focused=document.activeElement
      if(current()&&focused instanceof HTMLElement&&submenu.contains(focused))revealSubmenuItem(submenu,focused)
    }
    positionSubmenu()
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(positionSubmenu):null
    observer?.observe(submenu)
    observer?.observe(parentBtn)
    menu.addEventListener('scroll',positionSubmenu)
    if (focusSubmenuOnOpenRef.current) {
      focusSubmenuOnOpenRef.current = false
      focusSubmenuItem(submenu,submenu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])'))
    }
    return ()=>{observing=false;observer?.disconnect();menu.removeEventListener('scroll',positionSubmenu)}
  }, [open,activeSubmenuId,activeSubmenuItem,rootPanel,submenuPanel,position.x,position.y,compactMedia,submenuViewport])
  useLayoutEffect(()=>{
    if(!open||!activeSubmenuId){previousCompact.current=compactMedia;return}
    if(!rootPanel||!submenuPanel||rootPanel!==menuRef.current||submenuPanel!==submenuRef.current)return
    const crossed=compactMedia&&!previousCompact.current
    previousCompact.current=compactMedia
    const current=document.activeElement,previous=lastMenuFocus.current
    const focusVacant=current===document.body||current===null||!current.isConnected
    const crossingOwner=crossed&&previous?.scope==='root'&&previous.panel===rootPanel&&
      rootPanel.contains(previous.node)&&(rootPanel.contains(current)||focusVacant)
    const retiredChild=previous?.scope==='submenu'&&previous.parentId===activeSubmenuId&&
      (!previous.node.isConnected||!submenuPanel.contains(previous.node)||previous.node.matches(':disabled'))&&
      (focusVacant||current===previous.node)
    if(!crossingOwner&&!retiredChild)return
    // A new panel/child occurrence may replace a focused element. Resolve
    // from its actual current native children, never use the retired node.
    const priorId=retiredChild?previous.node.getAttribute('data-submenu-item-id'):null
    const replacement=priorId?submenuPanel.querySelector<HTMLElement>(`[data-submenu-item-id="${CSS.escape(priorId)}"]:not([disabled])`):null
    focusSubmenuItem(submenuPanel,replacement??submenuPanel.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])'))
  },[open,activeSubmenuId,activeSubmenuItem,rootPanel,submenuPanel,compactMedia])
  // Geometry can move after measurement. Preserve exact focused child (if
  // still in this submenu) and reveal it in the new scrollable bounds.
  useLayoutEffect(()=>{
    const panel=submenuRef.current,item=document.activeElement
    if(open&&openSubmenuId&&panel&&item instanceof HTMLElement)revealSubmenuItem(panel,item)
  },[open,openSubmenuId,submenuPos,submenuViewport])

  useEffect(() => {
    if (!open) {
      setOpenSubmenuId(null)
      return
    }
    const trigger = anchorPlacementRef.current?.element ?? document.activeElement as HTMLElement | null
    const menu = menuRef.current
    const typeahead = typeaheadRef.current!
    const noteFocus=(target:EventTarget|null)=>{
      const root=menuRef.current,child=submenuRef.current
      if(target instanceof HTMLElement&&child?.contains(target))lastMenuFocus.current={scope:'submenu',node:target,panel:child,parentId:openSubmenuIdRef.current}
      else if(target instanceof HTMLElement&&root?.contains(target))lastMenuFocus.current={scope:'root',node:target,panel:root,parentId:null}
      else lastMenuFocus.current=null
    }
    const focusIn=(event:FocusEvent)=>{noteFocus(event.target);typeahead.focusChanged(event)}
    const focusOut=(event:FocusEvent)=>{
      const previous=lastMenuFocus.current
      if(event.relatedTarget!==null&&event.relatedTarget!==document.body){noteFocus(event.relatedTarget);return}
      // Native inert/removal can blur before the next layout effect. A plain
      // blur to body must not retain authority for a later unrelated resize.
      queueMicrotask(()=>{if(lastMenuFocus.current===previous)noteFocus(document.activeElement)})
    }
    document.addEventListener('focusin',focusIn)
    document.addEventListener('focusout',focusOut)
    menu?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])')?.focus({ preventScroll: true })
    noteFocus(document.activeElement)
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!menuRef.current?.contains(target) && !submenuRef.current?.contains(target) && !anchorPlacementRef.current?.element.contains(target)) onCloseRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      const top = getTopOverlay()
      const activeSubmenu = submenuRef.current
      const activeRoot = menuRef.current
      if (!activeRoot || (top !== activeRoot && top !== activeSubmenu)) { typeahead.reset(); return }
      if (['Escape', 'Tab', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ', 'Enter'].includes(e.key)) typeahead.reset()

      const inSubmenu = Boolean(activeSubmenu && document.activeElement && activeSubmenu.contains(document.activeElement))
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        // A pointer-opened child can be topmost without owning keyboard focus.
        if (activeSubmenu && openSubmenuIdRef.current) {
          closeSubmenu(openSubmenuIdRef.current)
          return
        }
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'ArrowRight' && !inSubmenu) {
        const currentEl = document.activeElement as HTMLElement | null
        const id = currentEl?.getAttribute('data-menu-item-id')
        const entry = itemsRef.current.find((it): it is ContextMenuItem => it !== 'separator' && !isRadioGroup(it) && it.id === id)
        if (entry?.children?.length) {
          e.preventDefault()
          e.stopPropagation()
          if (openSubmenuIdRef.current === entry.id && activeSubmenu) {
            focusSubmenuItem(activeSubmenu,activeSubmenu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])'))
            return
          }
          focusSubmenuOnOpenRef.current = true
          setOpenSubmenuId(entry.id)
          return
        }
      }
      if (e.key === 'ArrowLeft' && inSubmenu && openSubmenuIdRef.current) {
        e.preventDefault()
        e.stopPropagation()
        closeSubmenu(openSubmenuIdRef.current)
        return
      }

      const scope = inSubmenu && activeSubmenu ? activeSubmenu : activeRoot
      if (typeahead.handle(e, scope, inSubmenu ? openSubmenuIdRef.current : null, inSubmenu ? item=>focusSubmenuItem(scope,item) : undefined)) return
      const menuItems = [...scope.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])')]
      if (menuItems.length === 0) return
      const current = menuItems.indexOf(document.activeElement as HTMLElement)
      let next: number
      switch (e.key) {
        case 'ArrowDown': next = (current + 1) % menuItems.length; break
        case 'ArrowUp': next = (current <= 0 ? menuItems.length : current) - 1; break
        case 'Home': next = 0; break
        case 'End': next = menuItems.length - 1; break
        default: return
      }
      e.preventDefault()
      e.stopPropagation()
      if(inSubmenu)focusSubmenuItem(scope,menuItems[next])
      else menuItems[next]?.focus()
    }
    const onScroll = (e: Event) => {
      const target=e.target,root=menuRef.current,child=submenuRef.current
      if(target instanceof Node&&((root?.isConnected&&root.contains(target))||(child?.isConnected&&child.contains(target))))return
      const anchor=anchorPlacementRef.current?.element
      if(anchor?.isConnected){
        const rect=anchor.getBoundingClientRect(),vp=window.visualViewport
        const left=vp?.offsetLeft??0,top=vp?.offsetTop??0,right=left+(vp?.width??window.innerWidth),bottom=top+(vp?.height??window.innerHeight)
        // A genuine keyboard focus scroll can arrive after opening. Anchored
        // menus update to the real anchor on scroll; only retire offscreen.
        if(rect.right>left&&rect.left<right&&rect.bottom>top&&rect.top<bottom)return
      }
      onCloseRef.current()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin',focusIn)
      document.removeEventListener('focusout',focusOut)
      const active=document.activeElement,previous=lastMenuFocus.current
      const ownedFocus=menuRef.current?.contains(active)||submenuRef.current?.contains(active)||previous?.panel.contains(active)
      lastMenuFocus.current=null
      typeahead.reset()
      window.removeEventListener('scroll', onScroll, true)
      if (ownedFocus || active === document.body) {
        trigger?.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null
  const portalTarget = portalContainer?.isConnected ? portalContainer : document.body

  return createPortal((
    <>
      <div
        ref={assignRootPanel}
        id={menuId}
        className={`ds-context-menu material-surface${mediaCard ? ' is-media-card-menu' : ''} ${panelClassName}`.trim()}
        data-material-surface={surface}
        data-input-scope={inputScope}
        style={{ left: `${position.x}px`, top: `${position.y}px`, ...(anchorPlacement&&anchorViewport?{maxWidth:Math.max(0,anchorViewport.width-16),maxHeight:Math.max(0,anchorViewport.height-16)}:{}) }}
        role="menu"
        aria-label={mediaCardLabel ?? menuLabel ?? 'Context Menu'}
        aria-hidden={compactMedia && activeSubmenuItem ? true : undefined}
        inert={compactMedia && Boolean(activeSubmenuItem)}
      >
        {header && <div className="ds-context-header">{header}</div>}
        <div className="ds-context-list">
          {items.map((item, idx) => {
            if (item === 'separator') {
              return <div key={`sep-${idx}`} className="ds-context-sep" role="separator" />
            }
            if (isRadioGroup(item)) {
              return <div key={item.id}>{renderRadioGroup(item)}</div>
            }
            const hasChildren = Boolean(item.children && item.children.length > 0)
            const isCheckbox = item.checked !== undefined || item.defaultChecked !== undefined || item.onCheckedChange !== undefined
            const checked = item.checked ?? uncontrolledChecks[item.id] ?? item.defaultChecked ?? false
            const isSubOpen = hasChildren && activeSubmenuId === item.id
            return (
              <button
                key={item.id}
                type="button"
                role={isCheckbox ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={isCheckbox ? checked : undefined}
                data-menu-item-id={item.id}
                aria-haspopup={hasChildren ? 'menu' : undefined}
                aria-expanded={hasChildren ? isSubOpen : undefined}
                disabled={item.disabled}
                className={`ds-context-item ${item.destructive ? 'is-destructive' : ''} ${isSubOpen ? 'is-submenu-open' : ''}`}
                onMouseEnter={() => {
                  if (compactMedia) return
                  if (hasChildren && !item.disabled) setOpenSubmenuId(item.id)
                  else if (openSubmenuId) setOpenSubmenuId(null)
                }}
                onClick={() => {
                  if (isCheckbox) {
                    const next = !checked
                    if (item.checked === undefined) setUncontrolledChecks(previous => ({ ...previous, [item.id]: next }))
                    item.onCheckedChange?.(next)
                    item.run?.()
                    if (item.closeOnSelect === true) onClose()
                    return
                  }
                  if (hasChildren) {
                    if (mediaCard && openSubmenuIdRef.current === item.id) {
                      const panel=submenuRef.current
                      if(panel)focusSubmenuItem(panel,panel.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back), [role="menuitemcheckbox"]:not([disabled]), [role="menuitemradio"]:not([disabled])'))
                    } else if (mediaCard) focusSubmenuOnOpenRef.current = true
                    setOpenSubmenuId(item.id)
                    return
                  }
                  item.run?.()
                  if (item.closeOnSelect !== false) onClose()
                }}
              >
                {item.icon && <Icon name={item.icon} size={16} className="ds-context-icon" />}
                <span className="ds-context-label">{item.label}</span>
                {item.shortcut && <span className="ds-context-shortcut">{item.shortcut}</span>}
                {isCheckbox && <span className="ds-context-check" aria-hidden="true">{checked ? '✓' : ''}</span>}
                {hasChildren && <Icon name="chevronRight" size={14} className="ds-context-chevron" />}
              </button>
            )
          })}
        </div>
      </div>

      {activeSubmenuItem?.children && (
        <div
          ref={assignSubmenuPanel}
          className={`ds-context-menu ds-context-submenu material-surface${mediaCard ? ' is-media-card-menu' : ''}`}
          data-material-surface="submenu"
          data-input-scope={inputScope}
          style={{ left: `${submenuPos.x}px`, top: `${submenuPos.y}px`,
            minWidth:Math.min(192,submenuLimits(submenuViewport).width),maxWidth:submenuLimits(submenuViewport).width,maxHeight:submenuLimits(submenuViewport).height }}
          onFocusCapture={event=>{if(event.target instanceof HTMLElement)revealSubmenuItem(event.currentTarget,event.target)}}
          role="menu"
          aria-label={`${activeSubmenuItem.label} submenu`}
        >
          <div className="ds-context-list">
            {compactMedia && (
              <button type="button" role="menuitem" className="ds-context-item ds-context-back" onClick={() => closeSubmenu(activeSubmenuItem.id)}>
                <Icon name="chevronLeft" size={14} className="ds-context-icon" />
                <span className="ds-context-label">Back to card options</span>
              </button>
            )}
            {activeSubmenuItem.children.map((sub, idx) => {
              if (sub === 'separator') {
                return <div key={`sub-sep-${idx}`} className="ds-context-sep" role="separator" />
              }
              if (isRadioGroup(sub)) return <div key={sub.id}>{renderRadioGroup(sub)}</div>
              return (
                <button
                  key={sub.id}
                  type="button"
                  role={sub.checked !== undefined || sub.defaultChecked !== undefined || sub.onCheckedChange !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                  aria-checked={sub.checked !== undefined || sub.defaultChecked !== undefined || sub.onCheckedChange !== undefined
                    ? sub.checked ?? uncontrolledChecks[sub.id] ?? sub.defaultChecked ?? false : undefined}
                  data-submenu-item-id={sub.id}
                  disabled={sub.disabled}
                  className={`ds-context-item ${sub.destructive ? 'is-destructive' : ''}`}
                  onClick={() => {
                    if (sub.checked !== undefined || sub.defaultChecked !== undefined || sub.onCheckedChange !== undefined) {
                      const current = sub.checked ?? uncontrolledChecks[sub.id] ?? sub.defaultChecked ?? false
                      const next = !current
                      if (sub.checked === undefined) setUncontrolledChecks(previous => ({ ...previous, [sub.id]: next }))
                      sub.onCheckedChange?.(next)
                      sub.run?.()
                      if (sub.closeOnSelect === true) onClose()
                      return
                    }
                    sub.run?.()
                    if (sub.closeOnSelect !== false) onClose()
                  }}
                >
                  {sub.icon && <Icon name={sub.icon} size={15} className="ds-context-icon" />}
                  <span className="ds-context-label">{sub.label}</span>
                  {sub.shortcut && <span className="ds-context-shortcut">{sub.shortcut}</span>}
                  {(sub.checked !== undefined || sub.defaultChecked !== undefined || sub.onCheckedChange !== undefined) &&
                    <span className="ds-context-check" aria-hidden="true">{(sub.checked ?? uncontrolledChecks[sub.id] ?? sub.defaultChecked ?? false) ? '✓' : ''}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  ), portalTarget)
}
