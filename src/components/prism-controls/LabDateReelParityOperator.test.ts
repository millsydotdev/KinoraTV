import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const local = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

test('Date Reel operator is pinned and registers first-party optical buttons on its owned scene', () => {
  const route = local('./LabParityBenchmark.tsx')
  const fixture = local('./LabDateReelParityFixture.tsx')
  expect(route).toContain("specimen === 'glass-date-reel-basic'")
  expect(route).toContain("data-parity-reference={basicCard || widgetsCard || buttonProps || dateReel || slideToConfirm ? '38ed8b9b2792e80cc6878230f395318a9c1d4d61'")
  expect(route).toContain("data-parity-component-family={slideToConfirm ? 'slide-to-confirm' : dateReel ? 'date-reel' : undefined}")
  expect(route).toContain("data-parity-scene-source={dateReel || slideToConfirm ? 'owned-solid-reference-page-background' : undefined}")
  expect(route).toContain('dateReel ? params.get(\'fallback\') === \'1\' ? "fallback-diagnostic-no-optics" : "source-operator-candidate"')
  expect(route).toContain('<LabDateReelParityFixture optical={{ ...optical, role: \'content\' }}')
  expect(fixture).toContain('optical={buttonOptical([249,115,22])}')
  expect(fixture).toContain('optical={buttonOptical()}')
  expect(fixture).toContain('optical={buttonOptical([147,51,234])}')
  expect(fixture).toContain('data-reference-material="tinted" data-candidate-material="clear-tint-approximation"')
  expect(fixture).toContain('data-reference-material="liquid" data-candidate-material="clear-surface-candidate"')
  expect(fixture).not.toContain('data-optical-ready=')
})

test('live event state, local date actions, and system fallback remain observable', () => {
  const route = local('./LabParityBenchmark.tsx')
  const fixture = local('./LabDateReelParityFixture.tsx')
  const css = local('./LabDateReelParityFixture.css')
  expect(route).toContain('setDateReelState(value); setActions(count => count + 1)')
  expect(route).toContain('fallback-diagnostic-no-optics')
  expect(fixture).toContain('minuteStep={5}')
  expect(fixture).toContain('data-current-value={value ?? \'\'}')
  expect(css).toContain('@media (forced-colors: active)')
  expect(css).toContain('background: ButtonFace')
  expect(css).toContain('color: ButtonText')
  expect(css).toContain("[data-parity-component-family='date-reel'] .kp-parity-specimen")
  expect(css).toContain('.kp-date-reel-stock .kr-reel')
  expect(css).toContain('width: fit-content')
  expect(css).toContain('max-width: 100%')
})
