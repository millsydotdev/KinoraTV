import { forwardRef, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react'
import { Input, type InputProps } from '../design-system/Input'
import { useReferenceControlPolicy } from './ReferenceControlBend'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import { useInputOpticalRole,type InputRoleLease } from './referenceInputMaterial'
import './PrismReferenceInput.css'

const INPUT_SHAKE_EASE = 'cubic-bezier(.42,0,1,1)'

export const referenceInputSizes = {
  small: { height: 32, padding: 12, icon: 14, font: 13 },
  medium: { height: 40, padding: 16, icon: 16, font: 14 },
  large: { height: 48, padding: 18, icon: 18, font: 16 },
} as const

export interface PrismReferenceInputProps extends InputProps {
  referenceStudy?: boolean
  material?: 'clear' | 'tinted'
  optical?: boolean
  /** Exact currently painted, caller-owned backdrop; never capture arbitrary DOM. */
  scene?: PrismOpticalScene | null
}

type Box = { left: number; top: number; width: number; height: number }
export type ReferenceInputFaces = { body: Box | null; drop: Box | null; tail: Box | null }
const NO_FACES: ReferenceInputFaces = { body: null, drop: null, tail: null }
const validBox = (box: Box) => [box.left,box.top,box.width,box.height].every(Number.isFinite) && box.width > 0 && box.height > 0

/** Locate the actual native Clear target, including when password/end actions
 * follow it. No synthetic action or assumed outer-edge location. */
export function referenceInputFaces(shell: Box, container: Box, clear: Box | null, height: number, rtl: boolean): ReferenceInputFaces {
  if (!validBox(shell) || !validBox(container) || !Number.isFinite(height) || height <= 0 || container.width < 2) return NO_FACES
  const left = container.left - shell.left, right = left + container.width
  const top = container.top - shell.top + (container.height - height) / 2
  const bodyBox = (start: number, end: number): Box | null => end - start >= 2 ? { left: start, top, width: end - start, height } : null
  const full = { body: bodyBox(left,right), drop: null, tail: null }
  if (!clear || !validBox(clear) || clear.width < height || clear.height < height) return full
  // The visual droplet aligns to the actual button's inline end, leaving the
  // compact 32/40px face inside its separately larger native 44px target.
  const dropLeft = (rtl ? clear.left : clear.left + clear.width - height) - shell.left
  const dropRight = dropLeft + height
  const dropTop = clear.top - shell.top + (clear.height - height) / 2
  if (dropLeft < left - .25 || dropRight > right + .25 || !Number.isFinite(dropTop)) return full
  const gap = height * .25
  const trailing = rtl ? dropLeft - left : right - dropRight
  // End/password adornments after a middle Clear retain their own glass
  // backing, separated from the droplet (ordinary end Clear retreats 1.25h).
  const body = rtl ? bodyBox(dropRight + gap,right) : bodyBox(left,dropLeft - gap)
  if (!body) return full
  return {
    body,
    drop: { left: dropLeft, top: dropTop, width: height, height },
    tail: trailing >= gap + 2 ? rtl ? bodyBox(left,dropLeft - gap) : bodyBox(dropRight + gap,right) : null,
  }
}

function useReferenceInputFaces(shell: RefObject<HTMLDivElement | null>, height: number) {
  const [faces,setFaces] = useState(NO_FACES)
  useLayoutEffect(() => {
    const host = shell.current, container = host?.querySelector<HTMLElement>('.ds-input-container')
    if (!host || !container || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') {
      setFaces(NO_FACES); return
    }
    let retired = false, clear: HTMLButtonElement | null = null
    const update = () => {
      if (retired || !host.isConnected || !container.isConnected) return
      const button = container.querySelector<HTMLButtonElement>('button.ds-input-clear-target:not(:disabled)')
      if (button !== clear) {
        if (clear) resize.unobserve(clear)
        clear = button
        if (clear) resize.observe(clear)
      }
      const field=container.querySelector<HTMLInputElement>('.ds-input')
      const line=field?Number.parseFloat(getComputedStyle(field).lineHeight):NaN
      const measuredFace=Math.max(height,Number.isFinite(line)?line+8:height)
      const next = referenceInputFaces(host.getBoundingClientRect(),container.getBoundingClientRect(),
        clear?.getBoundingClientRect() ?? null,measuredFace,getComputedStyle(container).direction === 'rtl')
      setFaces(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
    }
    const resize = new ResizeObserver(update)
    resize.observe(host);resize.observe(container)
    const children = new MutationObserver(update)
    children.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['class','style','disabled','dir'] })
    const ancestry = new MutationObserver(update)
    for (let node: HTMLElement | null = host; node; node = node.parentElement) ancestry.observe(node, { attributes: true, attributeFilter: ['dir','class','style','data-theme','data-prism-appearance-choice'] })
    window.addEventListener('resize',update);update()
    return () => { retired=true;resize.disconnect();children.disconnect();ancestry.disconnect();window.removeEventListener('resize',update) }
  }, [shell,height])
  return faces
}

