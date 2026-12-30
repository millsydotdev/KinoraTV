// @vitest-environment happy-dom
import { act, createRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Button,
  Badge,
  Input,
  Select,
  Checkbox,
  Modal,
  Tabs,
  Card,
  Tooltip,
  Drawer,
} from './index'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Design System Primitives', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    vi.restoreAllMocks()
  })

  describe('Button', () => {
    it('renders with label and handles clicks', async () => {
      const handleClick = vi.fn()
      await act(async () => {
        root.render(<Button onClick={handleClick}>Click Me</Button>)
      })
      const btn = host.querySelector('button')!
      expect(btn).not.toBeNull()
      expect(btn.textContent).toContain('Click Me')
      btn.click()
      expect(handleClick).toHaveBeenCalledTimes(1)
    })

    it('renders disabled state and loading spinner', async () => {
      await act(async () => {
        root.render(<Button loading>Saving</Button>)
      })
      const btn = host.querySelector('button')!
      expect(btn.hasAttribute('disabled')).toBe(true)
      expect(btn.getAttribute('aria-busy')).toBe('true')
      expect(host.querySelector('.ds-btn-spinner')).not.toBeNull()
    })
  })

  describe('Badge', () => {
    it('renders tone and children', async () => {
      await act(async () => {
        root.render(<Badge tone="emerald">Active</Badge>)
      })
      const badge = host.querySelector('.ds-badge-emerald')!
      expect(badge).not.toBeNull()
      expect(badge.textContent).toContain('Active')
    })
  })

  describe('Input', () => {
    it('renders input with label and helper text', async () => {
      await act(async () => {
        root.render(
          <Input
            label="Email Address"
            helperText="We will never share your email."
            placeholder="user@example.com"
          />,
        )
      })
      const label = host.querySelector('.ds-field-label')!
      expect(label.textContent).toBe('Email Address')
      const helper = host.querySelector('.ds-field-helper')!
      expect(helper.textContent).toBe('We will never share your email.')
      const input = host.querySelector('input')!
      expect(input.placeholder).toBe('user@example.com')
    })

    it('renders error message with alert role', async () => {
      await act(async () => {
        root.render(
          <Input
            label="Password"
            error="Password is required"
          />,
        )
      })
      const errorMsg = host.querySelector('[role="alert"]')!
      expect(errorMsg.textContent).toBe('Password is required')
      const input = host.querySelector('input')!
      expect(input.getAttribute('aria-invalid')).toBe('true')
    })

    it('supports clearable button', async () => {
      const handleClear = vi.fn()
      await act(async () => {
        root.render(
          <Input
            label="Search"
            value="something"
            clearable
            onClear={handleClear}
            onChange={() => {}}
          />,
        )
      })
      const clearBtn = host.querySelector('[aria-label="Clear input"]') as HTMLButtonElement
      expect(clearBtn).not.toBeNull()
      await act(async () => clearBtn.click())
      expect(handleClear).toHaveBeenCalledTimes(1)
      expect(host.querySelector('input')!.value).toBe('something')
      expect(document.activeElement).toBe(host.querySelector('input'))
    })

    it('only offers controlled Clear when its owner supplies the callback and can commit', async () => {
      const render = (props: {disabled?: boolean; readOnly?: boolean} = {}) => root.render(<Input value="saved" clearable onChange={() => {}} {...props} />)
      const clear = () => host.querySelector<HTMLButtonElement>('[aria-label="Clear input"]')
      await act(async () => render())
      expect(clear()).toBeNull()
      const callback = vi.fn()
      for (const props of [{disabled: true}, {readOnly: true}]) {
        await act(async () => root.render(<Input value="saved" clearable onChange={() => {}} onClear={callback} {...props} />))
        expect(clear()).toBeNull()
      }
      const Controlled = () => {
        const [value, setValue] = useState('saved')
        return <Input value={value} clearable onChange={event => setValue(event.currentTarget.value)} onClear={() => setValue('')} />
      }
      await act(async () => root.render(<Controlled />))
      const input = host.querySelector('input')!
      expect(clear()).not.toBeNull()
      await act(async () => { clear()!.focus(); clear()!.click() })
      expect(input.value).toBe('')
      expect(clear()).toBeNull()
      expect(document.activeElement).toBe(input)
      expect(callback).not.toHaveBeenCalled()
    })

    it('preserves native uncontrolled submission, external form reset and current value without synthetic change', async () => {
      const inputRef = createRef<HTMLInputElement>()
      const inputEvent = vi.fn()
      const change = vi.fn()
      const cleared = vi.fn(() => expect(inputRef.current?.value).toBe(''))
      const render = (initial: string) => root.render(<>
        <form id="actual-input-owner" />
        <form id="unrelated-input-form" />
        <Input ref={inputRef} name="search" form="actual-input-owner" defaultValue={initial} clearable
          onInput={inputEvent} onChange={change} onClear={cleared} />
      </>)
      const clear = () => host.querySelector<HTMLButtonElement>('[aria-label="Clear input"]')
      await act(async () => render('native default'))
      const input = inputRef.current!
      const form = host.querySelector<HTMLFormElement>('#actual-input-owner')!
      const other = host.querySelector<HTMLFormElement>('#unrelated-input-form')!
      expect(input.form).toBe(form)
      expect(input.value).toBe('native default')
      expect(clear()).not.toBeNull()
      const nativeInput = async (value: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      }
      await nativeInput('edited')
      expect(inputEvent).toHaveBeenCalled()
      expect(new FormData(form).get('search')).toBe('edited')
      await act(async () => render('new default'))
      expect(inputRef.current).toBe(input)
      expect(input.value).toBe('edited')
      const beforeInput = inputEvent.mock.calls.length
      const beforeChange = change.mock.calls.length
      await act(async () => { clear()!.focus(); clear()!.click() })
      expect(cleared).toHaveBeenCalledTimes(1)
      expect(input.value).toBe('')
      expect(new FormData(form).get('search')).toBe('')
      expect(document.activeElement).toBe(input)
      expect(clear()).toBeNull()
      expect(inputEvent).toHaveBeenCalledTimes(beforeInput)
      expect(change).toHaveBeenCalledTimes(beforeChange)
      await act(async () => { other.reset(); await new Promise(resolve => setTimeout(resolve, 0)) })
      expect(clear()).toBeNull()
      expect(input.value).toBe('')
      // The browser's actual cancelable pre-reset behavior belongs to
      // the native form; the installed Happy DOM resets before emitting
      // reset, so this fixture tests the real non-canceled reset path only.
      await act(async () => { form.reset(); await new Promise(resolve => setTimeout(resolve, 0)) })
      expect(input.value).toBe('new default')
      expect(clear()).not.toBeNull()
      await nativeInput('')
      expect(clear()).toBeNull()
      await nativeInput('again')
      expect(clear()).not.toBeNull()
    })

    it.each(['native value', 'form owner'] as const)('refuses a stale Clear after focus reassigns the same physical input %s', async (replacement) => {
      const previousClear = vi.fn()
      const nextClear = vi.fn()
      const Fixture = () => {
        const [next, setNext] = useState(false)
        return <>
          <form id="clear-old-owner" />
          <form id="clear-new-owner" />
          <Input name={next ? 'next' : 'old'} form={next ? 'clear-new-owner' : 'clear-old-owner'}
            defaultValue="old" clearable onClear={next ? nextClear : previousClear}
            onFocus={event => {
              if (event.currentTarget.value !== 'old') return
              if (replacement === 'native value') event.currentTarget.value = 'new'
              else if (!next) flushSync(() => setNext(true))
            }} />
        </>
      }
      await act(async () => root.render(<Fixture />))
      const input = host.querySelector<HTMLInputElement>('input')!
      const clear = () => host.querySelector<HTMLButtonElement>('[aria-label="Clear input"]')!
      const initialForm = input.form
      await act(async () => { clear().focus(); clear().click() })
      expect(host.querySelector('input')).toBe(input)
      expect(input.value).toBe(replacement === 'native value' ? 'new' : 'old')
      expect(input.form).toBe(replacement === 'form owner' ? host.querySelector('#clear-new-owner') : initialForm)
      expect(previousClear).not.toHaveBeenCalled()
      expect(nextClear).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(input)
      expect(clear()).not.toBeNull()
      await act(async () => { clear().focus(); clear().click() })
      expect(input.value).toBe('')
      expect(replacement === 'form owner' ? nextClear : previousClear).toHaveBeenCalledTimes(1)
      expect(replacement === 'form owner' ? previousClear : nextClear).not.toHaveBeenCalled()
    })

    it.each(['small', 'medium', 'large'] as const)('keeps a native Clear action slot stable at %s in RTL and leaves nonclearable PIN alone', async (size) => {
      const clear = () => host.querySelector<HTMLButtonElement>('button[aria-label="Clear input"]')
      const slot = () => host.querySelector('.ds-input-clear-target')
      await act(async () => root.render(<div dir="rtl"><Input size={size} defaultValue="" clearable label="Collection name" /></div>))
      const input = host.querySelector<HTMLInputElement>('input')!
      const wrapper = input.closest('.ds-field-wrapper')!
      expect(wrapper.classList.contains('has-clear-control')).toBe(true)
      expect(wrapper.classList.contains('ds-field-' + size)).toBe(true)
      expect(input.closest('[dir]')?.getAttribute('dir')).toBe('rtl')
      const reservation = slot()
      expect(reservation?.tagName).toBe('SPAN')
      expect(reservation?.getAttribute('aria-hidden')).toBe('true')
      expect(reservation?.hasAttribute('tabindex')).toBe(false)
      expect(clear()).toBeNull()
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'authored collection')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(host.querySelector('input')).toBe(input)
      expect(input.closest('.ds-field-wrapper')).toBe(wrapper)
      expect(slot()).toBe(clear())
      expect(clear()?.type).toBe('button')
      expect(host.querySelectorAll('.ds-input-clear-target')).toHaveLength(1)
      await act(async () => { clear()!.focus(); clear()!.click() })
      expect(input.value).toBe('')
      expect(document.activeElement).toBe(input)
      expect(input.closest('.ds-field-wrapper')).toBe(wrapper)
      expect(slot()?.tagName).toBe('SPAN')
      expect(host.querySelectorAll('.ds-input-clear-target')).toHaveLength(1)
      expect(clear()).toBeNull()
      // These mount assertions prove the stable semantic/CSS slot contract.
      // Exact 44px and no geometry jump require the real browser operator.
      await act(async () => root.render(<Input key="pin" size={size} type="password" value="1234" onChange={() => {}} label="Current PIN" maxLength={4} />))
      expect(host.querySelector('.has-clear-control')).toBeNull()
      expect(slot()).toBeNull()
      expect(clear()).toBeNull()
      const reveal = host.querySelector<HTMLButtonElement>('[aria-label="Show password"]')!
      expect(reveal.classList.contains('ds-input-clear-target')).toBe(false)
      await act(async () => reveal.click())
      expect(host.querySelector('input')!.type).toBe('text')
      expect(host.querySelector('input')!.value).toBe('1234')
    })

    it('reserves no dead Clear slot on unsupported or controlled callback-less inputs', async () => {
      await act(async () => root.render(<Input type="checkbox" clearable />))
      expect(host.querySelector('.ds-input-clear-target')).toBeNull()
      expect(host.querySelector('.has-clear-control')).toBeNull()
      await act(async () => root.render(<Input key="controlled" value="saved" onChange={() => {}} clearable />))
      expect(host.querySelector('.ds-input-clear-target')).toBeNull()
      expect(host.querySelector('.has-clear-control')).toBeNull()
      const onClear = vi.fn()
      await act(async () => root.render(<Input key="controlled" value="saved" onChange={() => {}} onClear={onClear} clearable disabled />))
      expect(host.querySelector('.ds-input-clear-target')?.tagName).toBe('SPAN')
      expect(host.querySelector('button[aria-label="Clear input"]')).toBeNull()
      await act(async () => root.render(<Input key="controlled" value="saved" onChange={() => {}} onClear={onClear} clearable readOnly />))
      expect(host.querySelector('.ds-input-clear-target')?.tagName).toBe('SPAN')
      expect(host.querySelector('button[aria-label="Clear input"]')).toBeNull()
      expect(onClear).not.toHaveBeenCalled()
    })

    it('clears a native default without a callback and forwards React 19 ref cleanup', async () => {
      const cleanup = vi.fn()
      const callback = vi.fn((_node: HTMLInputElement | null) => cleanup)
      await act(async () => root.render(<Input ref={callback} defaultValue="native" clearable />))
      const input = host.querySelector('input')!
      expect(callback).toHaveBeenCalledWith(input)
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Clear input"]')!.click())
      expect(input.value).toBe('')
      expect(input.defaultValue).toBe('native')
      expect(cleanup).not.toHaveBeenCalled()
      await act(async () => root.render(null))
      expect(cleanup).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledTimes(1)
    })
  })

  describe('Select', () => {
    it('renders options and responds to selection', async () => {
      const handleChange = vi.fn()
      await act(async () => {
        root.render(
          <Select
            label="Resolution"
            value="1080p"
            onChange={handleChange}
            options={[
              { value: '720p', label: '720p HD' },
              { value: '1080p', label: '1080p Full HD' },
              { value: '2160p', label: '4K Ultra HD' },
            ]}
          />,
        )
      })
      const select = host.querySelector('select')!
      expect(select.value).toBe('1080p')
      select.value = '2160p'
      select.dispatchEvent(new Event('change', { bubbles: true }))
      expect(handleChange).toHaveBeenCalled()
    })
  })

  describe('Checkbox', () => {
    it('renders accessible label and toggles checked state', async () => {
      const handleChange = vi.fn()
      await act(async () => {
        root.render(
          <Checkbox
            label="Enable Subtitles"
            checked={false}
            onChange={handleChange}
          />,
        )
      })
      const chk = host.querySelector('input[type="checkbox"]') as HTMLInputElement
      expect(chk.checked).toBe(false)
      chk.click()
      expect(handleChange).toHaveBeenCalledTimes(1)
    })
  })

  describe('Modal', () => {
    it('renders dialog with title, body, and footer when open', async () => {
      const handleClose = vi.fn()
      await act(async () => {
        root.render(
          <Modal
            isOpen={true}
            onClose={handleClose}
            title="Confirm Action"
            description="Are you sure you want to proceed?"
            footer={<button type="button" onClick={handleClose}>Dismiss</button>}
          >
            <p>Dialog body content</p>
          </Modal>,
        )
      })
      const dialog = document.body.querySelector('[role="dialog"]')!
      expect(dialog).not.toBeNull()
      expect(document.body.querySelector('.ds-modal-title')?.textContent).toBe('Confirm Action')
      expect(document.body.querySelector('.ds-modal-body')?.textContent).toContain('Dialog body content')

      const closeBtn = document.body.querySelector('.ds-modal-close-btn') as HTMLButtonElement
      expect(closeBtn).not.toBeNull()
      closeBtn.click()
      expect(handleClose).toHaveBeenCalledTimes(1)
    })

    it('does not render when isOpen is false', async () => {
      await act(async () => {
        root.render(
          <Modal isOpen={false} onClose={() => {}}>
            <p>Hidden content</p>
          </Modal>,
        )
      })
      expect(host.querySelector('[role="dialog"]')).toBeNull()
    })

    it('places the scrim outside transformed, filtered, clipped, and nested cards', async () => {
      const close = vi.fn()
      const render = (isOpen: boolean) => act(async () => {
        root.render(
          <div style={{ overflow: 'auto', maxHeight: 120 }}>
            <Card data-testid="outer-card" style={{ transform: 'translateZ(0)', filter: 'saturate(1)', overflow: 'hidden' }}>
              <Card data-testid="inner-card" style={{ transform: 'translateY(1px)', overflow: 'hidden' }}>
                <button type="button" id="modal-opener">Open</button>
                <Modal isOpen={isOpen} onClose={close} title="Nested dialog"><button type="button">Inside</button></Modal>
              </Card>
            </Card>
          </div>,
        )
      })
      await render(false)
      const opener = host.querySelector<HTMLButtonElement>('#modal-opener')!
      opener.focus()
      await render(true)
      const backdrop = document.body.querySelector<HTMLElement>('.ds-modal-backdrop')!
      expect(backdrop).not.toBeNull()
      expect(backdrop.parentElement).toBe(document.body)
      expect(host.querySelectorAll('.ds-modal-backdrop')).toHaveLength(0)
      expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true')
      expect(document.activeElement).toBe(document.body.querySelector('.ds-modal-close-btn'))
      const last = document.body.querySelector<HTMLButtonElement>('.ds-modal-body button')!
      last.focus()
      last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
      expect(document.activeElement).toBe(document.body.querySelector('.ds-modal-close-btn'))
      document.body.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(close).toHaveBeenCalledTimes(1)
      await render(false)
      expect(document.body.querySelector('.ds-modal-backdrop')).toBeNull()
      expect(document.activeElement).toBe(opener)
    })
  })

  describe('Tabs', () => {
    it('renders accessible tab list and triggers tab switch', async () => {
      const handleTabChange = vi.fn()
      await act(async () => {
        root.render(
          <Tabs
            activeId="tab-2"
            onChange={handleTabChange}
            items={[
              { id: 'tab-1', label: 'First Tab', count: 5 },
              { id: 'tab-2', label: 'Second Tab', count: 12 },
              { id: 'tab-3', label: 'Third Tab' },
            ]}
          />,
        )
      })
      const tablist = host.querySelector('[role="tablist"]')!
      expect(tablist).not.toBeNull()

      const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      expect(tabs).toHaveLength(3)
      expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')

      tabs[0]?.click()
      expect(handleTabChange).toHaveBeenCalledWith('tab-1')
    })

    it.each([false, true])('uses the effective live horizontal direction, enabled boundaries and focus (routed=%s)', async (routed) => {
      const changes = vi.fn()
      function ControlledTabs() {
        const [activeId, setActiveId] = useState('first')
        return <div id="tabs-direction-owner" style={{ direction: 'rtl' }}>
          <Tabs items={[
            { id: 'head-disabled', label: 'Disabled head', disabled: true },
            { id: 'first', label: 'First' },
            { id: 'middle-disabled', label: 'Disabled middle', disabled: true },
            { id: 'middle', label: 'Middle' },
            { id: 'last', label: 'Last' },
            { id: 'tail-disabled', label: 'Disabled tail', disabled: true },
          ]} activeId={activeId} onChange={id => { changes(id); setActiveId(id) }}
            route={routed ? { idPrefix: 'direction-tab', panelId: 'direction-panel', mappedHorizontal: true } : undefined} />
        </div>
      }
      await act(async () => root.render(<ControlledTabs />))
      const list = host.querySelector<HTMLDivElement>('[role="tablist"]')!
      const owner = host.querySelector<HTMLDivElement>('#tabs-direction-owner')!
      const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      const tab = (id: string) => tabs.find(button => button.dataset.tabId === id)!
      const selected = (id: string) => {
        expect(document.activeElement).toBe(tab(id))
        expect(tabs.filter(button => button.tabIndex === 0)).toEqual([tab(id)])
        expect(tabs.filter(button => button.getAttribute('aria-selected') === 'true')).toEqual([tab(id)])
        expect(tabs.filter(button => button.disabled).map(button => button.dataset.tabId))
          .toEqual(['head-disabled', 'middle-disabled', 'tail-disabled'])
      }
      const key = async (value: string, expected: string, options: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value, ...options })
        await act(async () => { document.activeElement!.dispatchEvent(event) })
        expect(event.defaultPrevented).toBe(true)
        selected(expected)
      }
      const remote = async (action: 'left' | 'right', source: 'remote' | 'gamepad', expected: string) => {
        const event = new CustomEvent('kinora:input-action', { cancelable: true, detail: { action, source } })
        await act(async () => { window.dispatchEvent(event) })
        expect(event.defaultPrevented).toBe(true)
        selected(expected)
      }
      // happy-dom resolves inherited CSS direction, but does not faithfully
      // resolve the HTML dir attribute. No computed-style mock is used.
      expect(getComputedStyle(list).direction).toBe('rtl')
      tab('first').focus()
      selected('first')
      await key('ArrowRight', 'last')
      await key('ArrowLeft', 'first')
      await key('ArrowLeft', 'middle') // skip the disabled middle slot
      await key('Home', 'first')
      await key('End', 'last')
      if (routed) {
        await remote('left', 'remote', 'first')
        await remote('right', 'gamepad', 'last')
        const before = changes.mock.calls.length
        const vertical = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
        const modifier = new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true })
        await act(async () => { tab('last').dispatchEvent(vertical); tab('last').dispatchEvent(modifier) })
        expect(vertical.defaultPrevented).toBe(false)
        expect(modifier.defaultPrevented).toBe(false)
        expect(changes).toHaveBeenCalledTimes(before)
        selected('last')
      } else {
        await key('ArrowDown', 'first')
        await key('ArrowUp', 'last')
      }
      // A live local direction override takes precedence without remounting
      // or changing document locale, while active focus and ARIA stay intact.
      list.style.direction = 'ltr'
      expect(getComputedStyle(owner).direction).toBe('rtl')
      expect(getComputedStyle(list).direction).toBe('ltr')
      await key('ArrowRight', 'first')
      await key('ArrowRight', 'middle')
      await key('ArrowLeft', 'first')
      await key('Home', 'first')
      await key('End', 'last')
      if (routed) {
        await remote('right', 'remote', 'first')
        await remote('left', 'gamepad', 'last')
      }
      list.style.removeProperty('direction')
      expect(getComputedStyle(list).direction).toBe('rtl')
      await key('ArrowLeft', 'first')
    })
  })

  describe('Card', () => {
    it('renders with header, body, and footer', async () => {
      await act(async () => {
        root.render(
          <Card
            header={<h3>Card Title</h3>}
            footer={<span>Card Footer</span>}
          >
            <p>Card Body</p>
          </Card>,
        )
      })
      expect(host.querySelector('.ds-card-header')?.textContent).toBe('Card Title')
      expect(host.querySelector('.ds-card-body')?.textContent).toBe('Card Body')
      expect(host.querySelector('.ds-card-footer')?.textContent).toBe('Card Footer')
    })
  })

  describe('Tooltip', () => {
    it('reveals tooltip on focus and hides on blur', async () => {
      await act(async () => {
        root.render(
          <Tooltip content="Helpful information" position="top">
            <button type="button">Focus me</button>
          </Tooltip>,
        )
      })
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()

      const button = host.querySelector('button')!
      // happy-dom does not lay out elements. This unit only supplies a valid
      // rect; native focus/blur and actual browser viewport-scroll regression
      // remain separately required, not inferred from this simulated layout.
      vi.spyOn(button,'getBoundingClientRect').mockReturnValue(new DOMRect(100,100,120,44))
      await act(async () => {
        button.focus()
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      })
      expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe('Helpful information')

      await act(async () => {
        button.blur()
      })
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    })
    it('never publishes a stale focus tooltip after native focus leaves',async()=>{
      await act(async()=>root.render(<><Tooltip content="Transient hint"><button>Focus hint</button></Tooltip><button>Other target</button></>))
      const [button,other]=host.querySelectorAll<HTMLButtonElement>('button')
      expect(button&&other).toBeTruthy()
      if(!button||!other)throw new Error('Tooltip fixture did not mount')
      vi.spyOn(button,'getBoundingClientRect').mockReturnValue(new DOMRect(100,100,120,44))
      await act(async()=>{
        button.focus();other.focus()
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      })
      expect(document.activeElement).toBe(other)
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    })
  })
})

// Parent state changes can legitimately create a new callback identity. The
// open drawer's focus owner is the open transition, not the callback render.
it('keeps drawer child focus on callback changes and restores exact opener only on close',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host),closes=vi.fn()
  const view=(open:boolean,revision:number)=>act(()=>root.render(<><button id="drawerOpener">Open drawer</button><Drawer title="Owner drawer" open={open} onClose={()=>closes(revision)}>
    <input aria-label="Drawer input" value={String(revision)} readOnly/>
  </Drawer></>))
  try{
    view(false,0);const opener=host.querySelector<HTMLButtonElement>('#drawerOpener')!;opener.focus()
    view(true,1);const input=document.querySelector<HTMLInputElement>('[role=dialog][aria-label="Owner drawer"] input')!;input.focus()
    view(true,2);expect(document.activeElement).toBe(input);expect(input.value).toBe('2')
    act(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
    expect(closes).toHaveBeenCalledExactlyOnceWith(2)
    view(false,3);expect(document.activeElement).toBe(opener)
  }finally{act(()=>root.unmount());host.remove()}
})
