import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/outfit'
import '../../styles/global.css'
import '../../styles/presentation.css'
import { PrismCounter } from './PrismDisclosure'
import { Icon } from '../Icon'
import { PrismFloatingTabBar, PrismFloatingTabBarPanel } from './PrismFloatingTabBar'
import { LabAccordionTiles } from './LabAccordionTiles'
import { PrismSlider } from './PrismSelection'
import { PrismSegmentedControl } from './PrismSegmentedControl'
import { LabSelectDeliveryFixture } from './LabSelectDeliveryFixture'
import { LAB_DEFAULT_APPEARANCE, resolveLabAppearance } from './labAppearance'
import { ToastTypesParityFixture } from './ToastTypesParityFixture'
import './components-parity-lab.css'

type Family = 'accordion' | 'slider' | 'segmented' | 'counter' | 'tabbar' | 'toast' | 'select'
type Range = 'day' | 'week' | 'month' | 'year'
const values: Record<Range, number> = { day: 8.4, week: 52.1, month: 214, year: 2480 }
const validFamilies = new Set<Family>(['accordion', 'slider', 'segmented', 'counter', 'tabbar', 'toast', 'select'])

export function readFamily(search = window.location.search): Family {
  const family = new URLSearchParams(search).get('family') as Family | null
  return family && validFamilies.has(family) ? family : 'accordion'
}

export function ComponentsParityLab() {
  const family = readFamily()
  const [multiple, setMultiple] = useState(false)
  const [accordionGeneration, setAccordionGeneration] = useState(0)
  const [brightness, setBrightness] = useState(40)
  const [range, setRange] = useState<Range>('week')
  const [tab, setTab] = useState<'home'|'library'|'search'|'settings'>('home')

  useEffect(() => {
    // Select's pinned comparison uses the neutral stock menu role. Keep its
    // benchmark palette isolated to this dedicated route; the other Lab
    // families retain their Spatial Glass baseline and no saved preference
    // is read or written.
    const selectStudy = family === 'select'
    resolveLabAppearance(document.documentElement,
      selectStudy ? 'kinora-default' : LAB_DEFAULT_APPEARANCE,
      selectStudy ? 'full' : 'balanced', false)
  }, [family])

  const sectionName = {
    accordion: 'Accordion tiles',
    slider: 'Range Slider',
    segmented: 'Segmented control',
    counter: 'Counter',
    tabbar: 'Floating Tab Bar',
    toast: 'Toast Types',
    select: 'Delivery Select',
  }[family]

  return <main className="kp-component-parity-lab" data-family={family}>
    <header className="kp-component-parity-heading">
      <p>Kinora Components Lab · Spatial Glass · Balanced</p>
      <h1>{sectionName}</h1>
    </header>
    {family === 'accordion' && <>
      <div className="kp-component-parity-settings">
        <label>Open behavior
          <select value={multiple ? 'multiple' : 'single'} onChange={event => {
            setMultiple(event.currentTarget.value === 'multiple')
            setAccordionGeneration(current => current + 1)
          }}>
            <option value="single">Single open</option>
            <option value="multiple">Multiple open</option>
          </select>
        </label>
        <button type="button" onClick={() => setAccordionGeneration(current => current + 1)}>Reset to Hours open</button>
      </div>
      <LabAccordionTiles key={`${multiple}:${accordionGeneration}`} multiple={multiple} />
    </>}
    {family === 'slider' && <section className="kp-component-parity-slider" aria-label="Brightness slider specimen">
      <PrismSlider label="Brightness" value={brightness} min={0} max={100} step={1} valueText={String(brightness)}
        startIcon="moon" endIcon="sun" onValueChange={setBrightness} />
    </section>}
    {family === 'select' && <LabSelectDeliveryFixture />}
    {family === 'segmented' && <section className="kp-component-parity-segmented" aria-label="Range segmented specimen">
      <PrismSegmentedControl label="Range" selected={range} onSelectionChange={setRange} size="lg" responsive
        options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />
    </section>}
    {family === 'counter' && <section className="kp-component-parity-counter" aria-label="Counter specimen">
      <PrismSegmentedControl label="Range" selected={range} onSelectionChange={setRange} size="lg" responsive
        options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />
      <p><PrismCounter label={`Distance this ${range}`} value={values[range]} locales="en-US" format={{ maximumFractionDigits: 1 }} announce /> <span aria-hidden="true">km</span></p>
    </section>}
    {family === 'tabbar' && <section className="kp-component-parity-tabbar" aria-label="Floating Tab Bar specimen">
      <PrismFloatingTabBar aria-label="Sample sections" value={tab} onValueChange={setTab} items={[
        { value: 'home', label: 'Home', icon: <Icon name="home" size={28} /> },
        { value: 'library', label: 'Library', icon: <Icon name="library" size={28} /> },
        { value: 'search', label: 'Search', icon: <Icon name="search" size={28} /> },
        { value: 'settings', label: 'Settings', icon: <Icon name="settings" size={28} />, disabled: true },
      ]}>
        <PrismFloatingTabBarPanel value="home" className="kp-floating-tabbar-panel">Home section selected</PrismFloatingTabBarPanel>
        <PrismFloatingTabBarPanel value="library" className="kp-floating-tabbar-panel">Library section selected</PrismFloatingTabBarPanel>
        <PrismFloatingTabBarPanel value="search" className="kp-floating-tabbar-panel">Search section selected</PrismFloatingTabBarPanel>
        <PrismFloatingTabBarPanel value="settings" className="kp-floating-tabbar-panel">Settings are unavailable in this sample</PrismFloatingTabBarPanel>
      </PrismFloatingTabBar>
    </section>}
    {family === 'toast' && <ToastTypesParityFixture />}
  </main>
}

const root = document.getElementById('components-parity-lab')
if (root) createRoot(root).render(<ComponentsParityLab />)
