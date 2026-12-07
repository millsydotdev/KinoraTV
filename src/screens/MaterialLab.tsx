import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { PageHeader } from '../components/PageHeader'
import { Button, Card, Checkbox, DropdownSelect, Input, Modal, RadioGroup, SliderControl, SwitchControl, Tabs, Tooltip } from '../components/design-system'
import { ContextMenu, type ContextMenuItem } from '../components/design-system/ContextMenu'
import { MATERIAL_PRESETS, defaultSpatialMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial, sanitizeMaterial, type MaterialConfig, type MaterialPreset, type MaterialProperty } from '../lib/material'
import { useStore } from '../state/store'
import harbourLightsArtwork from './material-lab-assets/harbour-lights.jpg'
import './MaterialLab.css'

const environments = [
  ['graphite', 'Graphite'],
  ['mineral', 'Mineral'],
  ['smoked', 'Smoked'],
  ['warm', 'Warm cinema'],
  ['cool', 'Cool cinema'],
  ['light', 'Light'],
  ['oled', 'OLED'],
  ['detail', 'Artwork detail'],
  ['texture', 'Fine texture'],
  ['highlights', 'Bright highlights'],
  ['gradient', 'Dark gradient'],
  ['artwork', 'Owned artwork'],
  ['amber-room', 'Warm glass room'],
  ['blue-hour-room', 'Blue hour glass room'],
] as const

const opticalControls: { key: MaterialProperty; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'opacity', label: 'Fill opacity', min: 35, max: 100, step: 1, unit: '%' },
  { key: 'blur', label: 'Backdrop blur', min: 0, max: 32, step: 1, unit: 'px' },
  { key: 'saturation', label: 'Backdrop saturation', min: 75, max: 130, step: 1, unit: '%' },
  { key: 'tint', label: 'Tint', min: 0, max: 50, step: 1, unit: '%' },
  { key: 'edge', label: 'Edge light', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'highlight', label: 'Highlight', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'reflection', label: 'Reflection cue', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'shadow', label: 'Shadow', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'elevation', label: 'Elevation', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'ambient', label: 'Ambient light', min: 0, max: 100, step: 1, unit: '%' },
]
const previewLayers = ['fill', 'backdrop', 'edge', 'highlight', 'reflection', 'shadow'] as const
type PreviewLayer = (typeof previewLayers)[number]
const labOpticalControls = [
  ['thickness', 'Surface thickness', 1, 6, 1, 'px'],
  ['curvature', 'Edge curvature', 8, 32, 1, 'px'],
  ['lightAngle', 'Directional light', 0, 345, 15, '°'],
] as const
type LabOpticalControl = (typeof labOpticalControls)[number][0]

function previewConfig(preset: MaterialPreset, config: MaterialConfig): MaterialConfig {
  return { ...config, preset, values: { ...materialPresetValues(preset), tier: config.values.tier }, surfaces: {} }
}

