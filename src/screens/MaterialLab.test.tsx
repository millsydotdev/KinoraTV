import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { MaterialLab } from './MaterialLab'

describe('MaterialLab', () => {
  it('renders all registered presets and the production component sample without saving preferences', () => {
    const html = renderToStaticMarkup(<MemoryRouter><StoreProvider><MaterialLab /></StoreProvider></MemoryRouter>)
    expect(html.match(/data-lab-preset=/g)).toHaveLength(11)
    expect(html.toLowerCase()).toContain('requested and effective')
    expect(html).toContain('production design system')
    expect(html).toContain('do not alter saved appearance preferences')
    expect(html).toContain('Preview layers')
    expect(html).toContain('data-lab-layer-backdrop="on"')
    expect(html).toContain('data-lab-layer-highlight="on"')
    expect(html).toContain('data-lab-layer-reflection="on"')
    expect(html).toContain('data-lab-layer-shadow="on"')
  })
})
