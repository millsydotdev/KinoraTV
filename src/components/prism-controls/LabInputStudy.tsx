import { useState } from 'react'
import { PrismButton, PrismCard } from './PrismControls'
import type { PrismSceneOptions } from './PrismSceneDecoration'
import { PrismReferenceInput } from './PrismReferenceInput'
import {useLabInputScene} from './labInputScene'
import './LabReferenceInputStudy.css'

/** Actual first-party Input in a native local-only form. This mirrors the
 * official documentation hero's semantic scenario, not its markup or optics. */
export function LabInputStudy({ heroActionOptical }: { heroActionOptical?: PrismSceneOptions } = {}) {
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState('')
  const owned=useLabInputScene()
  const scene=heroActionOptical?.scene??owned.scene
  const light=heroActionOptical?.light??(document.documentElement.dataset.theme==='light'?'light':'dark')
  // The fixture owner supplies a real admitted scene; absence is an honest
  // native tinted geometry fallback. Never invent a scene or borrow another
  // family's benchmark/coarse admission gate.
  const actionOptical: PrismSceneOptions = { ...heroActionOptical, scene,
    material: 'hybrid', role: 'content', radius: 24, light, benchmarkFixture: false, benchmarkCoarse: false,
    tint: heroActionOptical?.tint ?? (light === 'dark' ? [10,132,255] : [0,122,255]), tintAmount: heroActionOptical?.tintAmount ?? .8 }
  return <PrismCard data-sample="input-native-form">
    <h2>Native input and validation</h2>
    <div ref={owned.stage} className="kp-reference-input-stage">
    <canvas ref={owned.canvas} className="kp-reference-input-grid" aria-hidden="true"/>
    <form ref={owned.form} aria-label="Local email sample" className="kp-reference-email-form" data-reference-hero="true" onSubmit={event => {
      event.preventDefault()
      setSubmitted(String(new FormData(event.currentTarget).get('email') ?? ''))
      setError('')
    }}>
      <PrismReferenceInput referenceStudy scene={scene} clearable={false} label="Email" size="large" type="email" name="email" required autoComplete="email"
        startAdornment={<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></svg>}
        placeholder="you@example.com" error={error || undefined}
        onInvalid={event => setError(event.currentTarget.validity.valueMissing
          ? 'Enter your email address.' : 'Enter a valid email address.')}
        onInput={() => { setError(''); setSubmitted('') }} />
      <PrismButton type="submit" size="large" variant="accent" optical={actionOptical} className="kp-reference-hero-action">{submitted ? 'Subscribed' : 'Subscribe'}</PrismButton>
      <output aria-label="Local confirmed submission">{submitted}</output>
    </form>
    <div data-sample="input-native-clear" style={{ marginBlockStart: '1rem' }}>
      <PrismReferenceInput referenceStudy scene={scene} label="Collection name" size="large" clearable placeholder="Collection name" />
    </div>
    </div>
  </PrismCard>
}
