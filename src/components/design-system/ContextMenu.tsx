import { getTopOverlay } from '../../lib/overlayFocus'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '../Icon'
import './ContextMenu.css'

type MenuViewport={left:number;top:number;width:number;height:number;layoutWidth:number}
function readSubmenuViewport():MenuViewport{
  if(typeof window==='undefined')return {left:0,top:0,width:0,height:0,layoutWidth:0}
  const viewport=window.visualViewport
  const measured=viewport?{left:viewport.offsetLeft,top:viewport.offsetTop,width:viewport.width,height:viewport.height,layoutWidth:window.innerWidth}:
    {left:0,top:0,width:document.documentElement.clientWidth||window.innerWidth,height:window.innerHeight,layoutWidth:window.innerWidth}
  // A present but invalid visual viewport is not authority to use the
  // larger layout viewport. Refuse until an actual valid surface is opened.
  if(![measured.left,measured.top,measured.width,measured.height,measured.left+measured.width,measured.top+measured.height].every(Number.isFinite)||
    measured.left<0||measured.top<0||measured.width<=0||measured.height<=0)return {left:0,top:0,width:0,height:0,layoutWidth:0}
  return measured
}
function submenuLimits(viewport:MenuViewport){
  return {width:Math.max(0,Math.min(292,viewport.width-16)),height:Math.max(0,viewport.height-16)}
}
function usableMenuViewport(viewport:MenuViewport){
  const limits=submenuLimits(viewport)
  // 44px native coarse target plus actual 6px panel padding and 1px
  // border on both sides. A smaller viewport has no usable menu surface.
  return limits.width>=58&&limits.height>=58
}
function measuredPanelFits(rect:DOMRect,viewport:MenuViewport){
  const limits=submenuLimits(viewport)
  return usableMenuViewport(viewport)&&Number.isFinite(rect.width)&&Number.isFinite(rect.height)&&
    rect.width>0&&rect.height>0&&rect.width<=limits.width&&rect.height<=limits.height
}
function measuredRect(rect:DOMRect){
  return [rect.left,rect.top,rect.right,rect.bottom,rect.width,rect.height].every(Number.isFinite)&&
    rect.width>0&&rect.height>0&&Math.abs(rect.right-rect.left-rect.width)<=.01&&
    Math.abs(rect.bottom-rect.top-rect.height)<=.01
}
function containedPanel(rect:DOMRect,viewport:MenuViewport){
  return measuredRect(rect)&&rect.left>=viewport.left+8-.01&&rect.top>=viewport.top+8-.01&&
    rect.right<=viewport.left+viewport.width-8+.01&&rect.bottom<=viewport.top+viewport.height-8+.01
}
function placeMeasuredSubmenu(anchor:DOMRect,root:DOMRect,child:DOMRect,compactViewport:boolean,viewport:MenuViewport){
  const minX=viewport.left+8,minY=viewport.top+8,maxX=viewport.left+viewport.width-8,maxY=viewport.top+viewport.height-8
  const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max))
  // Use the entire current root's border box, not just the anchor's inner
  // edge: a side pane must leave the root reachable, including its frame.
  const right=root.right+4,left=root.left-child.width-4
  const side=right+child.width<=maxX?'right':left>=minX?'left':null
  const compact=compactViewport||side===null
  return {compact,x:compact?clamp(root.left,minX,maxX-child.width):side==='right'?right:left,
    y:clamp(compact?root.top:anchor.top-6,minY,maxY-child.height)}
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

/** Keep keyboard focus on an actual usable row of this exact menu tree. */
function focusCurrentSubmenuTarget(root:HTMLDivElement,panel:HTMLDivElement,parentId:string,replacement?:HTMLElement|null){
  if(!root.isConnected||!panel.isConnected)return
  const first=panel.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back)')
  const back=panel.querySelector<HTMLElement>('.ds-context-back[role="menuitem"]:not([disabled])')
  const target=replacement??first??back
  if(target){focusSubmenuItem(panel,target);return}
  // A widened pane has no compact Back row. With no enabled child, restore
  // the exact still-enabled owning parent, never a disabled row or body.
  if(root.inert)return
  const parent=root.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(parentId)}"]:not([disabled])`)
  if(parent)focusSubmenuItem(root,parent)
}