function ReferenceInputPlane({ box, kind, shell, scene, role }: { box: Box | null; kind: 'body'|'drop'|'tail'; shell:RefObject<HTMLDivElement|null>; scene:PrismOpticalScene|null; role:InputRoleLease|null }) {
  const face=useRef<HTMLSpanElement>(null)
  const leased=useMemo(()=>{
    if(!box||!role||!scene||typeof AbortSignal.any!=='function')return null
    const signal=AbortSignal.any([role.signal,scene.signal])
    return {...scene,signal,isCurrent:()=>{
      const host=shell.current,node=face.current
      if(signal.aborted||!host||!node||node.parentElement!==host||!node.isConnected||!role.isCurrent()||!scene.isCurrent())return false
      const actual=node.getBoundingClientRect(),owner=host.getBoundingClientRect()
      return [actual.left,actual.top,actual.width,actual.height].every(Number.isFinite)&&actual.width>0&&actual.height>0&&
        Math.abs(actual.left-owner.left-box.left)<=.25&&Math.abs(actual.top-owner.top-box.top)<=.25&&
        Math.abs(actual.width-box.width)<=.25&&Math.abs(actual.height-box.height)<=.25
    }}
  },[box,role,scene,shell])
  return <span ref={face} className="kp-reference-input-plane" data-reference-face={kind}
    data-reference-optical={leased?'scene-requested':'fallback'} style={{...box} as CSSProperties} hidden={!box} aria-hidden="true">
    {leased&&role&&box&&<PrismOpticalSurface scene={leased} radius={box.height/2} {...role.settings} className="kp-reference-input-canvas"/>}
  </span>
}

// Only the field's own padding and decorative adornments extend its focus
// target. Native buttons, labels and interactive slots keep their own events.
function focusInputSurface(event: MouseEvent<HTMLDivElement>) {
  const { currentTarget: host, target } = event
  if (event.defaultPrevented || event.button !== 0 || !(target instanceof Element) || !host.isConnected) return
  const container = host.querySelector(':scope > .kp-reference-input > .ds-input-container')
  if (!container || !container.contains(target)) return
  if (target !== container) {
    const decoration = target.closest('.ds-input-icon, .ds-input-adornment, span.ds-input-clear-target')
    if (decoration?.parentElement !== container) return
    for (let node: Element | null = target; node && node !== container; node = node.parentElement) {
      if (node.matches('a,button,input,label,textarea,select,summary,[tabindex],[contenteditable],[role]:not([role="img"]):not([role="presentation"]):not([role="none"])')) return
    }
  }
  const field = container.querySelector<HTMLInputElement>(':scope > input.ds-input')
  if (!field || field.matches(':disabled') || field.closest('[inert],[hidden],[aria-disabled="true"]')) return
  field.focus({ preventScroll: true })
}

/** Independent glass presentation; native Input owns clear/reset/ref/form
 * and all value semantics. Decorative planes never intercept input. */