export function MaterialLab() {
  const { prefs } = useStore()
  const [config, setConfig] = useState<MaterialConfig>(() => structuredClone(defaultSpatialMaterial))
  const [environment, setEnvironment] = useState<(typeof environments)[number][0]>('amber-room')
  const [motion, setMotion] = useState(true)
  const [selectedPreset, setSelectedPreset] = useState<MaterialPreset>('spatial')
  const [filter, setFilter] = useState('')
  const [showConstraints, setShowConstraints] = useState(true)
  const [layers, setLayers] = useState<Record<PreviewLayer, boolean>>({ fill: true, backdrop: true, edge: true, highlight: true, reflection: true, shadow: true })
  const [labOptics, setLabOptics] = useState<Record<LabOpticalControl, number>>({ thickness: 1, curvature: 16, lightAngle: 150 })
  const [artTone, setArtTone] = useState<'accent' | 'ok' | 'warn' | 'bad'>('accent')
  const [systemEnvironment, setSystemEnvironment] = useState(() => readMaterialEnvironment(prefs.reduceTransparency))
  const [importMessage, setImportMessage] = useState('')
  const [componentLevel, setComponentLevel] = useState(64)
  const [componentEnabled, setComponentEnabled] = useState(true)
  const [componentMode, setComponentMode] = useState('spatial')
  const [componentPopover, setComponentPopover] = useState('popover')
  const [componentTab, setComponentTab] = useState('surfaces')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const queries = ['(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)']
    const media = queries.map((query) => window.matchMedia?.(query)).filter((item): item is MediaQueryList => Boolean(item))
    const update = () => setSystemEnvironment(readMaterialEnvironment(prefs.reduceTransparency))
    media.forEach((item) => item.addEventListener?.('change', update))
    update()
    return () => media.forEach((item) => item.removeEventListener?.('change', update))
  }, [prefs.reduceTransparency])
  const resolved = useMemo(() => resolveMaterial(config, systemEnvironment), [config, systemEnvironment])
  const updateValue = (key: MaterialProperty, value: number) => setConfig((current) => ({ ...current, values: { ...current.values, [key]: value } }))
  const resetPreview = () => {
    setConfig(structuredClone(defaultSpatialMaterial))
    setEnvironment('amber-room')
    setMotion(true)
    setSelectedPreset('spatial')
    setFilter('')
    setShowConstraints(true)
    setImportMessage('')
    setLayers({ fill: true, backdrop: true, edge: true, highlight: true, reflection: true, shadow: true })
    setLabOptics({ thickness: 1, curvature: 16, lightAngle: 150 })
    setArtTone('accent')
    setComponentLevel(64)
    setComponentEnabled(true)
    setComponentMode('spatial')
    setComponentPopover('popover')
    setComponentTab('surfaces')
    setDialogOpen(false)
    setContextMenu(null)
  }
  const exportConfig = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'kinora-material-preview.json'
    link.click()
    URL.revokeObjectURL(url)
    setImportMessage('Validated preview configuration exported.')
  }
  const importConfig = async (file?: File) => {
    if (!file) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Choose a material configuration object.')
      setConfig(sanitizeMaterial(parsed))
      setImportMessage('Configuration validated and loaded for this preview only.')
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : 'Configuration could not be read.')
    }
  }
  const renderSample = (id: string, preset: MaterialPreset, label: string, opticalCandidate = false, comparison = false) => {
    const candidate = previewConfig(preset, config)
    if (opticalCandidate) candidate.values = {
      ...candidate.values,
      edge: Math.min(1, candidate.values.edge + 0.12),
      highlight: Math.min(1, candidate.values.highlight + 0.18),
    }
    const result = resolveMaterial(candidate, systemEnvironment)
    const surface = result.surfaces.popover
    return <Card key={id} className={`material-lab-sample${opticalCandidate ? ' is-optical-candidate' : ''}${!comparison && selectedPreset === preset ? ' is-selected' : ''}`} style={result.tokens as CSSProperties} data-material-surface="popover" data-lab-preset={id} data-lab-variant={opticalCandidate ? 'candidate' : 'baseline'} data-lab-state={comparison ? 'resting' : undefined}>
      {opticalCandidate && <span className="material-lab-directional-light" aria-hidden="true" />}
      <div className="material-lab-sample-top"><span>{label}</span><span className="material-lab-index">{surface.role} · {surface.effective.tier}</span></div>
      <div className="material-lab-art" role="img" aria-label="Harbour Lights demonstration artwork">
        <img src={harbourLightsArtwork} alt="" />
      </div>
      <div className="material-lab-caption material-surface" data-material-surface="mediaCard">
        <strong>Harbour Lights</strong><span>Fictional demonstration title</span>
      </div>
      <div className="material-lab-controls-row">
        {comparison ? <Button variant="secondary" size="small" disabled>{opticalCandidate ? 'Candidate preview' : 'Baseline reference'}</Button> : <Button variant={selectedPreset === preset ? 'primary' : 'secondary'} size="small" aria-pressed={selectedPreset === preset} onClick={() => setSelectedPreset(preset)}>{selectedPreset === preset ? 'Selected' : 'Select preset'}</Button>}
      </div>
    </Card>
  }

  return <div className="page material-lab-page">
    <PageHeader title="Material Lab" />
    <section className="material-lab-intro" aria-labelledby="material-lab-title">
      <div>
        <p className="material-lab-kicker">SPATIAL GLASS / COMPOSITION STUDY</p>
        <h2 id="material-lab-title">Compare the same surface in different light</h2>
        <p>Use the production material resolver and design-system components. Preview values stay local to this screen, do not alter saved appearance preferences, and respect this browser's accessibility and rendering limits.</p>
      </div>
      <Button variant="secondary" onClick={resetPreview}>Reset preview</Button>
    </section>

    <section className="material-lab-controls" aria-label="Material Lab controls">
      <Input label="Filter presets" placeholder="Search materials" value={filter} onChange={(event) => setFilter(event.target.value)} />
      <label className="material-lab-select">Test environment
        <select value={environment} onChange={(event) => setEnvironment(event.target.value as typeof environment)}>
          {environments.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="material-lab-select">Rendering tier
        <select value={config.values.tier} onChange={(event) => setConfig((current) => ({ ...current, values: { ...current.values, tier: event.target.value as MaterialConfig['values']['tier'] } }))}>
          <option value="full">Full</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid</option>
        </select>
      </label>
      <Button variant={motion ? 'primary' : 'secondary'} aria-pressed={motion} onClick={() => setMotion((value) => !value)}>{motion ? 'Pause environment motion' : 'Resume environment motion'}</Button>
      <Button variant="secondary" onClick={exportConfig}>Export config</Button>
      <label className="material-lab-import">Import config<input type="file" accept="application/json,.json" onChange={(event) => void importConfig(event.currentTarget.files?.[0])} /></label>
      <label className="material-lab-select">Artwork color
        <select value={artTone} onChange={(event) => setArtTone(event.target.value as typeof artTone)}>
          <option value="accent">Theme accent</option><option value="ok">Success</option><option value="warn">Warning</option><option value="bad">Alert</option>
        </select>
      </label>
    </section>
    {importMessage && <p className="material-lab-message" role="status">{importMessage}</p>}

    <fieldset className="material-lab-optics">
      <legend>Lab-only optical geometry</legend>
      {labOpticalControls.map(([key, label, min, max, step, unit]) => <label key={key} className="material-lab-range">
        <span>{label}</span><input type="range" min={min} max={max} step={step} value={labOptics[key]} onChange={(event) => setLabOptics((current) => ({ ...current, [key]: Number(event.target.value) }))} />
        <output>{labOptics[key]}{unit}</output>
      </label>)}
    </fieldset>

    <fieldset className="material-lab-layers">
      <legend>Preview layers</legend>
      {previewLayers.map((layer) => <Checkbox key={layer} checked={layers[layer]} label={{ fill: 'Surface fill', backdrop: 'Backdrop sampling', edge: 'Edge definition', highlight: 'Highlight', reflection: 'Reflection cue', shadow: 'Contact shadow' }[layer]} onChange={(event) => setLayers((current) => ({ ...current, [layer]: event.target.checked }))} />)}
    </fieldset>

    <section className={`material-lab-environment is-${environment}${motion ? ' is-moving' : ''}`} data-art-tone={artTone} aria-label={`${environments.find(([id]) => id === environment)?.[1]} material environment`}>
      <div className="material-lab-backdrop" aria-hidden="true" />
      <div className="material-lab-card-grid" style={{ '--material-border-width': `${labOptics.thickness}px`, '--lab-curvature': `${labOptics.curvature}px`, '--lab-light-angle': `${labOptics.lightAngle}deg` } as CSSProperties} {...Object.fromEntries(previewLayers.map((layer) => [`data-lab-layer-${layer}`, layers[layer] ? 'on' : 'off']))}>
        <div className="material-lab-compare-heading"><h3>Controlled Spatial Glass comparison</h3><p>Same role, artwork, title and geometry. The candidate adds edge and highlight strength through the production resolver plus a directional light cue.</p></div>
        {renderSample('spatial-baseline', 'spatial', 'Spatial Glass baseline', false, true)}
        {renderSample('spatial-optical-candidate', 'spatial', 'Spatial directional-light candidate', true, true)}
        {(Object.keys(MATERIAL_PRESETS) as MaterialPreset[]).map((preset) => {
          if (!MATERIAL_PRESETS[preset].label.toLowerCase().includes(filter.trim().toLowerCase())) return null
          return renderSample(preset, preset, MATERIAL_PRESETS[preset].label)
        })}
        {!Object.keys(MATERIAL_PRESETS).some((preset) => MATERIAL_PRESETS[preset as MaterialPreset].label.toLowerCase().includes(filter.trim().toLowerCase())) && <p className="material-lab-empty">No presets match this filter.</p>}
      </div>
    </section>

    <div className="material-lab-lower-grid">
      <Card className="material-lab-inspector" header={<><h2>Requested and effective</h2><p>The production resolver applies roles, tier limits and accessibility fallbacks.</p></>}>
        <div className="material-lab-values">
          {opticalControls.map(({ key, label, min, max, step, unit }) => {
            const scale = key === 'opacity' || key === 'tint' || key === 'edge' || key === 'highlight' || key === 'reflection' || key === 'shadow' || key === 'elevation' || key === 'depth' || key === 'ambient' ? 100 : key === 'saturation' ? 100 : 1
            const requested = Math.round(config.values[key] * scale)
            const effective = Math.round(resolved.effective[key] * scale)
            return <label key={key} className="material-lab-range">
              <span>{label}</span><input type="range" min={min} max={max} step={step} value={requested} onChange={(event) => updateValue(key, Number(event.target.value) / scale)} />
              <output>{requested}{unit}{requested !== effective ? ` / ${effective}${unit} effective` : ''}</output>
            </label>
          })}
        </div>
        <p className="material-lab-capability">Requested tier: {config.values.tier}. Effective tier: {resolved.effective.tier}. Preview role: {resolved.surfaces.popover.role}. Renderer: {resolved.surfaces.popover.renderingCapabilities.backdropSampling ? 'CSS backdrop filter' : 'opaque fallback'}.</p>
        <Checkbox checked={showConstraints} label="Show resolver constraints" onChange={(event) => setShowConstraints(event.target.checked)} />
        {showConstraints && resolved.surfaces.popover.constraints.length > 0 && <ul className="material-lab-constraints">{resolved.surfaces.popover.constraints.map((constraint) => <li key={constraint}>{constraint}</li>)}</ul>}
      </Card>
      <Card className="material-lab-component-sample" header={<><h2>Production components</h2><p>Real design-system controls over the same test environment.</p></>}>
        <div className="material-lab-component-surface material-surface" data-material-surface={componentPopover} style={{
          ...resolved.tokens as CSSProperties,
          '--material-filter-effective': componentMode === 'solid' ? 'none' : resolved.tokens[`--material-${componentPopover}-filter-effective`],
          '--material-opacity-effective': componentMode === 'solid' ? '100%' : resolved.tokens[`--material-${componentPopover}-opacity-effective`],
          '--material-highlight-effective': componentEnabled ? String(componentLevel / 100) : '0',
        } as CSSProperties}>
          <Tabs
            items={[{ id: 'surfaces', label: 'Surfaces' }, { id: 'controls', label: 'Controls' }]}
            activeId={componentTab}
            onChange={setComponentTab}
            variant="segmented"
            size="small"
            ariaLabel="Material Lab component examples"
          />
          <section role="tabpanel" aria-label={componentTab === 'surfaces' ? 'Surface examples' : 'Control examples'}>
            {componentTab === 'surfaces' ? <>
              <SwitchControl checked={componentEnabled} onChange={setComponentEnabled} label="Directional highlight" description="Changes the sample surface light." />
              <SliderControl label="Highlight strength" value={componentLevel} min={0} max={100} unit="%" onChange={setComponentLevel} />
            </> : <>
              <RadioGroup name="material-lab-mode" value={componentMode} onChange={setComponentMode} orientation="horizontal" ariaLabel="Sample renderer" options={[{ value: 'spatial', label: 'Spatial Glass' }, { value: 'solid', label: 'Solid fallback' }]} />
              <Input label="Sample input" placeholder="Enter a value" />
              <Checkbox checked={componentEnabled} label="Use preview setting" onChange={(event) => setComponentEnabled(event.target.checked)} />
            </>}
          </section>
          <div className="material-lab-component-actions">
            <Tooltip content="This button opens a production design-system dialog." position="top">
              <Button variant="secondary" onClick={() => setDialogOpen(true)}>Open sample dialog</Button>
            </Tooltip>
            <Button variant="secondary" onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setContextMenu({ x: rect.left, y: rect.bottom + 6 })
            }}>Open sample menu</Button>
          </div>
          <Modal isOpen={dialogOpen} onClose={() => setDialogOpen(false)} title="Production dialog" description="This is the real shared dialog rendered in the Material Lab." size="small">
            <p>Dialog material, focus handling and dismissal are owned by the production component.</p>
          </Modal>
          <ContextMenu
            open={Boolean(contextMenu)}
            x={contextMenu?.x ?? 0}
            y={contextMenu?.y ?? 0}
            onClose={() => setContextMenu(null)}
            items={[
              { id: 'open', label: 'Open sample action', run: () => setContextMenu(null) },
              { id: 'more', label: 'More options', children: [{ id: 'nested', label: 'Nested sample action', run: () => setContextMenu(null) }] } satisfies ContextMenuItem,
            ]}
          />
          <Button variant="primary" onClick={() => setSelectedPreset('spatial')}>Select Spatial Glass</Button>
          <DropdownSelect
            value={componentPopover}
            options={[{ value: 'popover', label: 'Floating popover' }, { value: 'menu', label: 'Menu surface' }, { value: 'dialog', label: 'Dialog surface' }]}
            onChange={setComponentPopover}
            ariaLabel="Sample popover surface"
            variant="compact"
          />
          <Tooltip content="Show or hide effective resolver constraints." position="top">
            <Button variant="ghost" icon="info" aria-label="Toggle resolver constraints" onClick={() => setShowConstraints((value) => !value)} />
          </Tooltip>
          <Button variant="secondary" onClick={() => setConfig(structuredClone(defaultSpatialMaterial))}>Reset preview values</Button>
        </div>
        <p className="material-lab-note">Buttons, cards, inputs, checkboxes, switches, sliders, radio groups, tabs, tooltips, menus and dialogs are production components. The shell sidebar and page header above are also live production components. All Lab-only control state resets locally and does not persist to appearance preferences.</p>
      </Card>
    </div>
    <p className="material-lab-disclaimer">The moving environment is a CSS test pattern. It is not video, and the gradient highlight is not physically accurate refraction. Native WebView and television performance still require separate measurement.</p>
  </div>
}
