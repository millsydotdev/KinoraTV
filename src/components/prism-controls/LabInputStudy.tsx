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
        startAdornment={<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5"><path d="M2 6L8.91302 9.91697C11.4616 11.361 12.5384 11.361 15.087 9.91697L22 6" /><path d="M2.01577 13.4756C2.08114 16.5412 2.11383 18.0739 3.24496 19.2094C4.37608 20.3448 5.95033 20.3843 9.09883 20.4634C11.0393 20.5122 12.9607 20.5122 14.9012 20.4634C18.0497 20.3843 19.6239 20.3448 20.7551 19.2094C21.8862 18.0739 21.9189 16.5412 21.9842 13.4756C22.0053 12.4899 22.0053 11.5101 21.9842 10.5244C21.9189 7.45886 21.8862 5.92609 20.7551 4.79066C19.6239 3.65523 18.0497 3.61568 14.9012 3.53657C12.9607 3.48781 11.0393 3.48781 9.09882 3.53656C5.95033 3.61566 4.37608 3.65521 3.24495 4.79065C2.11382 5.92608 2.08114 7.45885 2.01576 10.5244C1.99474 11.5101 1.99475 12.4899 2.01577 13.4756Z" /></svg>}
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
