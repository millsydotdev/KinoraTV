// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationProvider, useNotifications } from './Notifications'
import { ToastProvider, useToast } from './Toast'
import { UIStateProvider } from '../state/uiState'
import { captureBackdropStackOwner, STACK_OWNER_ATTRIBUTES } from '../lib/backdropStackOwner'
import { getTopOverlay } from '../lib/overlayFocus'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement
let actionRuns = 0
let actionTitles: string[] = []

function Harness() {
  const toast = useToast()
  const notifications = useNotifications()
  return (
    <>
      <button id="open-center" onClick={notifications.openCenter}>Open center</button>
      <button id="send-toast" onClick={() => toast('Saved settings', { label: 'Undo', run: () => { actionRuns += 1 } })}>Send toast</button>
      <button id="send-standard-action" onClick={() => notifications.push('Kinora', 'Action message', { duration: 1000, inAppOnly: true, action: { label: 'Undo', run: () => { actionRuns += 1 } } })}>Send action</button>
      <button id="send-pair" onClick={() => {
        for (const title of ['First import', 'Second import']) {
          notifications.push(title, 'Import completed', { inAppOnly: true, action: { label: 'Undo', run: () => { actionRuns += 1; actionTitles.push(title) } } })
        }
      }}>Send pair</button>
      <button id="send-inline" onClick={() => toast('Bookshelf session only; saved files kept', { silent: true, level: 'warning' })}>Record inline outcome</button>
      <button id="send-pausable" onClick={() => notifications.push('Kinora', 'Temporary message', { duration: 1000, inAppOnly: true })}>Send temporary</button>
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  actionRuns = 0
  actionTitles = []
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function renderProviders() {
  await act(async () => root.render(
    <NotificationProvider>
      <ToastProvider><Harness /></ToastProvider>
    </NotificationProvider>,
  ))
}

describe('unified toast and notification provider', () => {

  it('names notification actions with their receipt and runs only the chosen action', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-pair')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('#open-center')!.click())
    const drawer = host.querySelector('[role="dialog"]')!
    const actions = [...drawer.querySelectorAll<HTMLButtonElement>('.ds-notif-item-action')]
    expect(actions.map(button => button.getAttribute('aria-label'))).toEqual([
      'Undo: Second import: Import completed', 'Undo: First import: Import completed',
    ])
    await act(async () => actions[0]!.click())
    expect(actionRuns).toBe(1)
    expect(actionTitles).toEqual(['Second import'])
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })

  it('names each notification dismissal with its actual receipt', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'one', category: 'library', level: 'info', title: 'Import', message: 'First file', timestamp: 400, read: false },
      { id: 'two', category: 'library', level: 'info', title: 'Import', message: 'Second file', timestamp: 300, read: false },
    ]))
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => { opener.focus(); opener.click() })
    const drawer = host.querySelector('[role="dialog"]')!
    const dismiss = [...drawer.querySelectorAll<HTMLButtonElement>('.ds-notif-item-dismiss')]
    expect(dismiss.map(button => button.getAttribute('aria-label'))).toEqual([
      'Dismiss notification: Import: First file', 'Dismiss notification: Import: Second file',
    ])
    await act(async () => { dismiss[0]!.focus(); dismiss[0]!.click() })
    expect(document.activeElement).toBe(dismiss[1])
    expect(drawer.querySelectorAll('.ds-notif-item-dismiss')).toHaveLength(1)
  })

  it('stores a legacy toast once and delivers it only in the in-app live region', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-toast')!.click())

    expect(host.querySelectorAll('[role="status"][aria-live="polite"]')).toHaveLength(1)
    expect(host.querySelector('.toast')?.textContent).toContain('Saved settings')
    expect(host.querySelector('.ds-toast')).toBeNull()
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1') || '[]').some((n: { message: string }) => n.message === 'Saved settings')).toBe(true)
  })

  it('records inline-owned bookshelf outcomes without covering the screen or evicting actionable notifications', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-toast')!.click())
    const pending = host.querySelector('.toast button')
    expect(pending?.textContent).toBe('Undo')
    for (let i=0;i<4;i++) await act(async () => host.querySelector<HTMLButtonElement>('#send-inline')!.click())
    expect(host.querySelectorAll('.toast')).toHaveLength(1)
    expect(pending?.isConnected).toBe(true)
    const stored=JSON.parse(localStorage.getItem('kinora.notifications.v1')!)
    const inline=stored.filter((n:{message:string})=>n.message==='Bookshelf session only; saved files kept')
    expect(inline).toHaveLength(4)
    expect(inline.every((n:{level:string})=>n.level==='warning')).toBe(true)
    await act(async()=>host.querySelector<HTMLButtonElement>('#open-center')!.click())
    expect(host.querySelector('.ds-notif-list')?.textContent).toContain('Bookshelf session only')
    expect(host.querySelector('.ds-notif-list')?.textContent).toContain('Saved settings')
    await act(async()=> (pending as HTMLButtonElement).click())
    expect(actionRuns).toBe(1)
  })

  it('keeps the dismissible history modal under Drawer appearance rather than the live toast role', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-pausable')!.click())
    const toast = host.querySelector<HTMLElement>('.ds-toast')!
    expect(toast.dataset.materialSurface).toBe('notification')

    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => { opener.focus(); opener.click() })
    const center = host.querySelector<HTMLElement>('[role="dialog"][aria-label="Notification Center"]')!
    expect(center.dataset.materialSurface).toBe('drawer')
    expect(center.getAttribute('aria-modal')).toBe('true')
    expect(toast.dataset.materialSurface).toBe('notification')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close notification center')
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(opener)
  })

  it('recovers modal Tab ownership from a visible outside toast and yields to a higher overlay', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-standard-action')!.click())
    const toastAction = host.querySelector<HTMLButtonElement>('.ds-toast-action-btn')!
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => { opener.focus(); opener.click() })
    const drawer = host.querySelector<HTMLElement>('.ds-notif-drawer')!
    const buttons = drawer.querySelectorAll<HTMLButtonElement>('button:not([disabled])')
    const first = buttons[0]!, last = buttons[buttons.length - 1]!
    const send = async (target: HTMLElement, key: string, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
      await act(async () => target.dispatchEvent(event))
      return event
    }
    toastAction.focus()
    expect(document.activeElement).toBe(toastAction)
    expect((await send(toastAction, 'Tab')).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)
    toastAction.focus()
    expect((await send(toastAction, 'Tab', true)).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)

    const higher = document.body.appendChild(document.createElement('div'))
    higher.setAttribute('role', 'dialog')
    higher.style.zIndex = '99999'
    const child = higher.appendChild(document.createElement('button'))
    child.focus()
    expect((await send(child, 'Tab')).defaultPrevented).toBe(false)
    expect((await send(child, 'Escape')).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(child)
    expect(drawer.isConnected).toBe(true)
    higher.remove()
    first.focus()
    expect((await send(first, 'Escape')).defaultPrevented).toBe(true)
    expect(drawer.isConnected).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('recovers document-root focus loss to the last valid drawer control without stealing control focus', async () => {
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => { opener.focus(); opener.click() })
    const drawer = host.querySelector<HTMLElement>('[role="dialog"][aria-label="Notification Center"]')!
    const close = drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    const filter = drawer.querySelector<HTMLButtonElement>('.ds-notif-filter-chip')!

    expect(document.activeElement).toBe(close)
    filter.focus()
    expect(document.activeElement).toBe(filter)

    await act(async () => {
      filter.blur()
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(filter)
    expect(drawer.contains(document.activeElement)).toBe(true)

    await act(async () => {
      filter.disabled = true
      document.body.tabIndex = -1
      document.body.focus()
      filter.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }))
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(close)

    filter.disabled = false
    document.body.removeAttribute('tabindex')
    close.focus()
    expect(document.activeElement).toBe(close)
    await act(async () => {
      close.blur()
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(close)

    filter.focus()
    const filterGroup = filter.parentElement!
    filterGroup.style.display = 'none'
    await act(async () => {
      document.body.tabIndex = -1
      document.body.focus()
      filter.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }))
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(close)
    filterGroup.style.removeProperty('display')
    document.body.removeAttribute('tabindex')
  })

  it('requires an owned trusted backdrop gesture, preserving drawer and unread receipt on synthetic or foreign input', async () => {
    const seed=[{id:'owner',category:'library',level:'info',title:'Owned receipt',message:'Keep unread',timestamp:400,read:false}]
    localStorage.setItem('kinora.notifications.v1',JSON.stringify(seed))
    await renderProviders()
    const opener=host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async()=>{opener.focus();opener.click()})
    const drawer=host.querySelector<HTMLElement>('.ds-notif-drawer')!
    const backdrop=drawer.parentElement!
    const close=drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    expect(document.activeElement).toBe(close)
    const input=(target:HTMLElement,type:string,x:number)=>target.dispatchEvent(new PointerEvent(type,{
      pointerId:7,pointerType:'touch',isPrimary:true,button:0,clientX:x,clientY:5,bubbles:true,cancelable:true,detail:type==='click'?1:0,
    }))
    const hit=vi.spyOn(document,'elementFromPoint').mockImplementation((x)=>x===10?drawer:backdrop)
    const higher=document.createElement('div')
    higher.setAttribute('role','dialog');higher.style.zIndex='99999'
    try{
      // Programmatic backdrop clicks cannot dismiss a modal; real browser
      // gestures are covered separately by the native pointer association.
      await act(async()=>input(backdrop,'click',5))
      expect(drawer.isConnected).toBe(true)
      await act(async()=>{
        input(backdrop,'pointerdown',5)
        input(backdrop,'pointerup',10)
        input(backdrop,'click',10)
      })
      expect(drawer.isConnected).toBe(true)
      // A foreign actual overlay owns focus and cannot give this drawer a
      // new synthetic dismissal on the lower backdrop.
      document.body.appendChild(higher)
      const foreign=higher.appendChild(document.createElement('button'))
      foreign.focus()
      await act(async()=>{
        input(backdrop,'pointerdown',5)
        input(backdrop,'pointerup',5)
        input(backdrop,'click',5)
      })
      expect(drawer.isConnected).toBe(true)
      expect(document.activeElement).toBe(foreign)
      higher.remove()
      await act(async()=>input(backdrop,'click',5))
      expect(drawer.isConnected).toBe(true)
      expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!)).toEqual(seed)
      // Explicit user controls are unchanged and retain exact focus return.
      await act(async()=>{close.focus();close.click()})
      expect(drawer.isConnected).toBe(false)
      expect(document.activeElement).toBe(opener)
      expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!)).toEqual(seed)
    } finally {
      higher.remove()
      hit.mockRestore()
    }
  })

  it('retires the exact mounted drawer authority after child ABA, replacement and transient foreign overlay admission', async () => {
    await renderProviders()
    const opener=host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async()=>{opener.focus();opener.click()})
    const drawer=host.querySelector<HTMLElement>('.ds-notif-drawer')!
    const backdrop=drawer.parentElement!
    // Exercise the production stack-guard input against the actual mounted
    // Notification drawer DOM. No isTrusted modification or synthetic
    // positive gesture is claimed by this MutationObserver contract test.
    const resolve=(element:HTMLElement)=>{
      const candidate=element.querySelector<HTMLElement>(':scope > .ds-notif-drawer')
      return candidate&&getTopOverlay()===candidate?candidate:null
    }
    const observe=()=>{
      const guard=captureBackdropStackOwner(backdrop,resolve)!
      expect(guard.owner).toBe(drawer)
      const observer=new MutationObserver(()=>{})
      observer.observe(document,{childList:true,subtree:true,attributes:true,attributeOldValue:true,attributeFilter:STACK_OWNER_ATTRIBUTES})
      return {guard,observer}
    }
    expect(resolve(backdrop)).toBe(drawer)
    // Ordinary content and a closed native dialog that never becomes modal
    // are not observed foreign overlay admission.
    const stable=observe()
    const text=drawer.appendChild(document.createElement('span'))
    text.textContent='Temporary ordinary content'
    text.remove()
    const closed=document.body.appendChild(document.createElement('dialog'))
    closed.remove()
    // Closed native explicit role/class and their former selector values
    // still do not supply a native admission. Include both a direct closed
    // sibling and a closed native candidate nested inside a removed wrapper.
    const styledClosed=document.createElement('dialog')
    styledClosed.setAttribute('role','dialog')
    styledClosed.className='ds-bottom-sheet'
    document.body.appendChild(styledClosed)
    expect(styledClosed.open).toBe(false)
    styledClosed.setAttribute('role','alertdialog')
    styledClosed.className='ds-command-backdrop'
    styledClosed.removeAttribute('role')
    styledClosed.close()
    styledClosed.removeAttribute('open')
    styledClosed.toggleAttribute('open',false)
    styledClosed.remove()
    const wrapper=document.createElement('div')
    const nestedClosed=wrapper.appendChild(document.createElement('dialog'))
    nestedClosed.setAttribute('role','dialog')
    nestedClosed.className='ds-notif-drawer'
    document.body.appendChild(wrapper)
    expect(nestedClosed.open).toBe(false)
    wrapper.remove()
    expect(resolve(backdrop)).toBe(drawer)
    expect(styledClosed.open).toBe(false)
    expect(nestedClosed.open).toBe(false)
    const stableRecords=stable.observer.takeRecords()
    expect(stableRecords.filter(record=>record.type==='attributes'&&record.attributeName==='open')).toHaveLength(0)
    expect(stable.guard.current(stableRecords)).toBe(true)
    stable.observer.disconnect()

    const aba=observe(),next=drawer.nextSibling
    backdrop.removeChild(drawer);backdrop.insertBefore(drawer,next)
    expect(resolve(backdrop)).toBe(drawer)
    expect(aba.guard.current(aba.observer.takeRecords())).toBe(false)
    expect(aba.guard.current([])).toBe(false)
    aba.observer.disconnect()

    const swapped=observe(),replacement=drawer.cloneNode(true) as HTMLElement
    try{
      backdrop.replaceChild(replacement,drawer)
      expect(resolve(backdrop)).toBe(replacement)
      expect(swapped.guard.current(swapped.observer.takeRecords())).toBe(false)
    }finally{
      backdrop.replaceChild(drawer,replacement)
      expect(resolve(backdrop)).toBe(drawer)
      expect(swapped.guard.current(swapped.observer.takeRecords())).toBe(false)
      swapped.observer.disconnect()
    }

    // A foreign native modal is actually admitted and retired before the
    // synchronous drain. Its final closed/disconnected state must not erase
    // the observed admission and grant the old drawer a new owner lifetime.
    const native=observe(),higher=document.createElement('dialog')
    try{
      document.body.appendChild(higher);higher.showModal()
      expect(higher.open).toBe(true)
      expect(getTopOverlay()).toBe(higher)
      higher.close();higher.remove()
      expect(resolve(backdrop)).toBe(drawer)
      const nativeRecords=native.observer.takeRecords()
      // Observe the real ordered attribute lifecycle; oldValue can be
      // null in Happy DOM for a removed empty string, but no fabricated
      // MutationRecord or trusted event is injected.
      expect(nativeRecords.filter(record=>record.type==='attributes'&&record.target===higher&&record.attributeName==='open')).toHaveLength(2)
      expect(native.guard.current(nativeRecords)).toBe(false)
      expect(native.guard.current([])).toBe(false)
    }finally{if(higher.open)higher.close();higher.remove();native.observer.disconnect()}

    // Detect old selector membership even if its role is absent when the
    // records are drained; likewise a hidden foreign overlay's visibility ABA.
    const marker=document.body.appendChild(document.createElement('div'))
    marker.style.zIndex='99999'
    try{
      const role=observe()
      marker.setAttribute('role','dialog');expect(getTopOverlay()).toBe(marker)
      marker.removeAttribute('role');expect(resolve(backdrop)).toBe(drawer)
      expect(role.guard.current(role.observer.takeRecords())).toBe(false)
      role.observer.disconnect()
      marker.setAttribute('role','dialog');marker.style.display='none'
      const visibility=observe()
      marker.style.display='block';expect(getTopOverlay()).toBe(marker)
      marker.style.display='none';expect(resolve(backdrop)).toBe(drawer)
      expect(visibility.guard.current(visibility.observer.takeRecords())).toBe(false)
      visibility.observer.disconnect()
    }finally{marker.remove()}
    const close=drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    await act(async()=>{close.focus();close.click()})
    expect(drawer.isConnected).toBe(false);expect(document.activeElement).toBe(opener)
  })

  it('reserves measured right-panel geometry, but not when the same center becomes a bottom sheet', async () => {
    await act(async () => root.render(
      <UIStateProvider>
        <NotificationProvider>
          <ToastProvider><Harness /></ToastProvider>
        </NotificationProvider>
      </UIStateProvider>,
    ))
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    const reservation = () => document.documentElement.style.getPropertyValue('--ui-right-drawer-width')
    await act(async () => { opener.focus(); opener.click() })
    const drawer = host.querySelector<HTMLElement>('.ds-notif-drawer')!
    const backdrop = drawer.parentElement!
    let width = 404
    Object.defineProperty(drawer, 'offsetWidth', { configurable: true, get: () => width })
    await act(async () => {
      backdrop.style.alignItems = 'flex-start'
      backdrop.style.paddingRight = '24px'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('428px')
    await act(async () => {
      width = 392
      backdrop.style.paddingRight = '16px'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('408px')
    await act(async () => {
      backdrop.style.alignItems = 'flex-end'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('0px')
    expect(host.querySelector('.ds-notif-drawer')).toBe(drawer)
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(host.querySelector('.ds-notif-drawer')).toBeNull()
    expect(reservation()).toBe('0px')
    expect(document.activeElement).toBe(opener)
  })

  it('runs an action once and removes it from persisted notification history', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-toast')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.toast button')!.click())
    expect(actionRuns).toBe(1)

    await act(async () => host.querySelector<HTMLButtonElement>('#open-center')!.click())
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.textContent).not.toContain('Undo')
  })

  it('pauses transient dismissal while hovered and restores focus after Escape', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-pausable')!.click())
    const toast = host.querySelector('.ds-toast')!
    const pauseTarget = toast.querySelector<HTMLButtonElement>('button')!
    await act(async () => pauseTarget.focus())
    await act(async () => vi.advanceTimersByTime(1500))
    expect(host.querySelector('.ds-toast')).not.toBeNull()
    await act(async () => pauseTarget.blur())
    await act(async () => vi.advanceTimersByTime(1000))
    expect(host.querySelector('.ds-toast')).toBeNull()

    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => opener.focus())
    await act(async () => opener.click())
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it.each([
    ['legacy hover leaves first', '#send-toast', '.toast', 4500, false],
    ['legacy focus leaves first', '#send-toast', '.toast', 4500, true],
    ['standard hover leaves first', '#send-standard-action', '.ds-toast', 1000, false],
    ['standard focus leaves first', '#send-standard-action', '.ds-toast', 1000, true],
  ] as const)('keeps the %s countdown paused until both hover and focus have left', async (_style, sender, selector, duration, leaveFocusFirst) => {
    await renderProviders()
    const outside = host.querySelector<HTMLButtonElement>('#open-center')!
    const trigger = host.querySelector<HTMLButtonElement>(sender)!
    const move = (toast: HTMLElement, entering: boolean) => toast.dispatchEvent(new MouseEvent(entering ? 'mouseover' : 'mouseout', { bubbles: true, relatedTarget: entering ? null : outside }))
    await act(async () => trigger.click())
    await act(async () => vi.advanceTimersByTime(300))
    const toast = host.querySelector<HTMLElement>(selector)!
    const action = toast.querySelector<HTMLButtonElement>('button')!
    await act(async () => { move(toast, true); action.focus() })
    if (leaveFocusFirst) await act(async () => outside.focus())
    else await act(async () => move(toast, false))

    await act(async () => vi.advanceTimersByTime(duration + 100))
    expect(toast.isConnected).toBe(true)
    expect(document.activeElement).toBe(leaveFocusFirst ? outside : action)

    if (leaveFocusFirst) await act(async () => move(toast, false))
    else await act(async () => outside.focus())
    await act(async () => vi.advanceTimersByTime(duration - 301))
    expect(toast.isConnected).toBe(true)
    await act(async () => vi.advanceTimersByTime(1))
    expect(toast.isConnected).toBe(false)
    expect(actionRuns).toBe(0)
  })

  it('does not resume a standard toast while focus moves from its action to its dismiss button', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-standard-action')!.click())
    const toast = host.querySelector<HTMLElement>('.ds-toast')!
    const action = toast.querySelector<HTMLButtonElement>('.ds-toast-action-btn')!
    const dismiss = toast.querySelector<HTMLButtonElement>('.ds-toast-close-btn')!
    await act(async () => { action.focus(); dismiss.focus() })
    await act(async () => vi.advanceTimersByTime(1500))
    expect(document.activeElement).toBe(dismiss)
    expect(toast.isConnected).toBe(true)
    await act(async () => dismiss.click())
    expect(toast.isConnected).toBe(false)
    expect(actionRuns).toBe(0)
  })

  it('stacks legacy and standard toasts inside a single live container, deduplicates by dedupeKey, and filters library notifications', async () => {
    function DedupeHarness() {
      const toast = useToast()
      const notifications = useNotifications()
      return (
        <>
          <button id="both" onClick={() => {
            toast('Saved profile')
            notifications.push('Update available', 'Kinora v0.6.3 is ready.', { level: 'info', category: 'system', dedupeKey: 'upd-0.6.3', inAppOnly: true })
            notifications.push('Update available', 'Kinora v0.6.3 is ready (refreshed).', { level: 'info', category: 'system', dedupeKey: 'upd-0.6.3', inAppOnly: true })
            notifications.push('Recording completed', 'Evening News', { level: 'success', category: 'library', inAppOnly: true, silent: true })
          }}>Trigger</button>
          <button id="open-center" onClick={notifications.openCenter}>Open center</button>
        </>
      )
    }

    await act(async () => root.render(
      <NotificationProvider>
        <ToastProvider><DedupeHarness /></ToastProvider>
      </NotificationProvider>,
    ))

    await act(async () => host.querySelector<HTMLButtonElement>('#both')!.click())

    const stack = host.querySelector('.ds-toast-stack[role="status"][aria-live="polite"]')
    expect(stack).not.toBeNull()
    expect(stack?.querySelector('.toast.toast-success')?.textContent).toContain('Saved profile')
    expect(stack?.querySelectorAll('.ds-toast')).toHaveLength(1)
    expect(stack?.querySelector('.ds-toast')?.textContent).toContain('refreshed')

    await act(async () => host.querySelector<HTMLButtonElement>('#open-center')!.click())
    const filterButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('.ds-notif-filter-chip'))
    const libraryChip = filterButtons.find((b) => b.textContent?.trim() === 'Library')
    expect(libraryChip).toBeDefined()
    await act(async () => libraryChip!.click())
    expect(host.querySelector('.ds-notif-list')?.textContent).toContain('Recording completed')
    expect(host.querySelector('.ds-notif-list')?.textContent).not.toContain('Update available')
  })

  it('replaces exact scoped passive receipts without losing history, other owners or a pending Undo', async () => {
    const restore = () => document.querySelector<HTMLButtonElement>('#return-focus')
    function ScopedHarness() {
      const toast = useToast()
      const notifications = useNotifications()
      const owner = { transientKey: 'authored-primary-history', dismissible: true, dismissFocus: restore, duration: 10000 }
      return <>
        <button id="return-focus">Return focus</button>
        <button id="other" onClick={() => toast('Could not remove', { transientKey: 'authored-peer-history', dismissible: true, duration: 10000 })}>Other</button>
        <button id="fail" onClick={() => toast('Could not remove', owner)}>Fail</button>
        <button id="retry" onClick={() => toast('Removed title', { transientKey: owner.transientKey, action: { label: 'Undo', run: () => { actionRuns++; toast('Restored title', owner) } } })}>Retry</button>
        <button id="center" onClick={notifications.openCenter}>Center</button>
      </>
    }
    await act(async () => root.render(<NotificationProvider><ToastProvider><ScopedHarness /></ToastProvider></NotificationProvider>))
    const click = (id: string) => act(async () => host.querySelector<HTMLButtonElement>(id)!.click())
    const visible = () => [...host.querySelectorAll('.toast .kinora-notice-message')].map(node => node.textContent)
    await click('#other'); await click('#fail')
    expect(visible()).toEqual(['Could not remove', 'Could not remove'])
    await click('#retry')
    expect(visible()).toEqual(['Could not remove','Removed title'])
    const undo = host.querySelector<HTMLButtonElement>('.toast[data-transient-undo] button')!
    // A newly reported refusal cannot evict an existing unconsumed action.
    await click('#fail')
    expect(undo.isConnected).toBe(true)
    await act(async () => undo.click())
    expect(actionRuns).toBe(1)
    expect(visible()).toEqual(['Could not remove','Restored title'])
    const restored = [...host.querySelectorAll('.toast')].find(node => node.textContent?.includes('Restored title'))!
    const dismiss = restored.querySelector<HTMLButtonElement>('[aria-label="Dismiss toast"]')!
    await act(async () => { dismiss.focus(); vi.advanceTimersByTime(11000) })
    expect(restored.isConnected).toBe(true)
    await act(async () => dismiss.click())
    expect(restored.isConnected).toBe(false)
    expect(document.activeElement).toBe(restore())
    await click('#center')
    const center = host.querySelector('.ds-notif-list')!
    expect(center.textContent).toContain('Removed title')
    expect(center.textContent).toContain('Restored title')
    expect([...center.querySelectorAll('.ds-notif-item-msg')].filter(node => node.textContent==='Could not remove')).toHaveLength(3)
    expect(center.querySelector('.ds-notif-item-action')).toBeNull()
    const stored=JSON.parse(localStorage.getItem('kinora.notifications.v1')!)
    expect(stored.some((n: {message: string}) => n.message==='Restored title')).toBe(true)
    expect(stored.every((n: Record<string,unknown>) => !('transientKey' in n) && !('dismissFocus' in n))).toBe(true)
  })

  it('opens nonempty notification history on Close without mutating unread receipts', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'owned', category: 'library', level: 'info', title: 'Owned fixture', message: 'Retain unread', timestamp: 400, read: false },
    ]))
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    opener.focus()
    await act(async () => opener.click())
    const drawer = host.querySelector<HTMLElement>('[aria-label="Notification Center"]')!
    const close = drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    expect(document.activeElement).toBe(close)
    expect(drawer.querySelector('.ds-notif-unread-badge')?.textContent).toBe('1 new')
    await act(async () => close.click())
    expect(document.activeElement).toBe(opener)
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1') ?? '[]')[0]).toMatchObject({id:'owned',read:false})
  })

  it('orders Close, bulk actions and all category controls without marking history read on open', async () => {
    const seeded = [
      { id:'warning', category:'sources', level:'warning', title:'Sources', message:'Source unavailable', timestamp:400,read:false },
      { id:'error', category:'epg', level:'error', title:'Guide', message:'Guide read refused',timestamp:300,read:false },
      { id:'success', category:'library', level:'success', title:'Library', message:'Saved title',timestamp:200,read:false },
    ]
    localStorage.setItem('kinora.notifications.v1',JSON.stringify(seeded))
    await renderProviders()
    const opener=host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async()=>{opener.focus();opener.click()})
    const drawer=host.querySelector<HTMLElement>('[role="dialog"][aria-label="Notification Center"]')!
    const controls=[...drawer.querySelectorAll<HTMLButtonElement>('button')]
    expect(controls.slice(0,9).map(b=>b.getAttribute('aria-label')??b.textContent?.trim())).toEqual([
      'Close notification center','Mark all read','Clear all','All','Sources','Playback','Epg','Library','System',
    ])
    const [closeControl, markAllControl] = controls
    if (!closeControl || !markAllControl) throw new Error('Missing required notification controls')
    expect(document.activeElement).toBe(closeControl)
    expect(drawer.querySelector('.ds-notif-unread-badge')?.textContent).toBe('3 new')
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!)).toEqual(seeded)
    for(const category of ['Sources','Epg','Library','Playback','System','All']){
      const chip=controls.find(b=>b.textContent?.trim()===category)!
      await act(async()=>{chip.focus();chip.click()})
      expect(document.activeElement).toBe(chip)
      expect(chip.getAttribute('aria-pressed')).toBe('true')
      expect(drawer.querySelectorAll('.ds-notif-filter-chip[aria-pressed="true"]')).toHaveLength(1)
    }
    expect(drawer.querySelectorAll('.ds-notif-item')).toHaveLength(3)
    const last=[...drawer.querySelectorAll<HTMLButtonElement>('button')].at(-1)!
    closeControl.focus()
    const backTab=new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true})
    await act(async()=>window.dispatchEvent(backTab))
    expect(backTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
    const forwardTab=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true})
    await act(async()=>window.dispatchEvent(forwardTab))
    expect(forwardTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(closeControl)
    const first=drawer.querySelector('li')!
    const mark=first.querySelector<HTMLButtonElement>('.ds-notif-item-mark-read')!
    const dismiss=first.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')!
    expect(mark.getAttribute('aria-label')).toContain('Source unavailable')
    await act(async()=>{mark.focus();mark.click()})
    expect(mark.isConnected).toBe(false)
    expect(document.activeElement).toBe(dismiss)
    expect(drawer.querySelector('.ds-notif-unread-badge')?.textContent).toBe('2 new')
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!).map((n:{id:string;read:boolean})=>[n.id,n.read])).toEqual([['warning',true],['error',false],['success',false]])
    await act(async()=>markAllControl.click())
    expect(drawer.querySelector('.ds-notif-unread-badge')).toBeNull()
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!).every((n:{read:boolean})=>n.read)).toBe(true)
    await act(async()=>closeControl.click())
    expect(document.activeElement).toBe(opener)
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1')!).map((n:{id:string})=>n.id)).toEqual(seeded.map(n=>n.id))
  })

  it('keeps focus on adjacent visible rows, then on Close when notification controls disappear', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'first', category: 'library', level: 'info', title: 'First', message: 'One', timestamp: 400, read: false },
      { id: 'hidden', category: 'system', level: 'info', title: 'Hidden', message: 'Two', timestamp: 300, read: false },
      { id: 'middle', category: 'library', level: 'info', title: 'Middle', message: 'Three', timestamp: 200, read: false },
      { id: 'last', category: 'library', level: 'info', title: 'Last', message: 'Four', timestamp: 100, read: true },
    ]))
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    opener.focus()
    await act(async () => opener.click())
    const drawer = host.querySelector<HTMLElement>('[role="dialog"]')!
    const filter = [...drawer.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Library')!
    await act(async () => filter.click())
    const dismiss = (title: string) => [...drawer.querySelectorAll('li')]
      .find((row) => row.querySelector('.ds-notif-item-title')?.textContent === title)!
      .querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')!
    const close = drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    const clickFocused = async (button: HTMLButtonElement) => {
      button.focus()
      await act(async () => button.click())
    }

    await clickFocused(dismiss('Middle'))
    expect(document.activeElement).toBe(dismiss('Last'))
    await clickFocused(dismiss('Last'))
    expect(document.activeElement).toBe(dismiss('First'))
    await clickFocused(dismiss('First'))
    expect(document.activeElement).toBe(close)
    expect(drawer.textContent).toContain('All caught up')
    expect(drawer.textContent).not.toContain('Hidden')

    const clearAll = [...drawer.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Clear all')!
    await clickFocused(clearAll)
    expect(document.activeElement).toBe(close)
    expect(drawer.textContent).not.toContain('Clear all')
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(opener)
  })

  it('announces error toasts with assertive role=alert while keeping a single polite live stack', async () => {
    function ErrorHarness() {
      const notifications = useNotifications()
      return (
        <button id="send-err" onClick={() => notifications.push('Update failed', 'Signature mismatch', { level: 'error', inAppOnly: true })}>
          Send error
        </button>
      )
    }

    await act(async () => root.render(
      <NotificationProvider>
        <ErrorHarness />
      </NotificationProvider>,
    ))

    await act(async () => host.querySelector<HTMLButtonElement>('#send-err')!.click())
    const errToast = host.querySelector('.ds-toast-error')
    expect(errToast?.getAttribute('role')).toBe('alert')
    expect(errToast?.getAttribute('aria-live')).toBe('assertive')
    expect(host.querySelectorAll('[role="status"][aria-live="polite"]')).toHaveLength(1)
  })
})
