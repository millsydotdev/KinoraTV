import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { PageHeader } from '../components/PageHeader'
import { Button, Card, Checkbox, Input } from '../components/design-system'
import { MATERIAL_PRESETS, defaultSpatialMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial, sanitizeMaterial, type MaterialConfig, type MaterialPreset, type MaterialProperty } from '../lib/material'
import { useStore } from '../state/store'
import './MaterialLab.css'

const environments = [
  ['graphite', 'Graphite'],
  ['mineral', 'Mineral'],
  ['warm', 'Warm cinema'],
  ['cool', 'Cool cinema'],
  ['light', 'Light'],
  ['oled', 'OLED'],
  ['detail', 'Artwork detail'],
  ['texture', 'Fine texture'],
  ['highlights', 'Bright highlights'],
  ['gradient', 'Dark gradient'],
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

function previewConfig(preset: MaterialPreset, config: MaterialConfig): MaterialConfig {
  return { ...config, preset, values: { ...materialPresetValues(preset), tier: config.values.tier }, surfaces: {} }
}

export function MaterialLab() {
  const { prefs } = useStore()
  const [config, setConfig] = useState<MaterialConfig>(() => structuredClone(defaultSpatialMaterial))
  const [environment, setEnvironment] = useState<(typeof environments)[number][0]>('graphite')
  const [motion, setMotion] = useState(true)
  const [selectedPreset, setSelectedPreset] = useState<MaterialPreset>('spatial')
  const [filter, setFilter] = useState('')
  const [showConstraints, setShowConstraints] = useState(true)
  const [layers, setLayers] = useState<Record<PreviewLayer, boolean>>({ fill: true, backdrop: true, edge: true, highlight: true, reflection: true, shadow: true })
  const [systemEnvironment, setSystemEnvironment] = useState(() => readMaterialEnvironment(prefs.reduceTransparency))
  const [importMessage, setImportMessage] = useState('')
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

  return <div className="page material-lab-page">
    <PageHeader title="Material Lab" />
    <section className="material-lab-intro" aria-labelledby="material-lab-title">
      <div>
        <p className="material-lab-kicker">SPATIAL GLASS / COMPOSITION STUDY</p>
        <h2 id="material-lab-title">Compare the same surface in different light</h2>
        <p>Use the production material resolver and design-system components. Preview values stay local to this screen, do not alter saved appearance preferences, and respect this browser's accessibility and rendering limits.</p>
      </div>
      <Button variant="secondary" onClick={() => setConfig(structuredClone(defaultSpatialMaterial))}>Reset preview</Button>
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
    </section>
    {importMessage && <p className="material-lab-message" role="status">{importMessage}</p>}

    <fieldset className="material-lab-layers">
      <legend>Preview layers</legend>
      {previewLayers.map((layer) => <Checkbox key={layer} checked={layers[layer]} label={{ fill: 'Surface fill', backdrop: 'Backdrop sampling', edge: 'Edge definition', highlight: 'Highlight', reflection: 'Reflection cue', shadow: 'Contact shadow' }[layer]} onChange={(event) => setLayers((current) => ({ ...current, [layer]: event.target.checked }))} />)}
    </fieldset>

    <section className={`material-lab-environment is-${environment}${motion ? ' is-moving' : ''}`} aria-label={`${environments.find(([id]) => id === environment)?.[1]} material environment`}>
      <div className="material-lab-backdrop" aria-hidden="true" />
      <div className="material-lab-card-grid" {...Object.fromEntries(previewLayers.map((layer) => [`data-lab-layer-${layer}`, layers[layer] ? 'on' : 'off']))}>
        {(Object.keys(MATERIAL_PRESETS) as MaterialPreset[]).map((preset) => {
          if (!MATERIAL_PRESETS[preset].label.toLowerCase().includes(filter.trim().toLowerCase())) return null
          const candidate = previewConfig(preset, config)
          const candidateResult = resolveMaterial(candidate, systemEnvironment)
          const surface = candidateResult.surfaces.popover
          return <Card key={preset} className={`material-lab-sample${selectedPreset === preset ? ' is-selected' : ''}`} style={candidateResult.tokens as CSSProperties} data-material-surface="popover" data-lab-preset={preset}>
            <div className="material-lab-sample-top"><span>{MATERIAL_PRESETS[preset].label}</span><span className="material-lab-index">{surface.role} · {surface.effective.tier}</span></div>
            <div className="material-lab-art" role="img" aria-label="Abstract Kinora demonstration artwork study">
              <span className="material-lab-art-light" />
              <span className="material-lab-art-horizon" />
            </div>
            <div className="material-lab-caption material-surface" data-material-surface="mediaCard">
              <strong>Low Orbit</strong><span>Fictional demonstration title</span>
            </div>
            <div className="material-lab-controls-row">
              <Button variant={selectedPreset === preset ? 'primary' : 'secondary'} size="small" aria-pressed={selectedPreset === preset} onClick={() => setSelectedPreset(preset)}>{selectedPreset === preset ? 'Selected' : 'Select preset'}</Button>
            </div>
          </Card>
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
        <div className="material-lab-component-surface material-surface" data-material-surface="settings" style={resolved.tokens as CSSProperties}>
          <Button variant="primary" onClick={() => setSelectedPreset('spatial')}>Select Spatial Glass</Button>
          <Button variant="secondary" onClick={() => setConfig(structuredClone(defaultSpatialMaterial))}>Reset preview values</Button>
        </div>
        <p className="material-lab-note">Buttons, cards, inputs and checkboxes are imported from the production design system. The shell sidebar and page header above are the live production components.</p>
      </Card>
    </div>
    <p className="material-lab-disclaimer">The moving environment is a CSS test pattern. It is not video, and the gradient highlight is not physically accurate refraction. Native WebView and television performance still require separate measurement.</p>
  </div>
}
