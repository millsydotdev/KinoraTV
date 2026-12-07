import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { MaterialLab } from './MaterialLab'

describe('MaterialLab', () => {
  it('renders all registered presets and the production component sample without saving preferences', () => {
    const html = renderToStaticMarkup(<MemoryRouter><StoreProvider><MaterialLab /></StoreProvider></MemoryRouter>)
    expect(html.match(/data-lab-preset=/g)).toHaveLength(13)
    expect(html).toContain('data-lab-preset="spatial-baseline"')
    expect(html).toContain('data-lab-variant="candidate"')
    expect(html).toContain('Controlled Spatial Glass comparison')
    expect(html).toContain('Surface thickness')
    expect(html).toContain('Edge curvature')
    expect(html).toContain('Directional light')
    expect(html).toContain('Owned artwork')
    expect(html).toContain('Warm glass room')
    expect(html).toContain('Blue hour glass room')
    expect(html).toContain('material-lab-assets/harbour-lights.jpg')
    expect(html).toContain('Harbour Lights demonstration artwork')
    expect(html).toContain('material-lab-environment is-amber-room')
    expect(html.toLowerCase()).toContain('requested and effective')
    expect(html).toContain('production components')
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
})
