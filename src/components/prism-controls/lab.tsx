import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/outfit'
import '../../styles/global.css'
import '../../styles/presentation.css'
import { PrismActionButton, type PrismActionState, PrismBadge, PrismButton, PrismButtonGroup, PrismCard, PrismCheckbox, PrismInput, PrismSwitch } from './PrismControls'
import { PrismSelect, PrismSlider, PrismTabs } from './PrismSelection'
import { PrismAccordion, PrismCounter, PrismProgress } from './PrismDisclosure'
import { labAppearanceChoices, resolveLabAppearance } from './labAppearance'
import type { MaterialTier } from '../../lib/material'
import { useLabPlayPull } from './labPlayPull'
import { LabPlaybackMark } from './labPlaybackMarks'
import { LabOpticalScene } from './labOpticalScene'
import { LabSwitchLens } from './labSwitchLens'
import { LabMediaScene } from './labMediaScene'
import './lab.css'

function Lab() {
  const [sampleStatus, setSampleStatus] = useState<PrismActionState>('ready')
  const [tier, setTier] = useState<MaterialTier>('balanced')
  const [theme, setTheme] = useState('dim-charcoal')
  const [reduceTransparency, setReduceTransparency] = useState(false)
  const [playOptics, setPlayOptics] = useState('trial')
  const [opticalStage, setOpticalStage] = useState('preset')
  const [playPull, setPlayPull] = useState(false)
  const [ownedBend, setOwnedBend] = useState(false)
  const [calmOptics, setCalmOptics] = useState(false)
  const [finishedOptics, setFinishedOptics] = useState(false)
  const [pearlOptics, setPearlOptics] = useState(false)
  const [depthOptics, setDepthOptics] = useState(false)
  const [mediaGuard,setMediaGuard] = useState(false)
  const [mediaPearl,setMediaPearl] = useState(false)
  const [mediaPolish,setMediaPolish] = useState(false)
  const [mediaRefraction, setMediaRefraction] = useState(false)
  const [artMoves, setArtMoves] = useState(false)
  const mediaStage = opticalStage === 'art-dark' || opticalStage === 'art-bright' || opticalStage === 'art-motion' || opticalStage === 'art-grid'
  const allowMediaOptics = tier === 'balanced' && !reduceTransparency && !window.matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)').matches
  const [quietShoulder, setQuietShoulder] = useState(false)
  const benchMode = !ownedBend ? 'flat' : finishedOptics ? 'finished' : calmOptics ? 'calm' : 'v9'
  const ownedStage = opticalStage === 'owned-dark' || opticalStage === 'owned-bright'
  const [playVisual, setPlayVisual] = useState('aligned')
  const [switchLens, setSwitchLens] = useState<'off' | 'flat' | 'bend'>('off')
  const [switchLong,setSwitchLong] = useState(false)
  const [switchTrueScale,setSwitchTrueScale] = useState(false)
  const [switchCalm,setSwitchCalm] = useState(false)
  const [switchGlass,setSwitchGlass] = useState(false)
  const [checked, setChecked] = useState(false)
  const [directionalSwitch, setDirectionalSwitch] = useState(false)
  const [directionalActions, setDirectionalActions] = useState<boolean[]>([])
  const [languageMatched, setLanguageMatched] = useState(false)
  const [opacity, setOpacity] = useState(70)
  const [language, setLanguage] = useState('original')
  const [panel, setPanel] = useState('picture')
  const [action, setAction] = useState('No action yet')
  const [playCount, setPlayCount] = useState(0)
  const playEvents = useLabPlayPull(playPull && !ownedStage, () => { setAction('Playing'); setPlayCount(count => count + 1) })
  useEffect(() => {
    const update = () => resolveLabAppearance(document.documentElement, theme, tier, reduceTransparency)
    update()
    const queries = ['(prefers-color-scheme: dark)', '(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)'].map(query => window.matchMedia(query))
    for (const media of queries) media.addEventListener('change', update)
    return () => { for (const media of queries) media.removeEventListener('change', update) }
  }, [theme, tier, reduceTransparency])
  return (
    <main className="kp-lab">
      <header><p>Kinora design system</p><h1>Controls lab</h1><p>First-party component candidates. No release integration.</p></header>
      <div className="kp-lab-settings"><label>Lab theme <select value={theme} onChange={event => setTheme(event.currentTarget.value)}>
        {labAppearanceChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select></label><label>Material tier <select value={tier} onChange={event => setTier(event.currentTarget.value as MaterialTier)}>
        <option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid</option>
      </select></label><label>Play optics <select value={playOptics} onChange={event => setPlayOptics(event.currentTarget.value)}>
        <option value="standard">V4 standard</option><option value="trial">V5 local optics trial</option>
      </select></label><label>Optical stage <select value={opticalStage} onChange={event => setOpticalStage(event.currentTarget.value)}>
        <option value="preset">Current Appearance</option><option value="neutral">Neutral reference grid</option><option value="owned-dark">Owned scene / dark</option><option value="owned-bright">Owned scene / bright</option><option value="art-dark">Kinora artwork / Low Orbit</option><option value="art-bright">Kinora artwork / Ocean</option><option value="art-motion">Kinora artwork / Motion fixture</option><option value="art-grid">Kinora neutral optics grid</option>
      </select></label><label>Play visual <select value={playVisual} onChange={event => setPlayVisual(event.currentTarget.value)}>
        <option value="crisp">V6 crisp outline</option><option value="refined">Label and rim refinement</option><option value="aligned">Optically centered label + mark</option><option value="previous">Previous lab study</option>
      </select></label><label><input type="checkbox" checked={reduceTransparency} onChange={event => setReduceTransparency(event.currentTarget.checked)} /> Reduce transparency</label>{ownedStage && <label><input type="checkbox" checked={ownedBend} onChange={event => setOwnedBend(event.currentTarget.checked)} /> V9 bend owned scene</label>}{ownedStage && ownedBend && <label><input type="checkbox" checked={calmOptics} onChange={event => setCalmOptics(event.currentTarget.checked)} /> V10 calm text and focus</label>}{ownedStage && ownedBend && <label><input type="checkbox" checked={finishedOptics} onChange={event => setFinishedOptics(event.currentTarget.checked)} /> V11 finished face and edge</label>}{ownedStage && ownedBend && finishedOptics && <label><input type="checkbox" checked={pearlOptics} onChange={event => setPearlOptics(event.currentTarget.checked)} /> V12 pearl focus and rim</label>}{ownedStage && ownedBend && finishedOptics && pearlOptics && <label><input type="checkbox" checked={depthOptics} onChange={event => setDepthOptics(event.currentTarget.checked)} /> V13 sculpted inner face</label>}{ownedStage && ownedBend && finishedOptics && pearlOptics && depthOptics && <label><input type="checkbox" checked={quietShoulder} onChange={event => setQuietShoulder(event.currentTarget.checked)} /> V14 quiet scene at edge</label>}<label><input type="checkbox" checked={playPull} onChange={event => setPlayPull(event.currentTarget.checked)} /> Try Play mouse pull</label><label><input type="checkbox" checked={switchGlass} onChange={event => setSwitchGlass(event.currentTarget.checked)} /> S2 sculpted switch</label><label><input type="checkbox" checked={switchLong} onChange={event => setSwitchLong(event.currentTarget.checked)} /> Switch long label fixture</label>{switchGlass && <label><input type="checkbox" checked={switchCalm} onChange={event => setSwitchCalm(event.currentTarget.checked)} /> S3 quiet switch</label>}{switchGlass && switchCalm && <label><input type="checkbox" checked={switchTrueScale} onChange={event => setSwitchTrueScale(event.currentTarget.checked)} /> S4 original thumb scale</label>}{mediaStage && <label><input type="checkbox" checked={mediaRefraction} onChange={event => setMediaRefraction(event.currentTarget.checked)} /> Sample artwork inside lens</label>}{mediaStage && <label><input type="checkbox" checked={mediaPolish} onChange={event => setMediaPolish(event.currentTarget.checked)} /> V16 tighter lens polish</label>}{mediaStage && mediaPolish && <label><input type="checkbox" checked={mediaPearl} onChange={event => setMediaPearl(event.currentTarget.checked)} /> V17 neutral smoke and lit focus</label>}{mediaStage && mediaPolish && mediaPearl && <label><input type="checkbox" checked={mediaGuard} onChange={event => setMediaGuard(event.currentTarget.checked)} /> V18 two-tone lit edge</label>}{mediaStage && opticalStage === "art-motion" && <label><input type="checkbox" checked={artMoves} onChange={event => setArtMoves(event.currentTarget.checked)} /> Run motion fixture</label>}</div>
      <section className="kp-lab-samples" aria-label="Individual component samples">
        <div className="kp-lab-stage kp-lab-optical-stage" data-media-guard={mediaStage && mediaPolish && mediaPearl && mediaGuard ? "true" : undefined} data-media-pearl={mediaStage && mediaPolish && mediaPearl ? "true" : undefined} data-media-polish={mediaStage && mediaPolish ? "true" : undefined} data-sample="play" data-play-optics={playOptics} data-optical-stage={opticalStage} data-play-visual={playVisual} data-bench-mode={mediaStage ? "finished" : ownedStage ? benchMode : undefined} data-pearl-edge={mediaStage || pearlOptics ? 'true' : undefined} data-inner-depth={mediaStage || depthOptics ? 'true' : undefined}>
          {mediaStage && <LabMediaScene kind={opticalStage} refract={allowMediaOptics && mediaRefraction} motion={artMoves && !window.matchMedia("(prefers-reduced-motion: reduce)").matches} />}
          {ownedStage && <LabOpticalScene mode={benchMode} quietShoulder={quietShoulder && benchMode === "finished" && pearlOptics && depthOptics} />}
          <PrismButton variant="accent" size="large" icon={playVisual === 'previous' ? 'play' : undefined} {...playEvents}>
            {playVisual !== 'previous' ? <span className="kp-lab-playback-stack"><LabPlaybackMark mark="play" /><span>Play</span></span> : 'Play'}
          </PrismButton>
        </div>
        <div className="kp-lab-stage kp-lab-switch-study" data-sample="switch">
          {mediaStage && <LabMediaScene kind={opticalStage} syncPresented refract={false} motion={artMoves && allowMediaOptics && switchLens !== 'off' && !window.matchMedia("(prefers-reduced-motion: reduce)").matches} />}
          <PrismSwitch label={switchLong ? "Subtitles and spoken programme descriptions" : "Subtitles"} checked={checked} directionalGesture={directionalSwitch}
            data-gesture-actions={JSON.stringify(directionalActions)}
            onCheckedChange={(next) => {
              if (directionalSwitch) setDirectionalActions((actions) => [...actions, next])
              setChecked(next)
            }} data-switch-finish={switchGlass ? "glass" : undefined} data-switch-true-scale={switchGlass && switchCalm && switchTrueScale ? "true" : undefined} data-switch-calm={switchGlass && switchCalm ? "true" : undefined} />
          <LabSwitchLens key={opticalStage} mode={mediaStage && allowMediaOptics && directionalSwitch && switchGlass && switchCalm && switchTrueScale ? switchLens : 'off'} />
        </div>
      </section>
      <label><input type="checkbox" checked={directionalSwitch} onChange={(event) => {
        setDirectionalSwitch(event.currentTarget.checked)
        setDirectionalActions([])
      }} /> Try directional switch drag</label>
      <label>Switch interior optics <select value={switchLens} onChange={event => setSwitchLens(event.currentTarget.value as typeof switchLens)}>
        <option value="off">Off</option><option value="flat">Zero bend control</option><option value="bend">First-party bend</option>
      </select></label>
      <PrismSwitch label="Unavailable subtitles" checked={false} onCheckedChange={setChecked} disabled data-switch-finish={switchGlass ? "glass" : undefined} data-switch-true-scale={switchGlass && switchCalm && switchTrueScale ? "true" : undefined} data-switch-calm={switchGlass && switchCalm ? "true" : undefined} />
      <PrismCard aria-labelledby="kp-lab-controls">
        <h2 id="kp-lab-controls">Playback controls <PrismBadge tone="live">Live</PrismBadge></h2>
        <PrismButtonGroup aria-label="Playback actions">
          <PrismButton variant="secondary" onClick={() => setAction('Paused')}><span className="kp-lab-playback-stack"><LabPlaybackMark mark="pause" /><span>Pause</span></span></PrismButton>
          <PrismButton disabled><span className="kp-lab-playback-stack"><LabPlaybackMark mark="record" /><span>Record unavailable</span></span></PrismButton>
        </PrismButtonGroup>
        <p role="status" aria-label="Playback status">{action}</p>
        {playPull && <p aria-label="Play activations">{playCount}</p>}
        <PrismActionButton state={sampleStatus}
          message={sampleStatus === 'pending' ? 'Waiting for acknowledgement' : sampleStatus === 'success' ? 'Playback acknowledged' : ''}
          onAction={() => setSampleStatus('pending')}>Request playback</PrismActionButton>
        {sampleStatus === 'pending' && <PrismButton onClick={() => setSampleStatus('success')}>Acknowledge demo request</PrismButton>}
        <PrismCheckbox label="Match original language" checked={languageMatched} onChange={event => setLanguageMatched(event.currentTarget.checked)} />
        <PrismInput aria-label="Find a language" placeholder="Find a language" />
      </PrismCard>
      <PrismCard>
        <h2>Selection controls</h2>
        <PrismTabs label="Playback preferences" selected={panel} onSelectionChange={setPanel} tabs={[
          { key: 'picture', label: 'Picture', panel: <PrismSlider label="Subtitle opacity" value={opacity} min={0} max={100} step={5} valueText={`${opacity}%`} onValueChange={setOpacity} /> },
          { key: 'unavailable', label: 'Remote only', disabled: true, panel: null },
          { key: 'language', label: 'Language', panel: <PrismSelect label="Preferred audio" value={language}
            onChange={event => setLanguage(event.currentTarget.value)}
            options={[{value:'original',label:'Original'}, {value:'en',label:'English'}, {value:'fr',label:'French'}]} /> },
        ]} />
      </PrismCard>
      <PrismCard>
        <h2>Disclosure and progress controls</h2>
        <PrismAccordion groupName="kinora-lab-disclosure" label="Device details" items={[
          {key:'audio',label:'Audio',panel:'Original language when available.'},
          {key:'display',label:'Display',panel:'Current theme is a lab setting only.'},
        ]} />
        <PrismCounter label="Subtitle opacity" formattedValue={`${opacity}%`} />
        <PrismProgress label="Subtitle opacity preview" percent={opacity} />
      </PrismCard>
    </main>
  )
}

const root = document.getElementById('controls-lab')
if (import.meta.env.DEV && root) {
  createRoot(root).render(<Lab />)
}