export const PrismReferenceInput = forwardRef<HTMLInputElement, PrismReferenceInputProps>(function PrismReferenceInput({
  size = 'medium', clearable = true, referenceStudy = false, material = 'clear', optical = true, scene = null,
  className = '', error, onInvalid, ...props
}, ref) {
  const shell = useRef<HTMLDivElement>(null)
  const [invalidRevision, setInvalidRevision] = useState(0)
  const observed = useRef<{ error?: string; revision: number }>({ revision: 0 })
  const s = referenceInputSizes[size]
  const policy = useReferenceControlPolicy(shell)
  const faces = useReferenceInputFaces(shell,s.height)
  const role=useInputOpticalRole(shell,referenceStudy&&optical&&material==='clear'&&policy.backdrop)
  const stock=!!role&&!role.signal.aborted
  const eligible=stock&&!!scene
  const backdrop=stock&&policy.backdrop
  useLayoutEffect(() => {
    const field = shell.current
    const repeated = invalidRevision !== observed.current.revision
    const changed = Boolean(error && error !== observed.current.error)
    observed.current = { error, revision: invalidRevision }
    if (!field || (!repeated && !changed) || !policy.motion || typeof field.animate !== 'function') return
    const active: Animation[] = []
    active.push(field.animate([
      { transform: 'translateX(0px)', easing: INPUT_SHAKE_EASE }, { transform: 'translateX(-2px)', easing: INPUT_SHAKE_EASE },
      { transform: 'translateX(2px)', easing: INPUT_SHAKE_EASE }, { transform: 'translateX(-2px)', easing: INPUT_SHAKE_EASE },
      { transform: 'translateX(2px)', easing: INPUT_SHAKE_EASE }, { transform: 'translateX(0px)', easing: INPUT_SHAKE_EASE },
    ], { duration: 200 }))
    const pill = field.querySelector<HTMLElement>('.ds-field-error')
    // The native validation message remains visually readable while invalid.
    // A transient decorative presentation may leave; this semantic alert may not.
    if (pill) active.push(pill.animate([
      { opacity: 1, transform: 'translateY(20px) scale(.9)', filter: 'blur(2px)', offset: 0 },
      { opacity: 1, transform: 'translateY(-1px) scale(1.02)', filter: 'blur(0px)', offset: .72 },
      { opacity: 1, transform: 'translateY(0) scale(1)', filter: 'none', offset: 1 },
    ], { duration: 300, fill: 'none', easing: 'ease-out' }))
    // A live reduced-motion/contrast change retires owned WAAPI animations
    // and restores the persistent native Input error description.
    return () => active.forEach(animation => animation.cancel())
  }, [error, invalidRevision, policy.motion])
  const style = {
    '--kp-ref-input-face': s.height + 'px', '--kp-ref-input-pad': s.padding + 'px',
    '--kp-ref-input-icon': s.icon + 'px', '--kp-ref-input-font': s.font + 'px',
    '--kp-ref-fallback-filter': backdrop ? policy.fallbackFilter : 'none',
  } as CSSProperties
  return <div ref={shell} onClick={focusInputSurface} className={'kp-reference-input-shell ' + className} style={style}
    data-reference-study={referenceStudy || undefined} data-reference-stock-role={stock||undefined} data-reference-material={material}
    data-reference-neutral-focus={(eligible && role?.neutralFocus) || undefined}
    data-reference-geometry-ready={Boolean(faces.body || faces.drop)} data-reference-drop-ready={Boolean(faces.drop)}
    data-reference-optical={eligible ? 'eligible' : 'fallback'} data-reference-backdrop={backdrop ? 'enabled' : 'off'}
    data-reference-motion={policy.motion ? 'enabled' : 'off'}>
    <ReferenceInputPlane box={faces.body} kind="body" shell={shell} scene={scene} role={eligible?role:null} />
    <ReferenceInputPlane box={faces.tail} kind="tail" shell={shell} scene={scene} role={eligible?role:null} />
    <ReferenceInputPlane box={faces.drop} kind="drop" shell={shell} scene={scene} role={eligible?role:null} />
    <Input {...props} size={size} clearable={clearable} ref={ref} error={error} className="kp-reference-input"
      onInvalid={event => { onInvalid?.(event); setInvalidRevision(revision => revision + 1) }} />
  </div>
})