export interface ContextMenuItem {
  id: string
  label: string
  icon?: IconName
  shortcut?: string
  destructive?: boolean
  disabled?: boolean
  run?: () => void
  /** The action owns a follow-on surface and will close this menu through its state. */
  closeOnSelect?: boolean
  children?: (ContextMenuItem | 'separator')[]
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
}: {
  open: boolean
  x: number
  y: number
  items: (ContextMenuItem | 'separator')[]
  onClose: () => void
  header?: ReactNode
  portalContainer?: HTMLElement | null
  mediaCardLabel?: string
  inputScope?: 'live-guide-channel-context'
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [rootPanel,setRootPanel]=useState<HTMLDivElement|null>(null)
  const assignRootPanel=useCallback((node:HTMLDivElement|null)=>{menuRef.current=node;setRootPanel(node)},[])
  const submenuRef = useRef<HTMLDivElement>(null)
  const [submenuPanel,setSubmenuPanel]=useState<HTMLDivElement|null>(null)
  const assignSubmenuPanel=useCallback((node:HTMLDivElement|null)=>{submenuRef.current=node;setSubmenuPanel(node)},[])
  const lastMenuFocus=useRef<{scope:'root'|'submenu';node:HTMLElement;panel:HTMLDivElement;parentId:string|null}|null>(null)
  const itemsRef = useRef(items)
  const onCloseRef = useRef(onClose)
  const openSubmenuIdRef = useRef<string | null>(null)
  const focusSubmenuOnOpenRef = useRef(false)
  const pendingParentFocusRef = useRef<string | null>(null)
  const mediaCard = Boolean(mediaCardLabel)
  const [submenuViewport,setSubmenuViewport]=useState(readSubmenuViewport)
  // Both ordinary and media-card menu trees need a single active pane
  // when the *visible* viewport cannot fit the side-by-side arrangement.
  const compactViewport = submenuViewport.width<600
  const closeSubmenu = (id: string) => {
    if (mediaCard || menuRef.current?.inert) pendingParentFocusRef.current = id
    setOpenSubmenuId(null)
    if (!mediaCard && !menuRef.current?.inert) menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }
  const [position, setPosition] = useState({ x, y })
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null)
  const activeSubmenuItem=openSubmenuId?items.find((item):item is ContextMenuItem=>item!=='separator'&&item.id===openSubmenuId&&!item.disabled&&Boolean(item.children?.length)):undefined
  const activeSubmenuId=activeSubmenuItem?.id??null
  // The measured no-side-fit state belongs to the exact current pane (not
  // the same ID reopened later). Width alone cannot prove two panes fit.
  const [noSideFit,setNoSideFit]=useState<{id:string;root:HTMLDivElement;child:HTMLDivElement}|null>(null)
  const compactMedia=compactViewport||Boolean(activeSubmenuId&&noSideFit?.id===activeSubmenuId&&
    noSideFit.root===rootPanel&&noSideFit.child===submenuPanel)
  const previousCompact=useRef(compactMedia)
  const [submenuPos, setSubmenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })

  const [geometryBlocked,setGeometryBlocked]=useState(false)
  const geometryBlockedRef=useRef(false)
  const refuseGeometry=useCallback(()=>{
    if(geometryBlockedRef.current)return
    geometryBlockedRef.current=true
    setGeometryBlocked(true)
    onCloseRef.current()
  },[])
  useLayoutEffect(()=>{
    if(!open){geometryBlockedRef.current=false;setGeometryBlocked(false);return}
    if(!usableMenuViewport(readSubmenuViewport()))refuseGeometry()
  },[open,submenuViewport,refuseGeometry])
  useLayoutEffect(()=>{
    if(!open)return
    let observing=true
    const update=()=>{
      if(!observing)return
      const next=readSubmenuViewport()
      setSubmenuViewport(old=>!observing||(old.left===next.left&&old.top===next.top&&old.width===next.width&&old.height===next.height&&old.layoutWidth===next.layoutWidth)?old:next)
    }
    update()
    const viewport=window.visualViewport
    window.addEventListener('resize',update)
    viewport?.addEventListener('resize',update)
    viewport?.addEventListener('scroll',update)
    return ()=>{observing=false;window.removeEventListener('resize',update);viewport?.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update)}
  },[open])
  itemsRef.current = items
  onCloseRef.current = onClose
  useLayoutEffect(()=>{
    openSubmenuIdRef.current=activeSubmenuId
    if(!open||!activeSubmenuId)setNoSideFit(null)
    if(open&&openSubmenuId&&!activeSubmenuId){
      focusSubmenuOnOpenRef.current=false
      pendingParentFocusRef.current=null
      setOpenSubmenuId(null)
      const previous=lastMenuFocus.current,current=document.activeElement,menu=menuRef.current
      if(previous?.scope==='submenu'&&previous.parentId===openSubmenuId&&menu&&
        (current===document.body||current===null||!current.isConnected||previous.panel.contains(current))){
        menu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({preventScroll:true})
      }
    }
  },[open,openSubmenuId,activeSubmenuId])

  useLayoutEffect(() => {
    const menu = rootPanel
    if (!open || geometryBlocked || !menu || menuRef.current!==menu) return
    let observing=true
    const current=()=>observing&&!geometryBlockedRef.current&&menuRef.current===menu&&menu.isConnected
    const positionMenu = () => {
      if(!current())return
      const rect=menu.getBoundingClientRect()
      if(!current())return
      if(!Number.isFinite(x)||!Number.isFinite(y)||!measuredPanelFits(rect,submenuViewport)||!measuredRect(rect)){refuseGeometry();return}
      const minX=submenuViewport.left+8,minY=submenuViewport.top+8
      const maxX=submenuViewport.left+submenuViewport.width-8-rect.width
      const maxY=submenuViewport.top+submenuViewport.height-8-rect.height
      const next={x:Math.max(minX,Math.min(x,Math.max(minX,maxX))),y:Math.max(minY,Math.min(y,Math.max(minY,maxY)))}
      if(position.x===next.x&&position.y===next.y&&!containedPanel(rect,submenuViewport)){refuseGeometry();return}
      if(current())setPosition(old=>!current()||(old.x===next.x&&old.y===next.y)?old:next)
      const focused=document.activeElement
      if(current()&&focused instanceof HTMLElement&&menu.contains(focused))revealSubmenuItem(menu,focused)
    }
    positionMenu()
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(positionMenu):null
    observer?.observe(menu)
    return ()=>{observing=false;observer?.disconnect()}
  }, [open, x, y, position.x,position.y,rootPanel, submenuViewport,geometryBlocked,refuseGeometry])

  useLayoutEffect(() => {
    if (openSubmenuId || !pendingParentFocusRef.current) return
    const id = pendingParentFocusRef.current
    pendingParentFocusRef.current = null
    menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }, [openSubmenuId])

  useLayoutEffect(() => {
    if (!open || geometryBlocked || !activeSubmenuId || !rootPanel || !submenuPanel || rootPanel!==menuRef.current || submenuPanel!==submenuRef.current) return
    const menu = rootPanel
    const submenu = submenuPanel
    const parentBtn=menu.querySelector<HTMLButtonElement>(`[data-menu-item-id="${CSS.escape(activeSubmenuId)}"]`)
    if(!parentBtn||parentBtn.disabled)return
    let observing=true
    const current=()=>observing&&!geometryBlockedRef.current&&openSubmenuIdRef.current===activeSubmenuId&&menuRef.current===menu&&submenuRef.current===submenu&&
      menu.isConnected&&submenu.isConnected&&parentBtn.isConnected&&!parentBtn.disabled&&menu.querySelector(`[data-menu-item-id="${CSS.escape(activeSubmenuId)}"]`)===parentBtn
    const positionSubmenu = () => {
      if(!current())return
      // Inline border-box limits are already committed before this effect.
      const rootRect = menu.getBoundingClientRect()
      const anchor = parentBtn.getBoundingClientRect()
      const subRect = submenu.getBoundingClientRect()
      if(!current())return
      if(!measuredPanelFits(rootRect,submenuViewport)||!measuredPanelFits(subRect,submenuViewport)||
        !measuredRect(rootRect)||!measuredRect(subRect)||!measuredRect(anchor)){refuseGeometry();return}
      // A root correction may be queued by the earlier layout effect after
      // viewport pan/resize. Never calculate side admission from that old
      // position. The committed root position will re-run this effect.
      if(!containedPanel(rootRect,submenuViewport))return
      const next=placeMeasuredSubmenu(anchor,rootRect,subRect,compactViewport,submenuViewport)
      // Native layout reads and queued React updater execution are separate
      // boundaries. A retired callback must not publish into a newer same-ID pane.
      if(!current())return
      setNoSideFit(prev=>{
        if(!current())return prev
        if(!next.compact||compactViewport)return null
        return prev?.id===activeSubmenuId&&prev.root===menu&&prev.child===submenu?prev:{id:activeSubmenuId,root:menu,child:submenu}
      })
      setSubmenuPos(prev => !current()||(prev.x===next.x&&prev.y===next.y)?prev:{x:next.x,y:next.y})
      // After the intended position has actually committed, require the
      // real measured child, not merely claimed CSS coordinates, contained
      // and horizontally separated whenever both panes stay interactive.
      const committed=submenuPos.x===next.x&&submenuPos.y===next.y&&compactMedia===next.compact
      if(committed&&(!containedPanel(subRect,submenuViewport)||
        (!next.compact&&!(subRect.left>=rootRect.right+4-.01||subRect.right<=rootRect.left-4+.01)))){
        refuseGeometry();return
      }
      if(committed&&current()&&focusSubmenuOnOpenRef.current){
        focusSubmenuOnOpenRef.current=false
        focusCurrentSubmenuTarget(menu,submenu,activeSubmenuId)
      }
      const focused=document.activeElement
      if(current()&&focused instanceof HTMLElement&&submenu.contains(focused))revealSubmenuItem(submenu,focused)
    }
    positionSubmenu()
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(positionSubmenu):null
    observer?.observe(submenu)
    observer?.observe(menu)
    observer?.observe(parentBtn)
    menu.addEventListener('scroll',positionSubmenu)
    return ()=>{observing=false;observer?.disconnect();menu.removeEventListener('scroll',positionSubmenu)}
  }, [open,activeSubmenuId,activeSubmenuItem,rootPanel,submenuPanel,position.x,position.y,submenuPos.x,submenuPos.y,compactViewport,compactMedia,submenuViewport,geometryBlocked,refuseGeometry])
  useLayoutEffect(()=>{
    if(!open||geometryBlockedRef.current||!activeSubmenuId){previousCompact.current=compactMedia;return}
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
    focusCurrentSubmenuTarget(rootPanel,submenuPanel,activeSubmenuId,replacement)
  },[open,activeSubmenuId,activeSubmenuItem,rootPanel,submenuPanel,compactMedia])
  // Geometry can move after measurement. Preserve exact focused child (if
  // still in this submenu) and reveal it in the new scrollable bounds.
  useLayoutEffect(()=>{
    const panel=submenuRef.current,item=document.activeElement
    if(open&&!geometryBlockedRef.current&&openSubmenuId&&panel&&item instanceof HTMLElement)revealSubmenuItem(panel,item)
  },[open,openSubmenuId,submenuPos,submenuViewport])

  useEffect(() => {
    if (!open || geometryBlocked || !usableMenuViewport(submenuViewport)) {
      setOpenSubmenuId(null)
      return
    }
    const trigger = document.activeElement as HTMLElement | null
    const menu = menuRef.current
    let listening=true
    const noteFocus=(target:EventTarget|null)=>{
      if(!listening)return
      const root=menuRef.current,child=submenuRef.current
      if(target instanceof HTMLElement&&child?.contains(target))lastMenuFocus.current={scope:'submenu',node:target,panel:child,parentId:openSubmenuIdRef.current}
      else if(target instanceof HTMLElement&&root?.contains(target))lastMenuFocus.current={scope:'root',node:target,panel:root,parentId:null}
      else lastMenuFocus.current=null
    }
    const focusIn=(event:FocusEvent)=>noteFocus(event.target)
    const focusOut=(event:FocusEvent)=>{
      const previous=lastMenuFocus.current
      if(event.relatedTarget!==null&&event.relatedTarget!==document.body){noteFocus(event.relatedTarget);return}
      queueMicrotask(()=>{if(listening&&lastMenuFocus.current===previous)noteFocus(document.activeElement)})
    }
    document.addEventListener('focusin',focusIn)
    document.addEventListener('focusout',focusOut)
    menu?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true })
    noteFocus(document.activeElement)
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!geometryBlockedRef.current && !menuRef.current?.contains(target) && !submenuRef.current?.contains(target)) onCloseRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      const top = getTopOverlay()
      const activeSubmenu = submenuRef.current
      const activeRoot = menuRef.current
      if (geometryBlockedRef.current || !activeRoot || (top !== activeRoot && top !== activeSubmenu)) return

      const inSubmenu = Boolean(activeSubmenu && (activeRoot.inert || (document.activeElement && activeSubmenu.contains(document.activeElement))))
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
        const entry = itemsRef.current.find((it): it is ContextMenuItem => it !== 'separator' && it.id === id)
        if (entry?.children?.length && !entry.disabled) {
          e.preventDefault()
          e.stopPropagation()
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
      const menuItems = [...scope.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')]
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
      focusSubmenuItem(scope,menuItems[next])
    }
    const onScroll = (e: Event) => {
      // Visual viewport pan/resize is re-anchored above; unrelated document
      // scrolling retains the original dismissal policy. Use live panels.
      const target=e.target
      if(geometryBlockedRef.current||target===window.visualViewport)return
      if(!(target instanceof Node)||(!menuRef.current?.contains(target)&&!submenuRef.current?.contains(target)))onCloseRef.current()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      listening=false
      document.removeEventListener('focusin',focusIn)
      document.removeEventListener('focusout',focusOut)
      lastMenuFocus.current=null
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      if ((menuRef.current??menu)?.contains(document.activeElement) || submenuRef.current?.contains(document.activeElement) || document.activeElement === document.body) {
        trigger?.focus({ preventScroll: true })
      }
    }
  }, [open,geometryBlocked,usableMenuViewport(submenuViewport)])

  if (!open || geometryBlocked || !usableMenuViewport(submenuViewport) || typeof document === 'undefined') return null
  const portalTarget = portalContainer?.isConnected ? portalContainer : document.body

  const limits=submenuLimits(submenuViewport)
  const panelLimits={maxWidth:limits.width,maxHeight:limits.height,minWidth:Math.min(216,limits.width)}
  return createPortal((
    <>
      <div
        ref={assignRootPanel}
        className={`ds-context-menu material-surface${mediaCard ? ' is-media-card-menu' : ''}`}
        data-material-surface="contextMenu"
        data-input-scope={inputScope}
        style={{ ...panelLimits,left: `${position.x}px`, top: `${position.y}px` }}
        role="menu"
        aria-label={mediaCardLabel ?? 'Context Menu'}
        aria-hidden={compactMedia && activeSubmenuItem ? true : undefined}
        inert={compactMedia && Boolean(activeSubmenuItem)}
      >
        {header && <div className="ds-context-header">{header}</div>}
        <div className="ds-context-list">
          {items.map((item, idx) => {
            if (item === 'separator') {
              return <div key={`sep-${idx}`} className="ds-context-sep" role="separator" />
            }
            const hasChildren = Boolean(item.children && item.children.length > 0)
            const isSubOpen = hasChildren && openSubmenuId === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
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
                  if (hasChildren) {
                    if ((mediaCard || compactMedia) && openSubmenuIdRef.current === item.id) {
                      const panel=submenuRef.current
                      const root=menuRef.current
                      if(root&&panel)focusCurrentSubmenuTarget(root,panel,item.id)
                    } else if (mediaCard || compactMedia) focusSubmenuOnOpenRef.current = true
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
          style={{ ...panelLimits,minWidth:Math.min(192,limits.width),left: `${submenuPos.x}px`, top: `${submenuPos.y}px` }}
          role="menu"
          aria-label={`${activeSubmenuItem.label} submenu`}
        >
          <div className="ds-context-list">
            {compactMedia && (
              <button type="button" role="menuitem" className="ds-context-item ds-context-back" onClick={() => closeSubmenu(activeSubmenuItem.id)}>
                <Icon name="chevronLeft" size={14} className="ds-context-icon" />
                <span className="ds-context-label">{mediaCard?'Back to card options':'Back to menu'}</span>
              </button>
            )}
            {activeSubmenuItem.children.map((sub, idx) => {
              if (sub === 'separator') {
                return <div key={`sub-sep-${idx}`} className="ds-context-sep" role="separator" />
              }
              return (
                <button
                  key={sub.id}
                  data-submenu-item-id={sub.id}
                  type="button"
                  role="menuitem"
                  disabled={sub.disabled}
                  className={`ds-context-item ${sub.destructive ? 'is-destructive' : ''}`}
                  onClick={() => {
                    sub.run?.()
                    if (sub.closeOnSelect !== false) onClose()
                  }}
                >
                  {sub.icon && <Icon name={sub.icon} size={15} className="ds-context-icon" />}
                  <span className="ds-context-label">{sub.label}</span>
                  {sub.shortcut && <span className="ds-context-shortcut">{sub.shortcut}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  ), portalTarget)
}
