import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { defaultSpatialMaterial } from '../lib/material'
import { MaterialLab, parseMaterialLabImport } from './MaterialLab'

describe('MaterialLab', () => {
  it('renders all registered presets and the production component sample without saving preferences', () => {
    const html = renderToStaticMarkup(<MemoryRouter><StoreProvider><MaterialLab /></StoreProvider></MemoryRouter>)
    expect(html.match(/data-lab-preset=/g)).toHaveLength(14)
    expect(html).toContain('data-lab-preset="spatial-baseline"')
    expect(html).toContain('data-lab-variant="candidate"')
    expect(html).toContain('data-lab-preset="liquid-baseline"')
    expect(html).toContain('data-lab-preset="liquid-candidate"')
    expect(html).toContain('data-lab-preset="classic"')
    expect(html).toContain('Controlled Spatial Glass comparison')
    expect(html).toContain('Surface thickness')
    expect(html).toContain('Edge curvature')
    expect(html).toContain('Directional light')
    expect(html).toContain('Owned artwork')
    expect(html).toContain('Warm glass room')
    expect(html).toContain('Blue hour glass room')
    expect(html).toContain('Overlapping glass layers')
    expect(html).toContain('Moving video (silent local sample)')
    expect(html).toContain('Theme accent shifted Harbour Lights demonstration artwork')
    expect(html).toContain('material-lab-assets/harbour-lights.jpg')
    expect(html).toContain('Harbour Lights demonstration artwork')
    expect(html).toContain('material-lab-environment is-amber-room')
    expect(html.toLowerCase()).toContain('requested and effective')
    expect(html).toContain('production components')
    expect(html).toContain('Media &amp; player')
    expect(html).toContain('Start Appearance tour')
    expect(html).toContain('Export scenario')
    expect(html).toContain('Import scenario')
    expect(html).toContain('data-lab-scenario="amber-room-spatial-full"')
    expect(html).toContain('data-material-surface="popover"')
    expect(html).toContain('role="switch"')
    expect(html).toContain('type="range"')
    expect(html).toContain('role="tablist"')
    expect(html).toContain('ds-tabs-segmented')
    expect(html).toContain('role="combobox"')
    expect(html).toContain('Sample popover surface')
    expect(html).toContain('Toggle resolver constraints')
    expect(html).toContain('Directional highlight')
    expect(html).toContain('Highlight strength')
    expect(html).toContain('Open sample dialog')
    expect(html).toContain('Open sample menu')
    expect(html).toContain('do not alter saved appearance preferences')
    expect(html).toContain('Preview layers')
    expect(html).toContain('data-lab-layer-backdrop="on"')
    expect(html).toContain('data-lab-layer-highlight="on"')
    expect(html).toContain('data-lab-layer-reflection="on"')
    expect(html).toContain('data-lab-layer-shadow="on"')
  })

  it('imports legacy material config and validates reproducible Lab scenarios', () => {
    expect(parseMaterialLabImport(defaultSpatialMaterial)).toMatchObject({
      kind: 'config',
      config: { preset: 'spatial' },
    })

    const scenario = {
      format: 'kinora-material-lab',
      version: 1,
      material: defaultSpatialMaterial,
      environment: 'texture',
      motion: false,
      selectedPreset: 'liquid',
      showConstraints: true,
      layers: { fill: true, backdrop: false, edge: true, highlight: true, reflection: false, shadow: true },
      labOptics: { thickness: 2, curvature: 18, lightAngle: 165, shadowSoftness: 32 },
      artTone: 'warn',
      componentLevel: 42,
      componentEnabled: true,
      componentMode: 'solid',
      componentPopover: 'dialog',
      componentTab: 'media',
    }
    expect(parseMaterialLabImport(scenario)).toMatchObject({
      kind: 'scenario',
      state: { environment: 'texture', selectedPreset: 'liquid', componentPopover: 'dialog', componentTab: 'media' },
    })
    expect(parseMaterialLabImport({ ...scenario, environment: 'video', motion: true })).toMatchObject({ kind: 'scenario', state: { environment: 'video', motion: true } })
    expect(parseMaterialLabImport({ ...scenario, environment: 'https://example.org/remote-image' })).toBeNull()
    expect(parseMaterialLabImport({ ...scenario, version: 2 })).toBeNull()
    expect(parseMaterialLabImport({ material: defaultSpatialMaterial, format: 'kinora-material-lab', version: 1 })).toBeNull()
  })
})
