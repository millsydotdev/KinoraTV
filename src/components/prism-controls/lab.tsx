import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/outfit'
import '../../styles/global.css'
import '../../styles/presentation.css'
import { PrismBadge, PrismButton, PrismButtonGroup, PrismCard, PrismCheckbox, PrismInput, PrismSwitch } from './PrismControls'
import { PrismSelect, PrismSlider, PrismTabs } from './PrismSelection'
import { PrismCounter, PrismProgress } from './PrismDisclosure'
import { LabAccordionTiles } from './LabAccordionTiles'
import { PrismSegmentedControl } from './PrismSegmentedControl'
import { PrismSlideToConfirmStudy } from './PrismSlideToConfirm'
import { DateTimeReelStudy } from './DateTimeReelStudy'
import { PrismCarouselComparison } from './PrismCarouselComparison'
import { LabOverlayFamilies } from './LabOverlayFamilies'
import { LabCustomFamilies } from './LabCustomFamilies'
import { LabAsyncActionStudy } from './LabAsyncActionStudy'
import { LabInputStudy } from './LabInputStudy'
import { MediaAccordionStudy } from './PrismMediaAccordion'
import { GroupedActionsStudy } from './PrismGroupedActions'
import { PrismDateAndTimeField } from './PrismDateAndTimeField'
import { PrismPopover } from './PrismPopover'
import { LAB_DEFAULT_APPEARANCE,labAppearanceChoices, labCustomDefaults, resolveLabAppearance, type LabCustomAppearance } from './labAppearance'
import { ACCENT_ROLES, ACCENT_ROLE_LABELS, defaultAccentRoleValue, type AccentRole } from '../../lib/theme'
import { MATERIAL_ACTIVE_SURFACES, MATERIAL_SURFACES, MATERIAL_PRESETS, type MaterialPreset, type MaterialSurface, type MaterialTier } from '../../lib/material'
import { useLabPlayPull } from './labPlayPull'
import { LabPlaySourceButton } from './LabPlaySourceButton'
import { LabPlaybackMark } from './labPlaybackMarks'
import { LabOpticalScene } from './labOpticalScene'
import { LabSwitchLens } from './labSwitchLens'
import { PrismSettingSwitch } from './PrismSettingSwitch'
import { LabStockSwitchFixture } from './LabStockSwitchFixture'
import { LabStockNewBadgeFixture } from './LabStockNewBadgeFixture'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import { OpticalSettingSwitchLens } from './OpticalSettingSwitchLens'
import { LabMediaScene } from './labMediaScene'
import { PrismFloatingTabBar, PrismFloatingTabBarPanel } from './PrismFloatingTabBar'
import { Icon } from '../Icon'
import './lab.css'
import { LabParityFixtureRoutes } from './LabParityFixtureRoutes'

function Lab() {
  const inputStudy=new URLSearchParams(window.location.search).get('study')==='input'
  const [tier, setTier] = useState<MaterialTier>(inputStudy?'full':'balanced')
  const [theme, setTheme] = useState<string>(LAB_DEFAULT_APPEARANCE)
  const [compactDate,setCompactDate]=useState('2026-12-25T09:05')
  const [popoverResult,setPopoverResult]=useState('No action')
  const [popoverPlacement,setPopoverPlacement]=useState<'center'|'edge'>('center')
  const [reminderChoice,setReminderChoice]=useState<string|null>(null)
  const [customAppearance, setCustomAppearance] = useState<LabCustomAppearance>(labCustomDefaults)
  const [customRole, setCustomRole] = useState<AccentRole>('navigationSelection')
  const [customSurface,setCustomSurface]=useState<MaterialSurface>('menu')
  const [reduceTransparency, setReduceTransparency] = useState(false)
  const [contentOpticalStudy,setContentOpticalStudy]=useState(inputStudy)
  const [playOptics, setPlayOptics] = useState('trial')
  const [playLongLabel, setPlayLongLabel] = useState(false)
  const [playDisabled, setPlayDisabled] = useState(false)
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
  const [settingChecked,setSettingChecked] = useState(true)
  // This Lab presentation is an interactive playback control. The real Settings
  // surface is Dense and intentionally stays on its native fallback.
  const settingOptics = useOpticalLayerSettings('playbackControls')
  const [directionalSwitch, setDirectionalSwitch] = useState(false)
  const [directionalActions, setDirectionalActions] = useState<boolean[]>([])
  // This is opt-in comparison-fixture state only. The everyday lab keeps its own copy/state.
  const checkboxEvidence = new URLSearchParams(window.location.search).get('checkbox-evidence') === '1'
  const [languageMatched, setLanguageMatched] = useState(checkboxEvidence)
  const [opacity, setOpacity] = useState(70)
  const sliderEvidence = new URLSearchParams(window.location.search).get('slider-evidence') === '1'
  const [brightness, setBrightness] = useState(40)
  const [language, setLanguage] = useState('original')
  const [panel, setPanel] = useState('picture')
  const [programmeRange, setProgrammeRange] = useState('week')
  const [distanceRange, setDistanceRange] = useState<'day'|'week'|'month'|'year'>('week')
  const [programmeRangeDirection, setProgrammeRangeDirection] = useState<'ltr' | 'rtl'>('ltr')
  const [floatingDirection, setFloatingDirection] = useState<'ltr' | 'rtl'>('ltr')
  const [floatingTab, setFloatingTab] = useState<'home' | 'library' | 'search' | 'settings'>('home')
  const [action, setAction] = useState('No action yet')
  const [playCount, setPlayCount] = useState(0)
  const sourcePlay = playOptics === 'source-template' && opticalStage === 'preset' && playVisual === 'aligned'
  const playEvents = useLabPlayPull(playPull && !ownedStage, () => { setAction('Playing'); setPlayCount(count => count + 1) })
  useEffect(()=>{
    // This is the dedicated desktop Lab document, not the app's device
    // policy or a coarse-pointer bypass. Native renderer media checks remain.
    if(!import.meta.env.DEV||window.location.pathname!=='/prism-controls-lab.html'||(!inputStudy&&!contentOpticalStudy))return
    const root=document.documentElement,previous=root.dataset.mode
    root.dataset.mode='desktop'
    return()=>{if(root.dataset.mode==='desktop'){if(previous===undefined)delete root.dataset.mode;else root.dataset.mode=previous}}
  },[inputStudy,contentOpticalStudy])
  useEffect(() => {
    const update = () => resolveLabAppearance(document.documentElement, theme, tier, reduceTransparency, customAppearance, contentOpticalStudy)
    update()
    const queries = ['(prefers-color-scheme: dark)', '(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)'].map(query => window.matchMedia(query))
    for (const media of queries) media.addEventListener('change', update)
    return () => { for (const media of queries) media.removeEventListener('change', update) }
  }, [theme, tier, reduceTransparency, customAppearance, contentOpticalStudy])
  const appearanceControls = <>
    <label>Lab theme <select value={theme} onChange={event => setTheme(event.currentTarget.value)}>
      {labAppearanceChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
    </select></label>
    <label>Material tier <select value={tier} onChange={event => setTier(event.currentTarget.value as MaterialTier)}>
      <option value="full">Full (optical diagnostic)</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid</option>
    </select></label>
  </>
  if (inputStudy) {
    return (
      <main className="kp-lab" data-study="input">
        <header><h1>Input study</h1></header>
        <div className="kp-lab-settings">{appearanceControls}
          <label><input type="checkbox" checked={contentOpticalStudy} disabled={tier!=='full'||theme==='kinora-classic'||theme==='custom-roles'} onChange={event=>setContentOpticalStudy(event.currentTarget.checked)}/> Explicit content optics study (Lab only)</label>
          <label><input type="checkbox" checked={reduceTransparency} onChange={event=>setReduceTransparency(event.currentTarget.checked)}/> Reduce transparency</label>
        </div>
        <LabInputStudy />
      </main>
    )
  }
  return (
    <main className="kp-lab" data-slider-evidence={sliderEvidence ? 'true' : undefined}>
      <header><p>Kinora design system</p><h1>Controls lab</h1><p>First-party component candidates. No release integration.</p></header>
      <div className="kp-lab-settings">{appearanceControls}
      <label><input type="checkbox" checked={contentOpticalStudy} disabled={tier!=='full'||theme==='kinora-classic'||theme==='custom-roles'} onChange={event=>setContentOpticalStudy(event.currentTarget.checked)} /> Explicit content optics study (Lab only)</label><label>Tab direction <select value={floatingDirection} onChange={event => setFloatingDirection(event.currentTarget.value === 'rtl' ? 'rtl' : 'ltr')}>
        <option value="ltr">Left to right</option><option value="rtl">Right to left</option>
      </select></label><label>Play optics <select value={playOptics} onChange={event => setPlayOptics(event.currentTarget.value)}>
        <option value="standard">V4 standard</option><option value="trial">V5 local optics trial</option><option value="source-template">Upstream source optical study</option>
      </select></label><label>Optical stage <select value={opticalStage} onChange={event => setOpticalStage(event.currentTarget.value)}>
        <option value="preset">Current Appearance</option><option value="neutral">Neutral reference grid</option><option value="owned-dark">Owned scene / dark</option><option value="owned-bright">Owned scene / bright</option><option value="art-dark">Kinora artwork / Low Orbit</option><option value="art-bright">Kinora artwork / Ocean</option><option value="art-motion">Kinora artwork / Motion fixture</option><option value="art-grid">Kinora neutral optics grid</option>
      </select></label><label>Play visual <select value={playVisual} onChange={event => setPlayVisual(event.currentTarget.value)}>
        <option value="crisp">V6 crisp outline</option><option value="refined">Label and rim refinement</option><option value="aligned">Optically centered label + mark</option><option value="previous">Previous lab study</option>
      </select></label><label><input type="checkbox" checked={reduceTransparency} onChange={event => setReduceTransparency(event.currentTarget.checked)} /> Reduce transparency</label>{ownedStage && <label><input type="checkbox" checked={ownedBend} onChange={event => setOwnedBend(event.currentTarget.checked)} /> V9 bend owned scene</label>}{ownedStage && ownedBend && <label><input type="checkbox" checked={calmOptics} onChange={event => setCalmOptics(event.currentTarget.checked)} /> V10 calm text and focus</label>}{ownedStage && ownedBend && <label><input type="checkbox" checked={finishedOptics} onChange={event => setFinishedOptics(event.currentTarget.checked)} /> V11 finished face and edge</label>}{ownedStage && ownedBend && finishedOptics && <label><input type="checkbox" checked={pearlOptics} onChange={event => setPearlOptics(event.currentTarget.checked)} /> V12 pearl focus and rim</label>}{ownedStage && ownedBend && finishedOptics && pearlOptics && <label><input type="checkbox" checked={depthOptics} onChange={event => setDepthOptics(event.currentTarget.checked)} /> V13 sculpted inner face</label>}{ownedStage && ownedBend && finishedOptics && pearlOptics && depthOptics && <label><input type="checkbox" checked={quietShoulder} onChange={event => setQuietShoulder(event.currentTarget.checked)} /> V14 quiet scene at edge</label>}<label><input type="checkbox" checked={playPull} onChange={event => setPlayPull(event.currentTarget.checked)} /> Try Play mouse pull</label><label><input type="checkbox" checked={switchGlass} onChange={event => setSwitchGlass(event.currentTarget.checked)} /> S2 sculpted switch</label><label><input type="checkbox" checked={switchLong} onChange={event => setSwitchLong(event.currentTarget.checked)} /> Switch long label fixture</label>{switchGlass && <label><input type="checkbox" checked={switchCalm} onChange={event => setSwitchCalm(event.currentTarget.checked)} /> S3 quiet switch</label>}{switchGlass && switchCalm && <label><input type="checkbox" checked={switchTrueScale} onChange={event => setSwitchTrueScale(event.currentTarget.checked)} /> S4 original thumb scale</label>}{mediaStage && <label><input type="checkbox" checked={mediaRefraction} onChange={event => setMediaRefraction(event.currentTarget.checked)} /> Sample artwork inside lens</label>}{mediaStage && <label><input type="checkbox" checked={mediaPolish} onChange={event => setMediaPolish(event.currentTarget.checked)} /> V16 tighter lens polish</label>}{mediaStage && mediaPolish && <label><input type="checkbox" checked={mediaPearl} onChange={event => setMediaPearl(event.currentTarget.checked)} /> V17 neutral smoke and lit focus</label>}{mediaStage && mediaPolish && mediaPearl && <label><input type="checkbox" checked={mediaGuard} onChange={event => setMediaGuard(event.currentTarget.checked)} /> V18 two-tone lit edge</label>}{mediaStage && opticalStage === "art-motion" && <label><input type="checkbox" checked={artMoves} onChange={event => setArtMoves(event.currentTarget.checked)} /> Run motion fixture</label>}</div>
      {sourcePlay && <div className="kp-lab-settings"><label><input type="checkbox" checked={playLongLabel} onChange={event => setPlayLongLabel(event.currentTarget.checked)} /> Play long label fixture</label><label><input type="checkbox" checked={playDisabled} onChange={event => setPlayDisabled(event.currentTarget.checked)} /> Disable sample Play</label></div>}
      {theme==='custom-roles'&&<div className="kp-lab-settings" aria-label="Custom Lab appearance">
        <label>Custom Lab accent <input type="color" value={customAppearance.accent} onChange={event=>{const accent=event.currentTarget.value;setCustomAppearance(current=>({...current,accent}))}}/></label>
        <label>Accent role <select value={customRole} onChange={event=>setCustomRole(event.currentTarget.value as AccentRole)}>
          {ACCENT_ROLES.map(role=><option key={role} value={role}>{ACCENT_ROLE_LABELS[role]}</option>)}
        </select></label>
        <label>Role influence <input type="range" min="0" max="100" step="5" value={Math.round((customAppearance.roleOverrides[customRole]??defaultAccentRoleValue('balanced',customRole))*100)} onChange={event=>{const value=Number(event.currentTarget.value)/100;setCustomAppearance(current=>({...current,roleOverrides:{...current.roleOverrides,[customRole]:value}}))}}/></label>
        <button type="button" disabled={customAppearance.roleOverrides[customRole]===undefined} onClick={()=>setCustomAppearance(current=>{const roleOverrides={...current.roleOverrides};delete roleOverrides[customRole];return {...current,roleOverrides}})}>Inherit selected role</button>
        <label>Custom material preset <select value={customAppearance.materialPreset} onChange={event=>{const materialPreset=event.currentTarget.value as MaterialPreset;setCustomAppearance(current=>({...current,materialPreset}))}}>
          {Object.entries(MATERIAL_PRESETS).map(([id,preset])=><option key={id} value={id}>{preset.label}</option>)}
        </select></label>
        <label>Other material surface <select value={customSurface} onChange={event=>setCustomSurface(event.currentTarget.value as MaterialSurface)}>
          {MATERIAL_ACTIVE_SURFACES.filter(surface=>surface!=='content').map(surface=><option key={surface} value={surface}>{MATERIAL_SURFACES[surface][1]}</option>)}
        </select></label>
        <label>Selected surface tier <select value={customAppearance.surfaceTiers[customSurface]??'inherit'} onChange={event=>{const value=event.currentTarget.value;setCustomAppearance(current=>{
          const surfaceTiers={...current.surfaceTiers};
          if(value==='inherit')delete surfaceTiers[customSurface];else surfaceTiers[customSurface]=value as MaterialTier;
          return {...current,surfaceTiers}
        })}}>
          <option value="inherit">Inherit</option><option value="full">Full</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid</option>
        </select></label>
        <label>Content material tier <select value={customAppearance.contentTier} onChange={event=>{const contentTier=event.currentTarget.value as LabCustomAppearance['contentTier'];setCustomAppearance(current=>({...current,contentTier}))}}>
          <option value="inherit">Inherit global</option><option value="full">Full optical</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid fallback</option>
        </select></label>
        <label>Content blur (px) <input type="range" min="0" max="32" step="1" value={customAppearance.contentBlur??0} onChange={event=>{const contentBlur=event.currentTarget.valueAsNumber;setCustomAppearance(current=>({...current,contentBlur}))}}/></label>
        <button type="button" disabled={customAppearance.contentBlur===null} onClick={()=>setCustomAppearance(current=>({...current,contentBlur:null}))}>Inherit content blur</button>
      </div>}
      <section className="kp-lab-samples" aria-label="Individual component samples">
        <div className="kp-lab-stage kp-lab-optical-stage" data-media-guard={mediaStage && mediaPolish && mediaPearl && mediaGuard ? "true" : undefined} data-media-pearl={mediaStage && mediaPolish && mediaPearl ? "true" : undefined} data-media-polish={mediaStage && mediaPolish ? "true" : undefined} data-sample="play" data-play-optics={playOptics === 'source-template' ? 'trial' : playOptics} data-optical-stage={opticalStage} data-play-visual={playVisual} data-bench-mode={mediaStage ? "finished" : ownedStage ? benchMode : undefined} data-pearl-edge={mediaStage || pearlOptics ? 'true' : undefined} data-inner-depth={mediaStage || depthOptics ? 'true' : undefined}>
          {mediaStage && <LabMediaScene kind={opticalStage} refract={allowMediaOptics && mediaRefraction} motion={artMoves && !window.matchMedia("(prefers-reduced-motion: reduce)").matches} />}
          {ownedStage && <LabOpticalScene mode={benchMode} quietShoulder={quietShoulder && benchMode === "finished" && pearlOptics && depthOptics} />}
          <LabPlaySourceButton sourceOptics={sourcePlay} variant="accent" size="large" icon={playVisual === 'previous' ? 'play' : undefined} disabled={sourcePlay && playDisabled} {...playEvents}>
            {playVisual !== 'previous' ? <span className="kp-lab-playback-stack"><LabPlaybackMark mark="play" /><span>{sourcePlay && playLongLabel ? 'Play the selected programme with original audio' : 'Play'}</span></span> : 'Play'}
          </LabPlaySourceButton>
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
        <div className="kp-lab-stage" data-sample="setting-switch">
          <PrismSettingSwitch
            label="Subtitles"
            description="Captions and audio descriptions"
            checked={settingChecked}
            onCheckedChange={setSettingChecked}
            renderLens={settingOptics ? (state) => <OpticalSettingSwitchLens {...state} tint={settingOptics.tint} blur={settingOptics.blur} /> : undefined}
          />
        </div>
        <LabStockSwitchFixture renderLens={settingOptics ? (state) => <OpticalSettingSwitchLens {...state} tint={settingOptics.tint} blur={settingOptics.blur} /> : undefined} />
        <div className="kp-lab-stage kp-lab-floating-tabbar-stage" dir={floatingDirection} data-sample="floating-tab-bar" data-optical-stage={opticalStage}>
          {mediaStage && <div className="kp-lab-floating-tabbar-scene" aria-hidden="true"><LabMediaScene kind={opticalStage} syncPresented refract={false} motion={artMoves && allowMediaOptics && !window.matchMedia('(prefers-reduced-motion: reduce)').matches} /></div>}
          <PrismFloatingTabBar
            aria-label="Sample sections"
            value={floatingTab}
            onValueChange={setFloatingTab}
            items={[
              { value: 'home', label: 'Home', icon: <Icon name="home" size={28} /> },
              { value: 'library', label: 'Library', icon: <Icon name="library" size={28} /> },
              { value: 'search', label: 'Search', icon: <Icon name="search" size={28} /> },
              { value: 'settings', label: 'Settings', icon: <Icon name="settings" size={28} />, disabled: true },
            ]}
          >
            <PrismFloatingTabBarPanel value="home" className="kp-floating-tabbar-panel">Home section selected</PrismFloatingTabBarPanel>
            <PrismFloatingTabBarPanel value="library" className="kp-floating-tabbar-panel">Library section selected</PrismFloatingTabBarPanel>
            <PrismFloatingTabBarPanel value="search" className="kp-floating-tabbar-panel">Search section selected</PrismFloatingTabBarPanel>
            <PrismFloatingTabBarPanel value="settings" className="kp-floating-tabbar-panel">Settings are unavailable in this sample</PrismFloatingTabBarPanel>
          </PrismFloatingTabBar>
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
        <PrismCheckbox optical comparisonStudy={checkboxEvidence} label={checkboxEvidence ? 'Remember this device' : 'Match original language'} checked={languageMatched} onChange={event => setLanguageMatched(event.currentTarget.checked)} />
        <PrismInput aria-label="Find a language" placeholder="Find a language" />
      </PrismCard>
      <PrismCard data-sample="stock-new-badge-study">
        <h2>Decorative badge study</h2>
        <p>DEV comparison fixture for a decorative “New” badge. It does not represent live playback status.</p>
        <LabStockNewBadgeFixture />
      </PrismCard>
      <LabAsyncActionStudy />
      <LabInputStudy />
      <PrismCard>
        <h2>Selection controls</h2>
        <PrismTabs label="Playback preferences" selected={panel} onSelectionChange={setPanel} tabs={[
          { key: 'picture', label: 'Picture', panel: <PrismSlider label={sliderEvidence ? 'Brightness' : 'Subtitle opacity'} value={sliderEvidence ? brightness : opacity} min={0} max={100} step={sliderEvidence ? 1 : 5} valueText={sliderEvidence ? String(brightness) : `${opacity}%`} startIcon={sliderEvidence ? 'moon' : undefined} endIcon={sliderEvidence ? 'sun' : undefined} onValueChange={sliderEvidence ? setBrightness : setOpacity} /> },
          { key: 'unavailable', label: 'Remote only', disabled: true, panel: null },
          { key: 'language', label: 'Language', panel: <PrismSelect label="Preferred audio" value={language}
            onChange={event => setLanguage(event.currentTarget.value)}
            options={[{value:'original',label:'Original'}, {value:'en',label:'English'}, {value:'fr',label:'French'}]} /> },
        ]} />
      </PrismCard>
      <PrismCard data-sample="segmented-tabs">
        <h2>Programme range selectors</h2>
        <label>Programme range direction <select value={programmeRangeDirection} onChange={event => setProgrammeRangeDirection(event.currentTarget.value === 'rtl' ? 'rtl' : 'ltr')}><option value="ltr">Left to right</option><option value="rtl">Right to left</option></select></label>
        <div dir={programmeRangeDirection}>
          <PrismTabs label="Programme range" selected={programmeRange} onSelectionChange={setProgrammeRange}
            tabs={['day', 'week', 'month', 'year'].map(key => ({ key, label: key[0]!.toUpperCase() + key.slice(1), panel: <p>Programme range: {key}</p> }))} />
        </div>
      </PrismCard>
      <PrismCard data-sample="segmented-radio-control">
        <h2>Distance by range</h2>
        <p><PrismCounter label={`Distance this ${distanceRange}`} value={{day:8.4,week:52.1,month:214,year:2480}[distanceRange]}
          locales="en-US" format={{maximumFractionDigits:1}}/> <span aria-hidden="true">km</span></p>
        <PrismSegmentedControl label="Range" selected={distanceRange} onSelectionChange={setDistanceRange} size="lg" responsive
          options={[
            {value:'day',label:'Day'}, {value:'week',label:'Week'},
            {value:'month',label:'Month'}, {value:'year',label:'Year'},
          ]}/>
      </PrismCard>
      <PrismSlideToConfirmStudy />
      <DateTimeReelStudy />
      <PrismCard data-sample="date-and-time-field"><h2>Compact date and time field</h2>
        <PrismDateAndTimeField label="Reminder time" value={compactDate} onValueChange={setCompactDate} min="2026-12-25T00:00" max="2027-01-01T23:59" step={5} description="Compact local reminder time" allowClear />
        <output aria-label="Committed reminder time">{compactDate||'Not set'}</output>
      </PrismCard>
      <PrismCard data-sample="popover"><h2>Popover</h2>
        <label>Popover placement <select value={popoverPlacement} onChange={event=>setPopoverPlacement(event.currentTarget.value==='edge'?'edge':'center')}><option value="center">Centered</option><option value="edge">Adjacent edge</option></select></label>
        <PrismPopover triggerLabel="Show sample options" title="Playback options" description="Choose a local sample action." over={popoverPlacement} actions={[{id:'remember',label:'Remember',variant:'quiet',onSelect:()=>setPopoverResult('Remembered')},{id:'apply',label:'Apply',variant:'solid',onSelect:()=>setPopoverResult('Applied')},{id:'unavailable',label:'Unavailable',disabled:true}]} />
        <output role="status">{popoverResult}</output>
      </PrismCard>
      {/* Separate comparison specimen: same task/content as the pinned
          reference, not a substitute for the existing functional sample.
          Only our real PrismPopover and Appearance-controlled styling. */}
      <PrismCard data-sample="popover-reminder-comparison"><h2>Reminder popover comparison</h2>
        <div className="kp-popover-comparison-scene">
          <PrismPopover triggerIcon="bell" triggerLabel={reminderChoice??'Remind me'} title="Remind me" description="We will send one notification, then leave you alone." actions={[
            {id:'hour',label:'In an hour',icon:'clock',onSelect:()=>setReminderChoice('In an hour')},
            {id:'tonight',label:'Tonight at 8',icon:'moon',onSelect:()=>setReminderChoice('Tonight at 8')},
            {id:'tomorrow',label:'Tomorrow morning',icon:'sunrise',onSelect:()=>setReminderChoice('Tomorrow morning')},
          ]} />
        </div>
        <output aria-label="Local reminder selection">{reminderChoice??'Not selected'}</output>
      </PrismCard>
      <LabOverlayFamilies />
      <LabCustomFamilies />
      <MediaAccordionStudy />
      <GroupedActionsStudy />
      <PrismCarouselComparison />
      <PrismCarouselComparison stockFixture="horizontal" />
      <PrismCarouselComparison stockFixture="vertical" orientation="vertical" />
      <PrismCard aria-labelledby="kp-lab-role-swatches" data-sample="role-swatches">
        <h2 id="kp-lab-role-swatches">Appearance role swatches</h2>
        <PrismButton variant="primary" onClick={() => setAction('Role action selected')}>Sample primary action</PrismButton>
        <PrismButtonGroup aria-label="Semantic status samples">
          <PrismBadge tone="accent">Selected</PrismBadge><PrismBadge tone="emerald">Success</PrismBadge><PrismBadge tone="amber">Warning</PrismBadge><PrismBadge tone="crimson">Error</PrismBadge><PrismBadge tone="live">Live status</PrismBadge>
        </PrismButtonGroup>
      </PrismCard>
      <PrismCard>
        <h2>Disclosure and progress controls</h2>
        <LabAccordionTiles />
        <PrismCounter label="Subtitle opacity" formattedValue={`${opacity}%`} />
        <PrismProgress label="Subtitle opacity preview" percent={opacity} />
      </PrismCard>
    </main>
  )
}

const root = document.getElementById('controls-lab')
if (import.meta.env.DEV && root) {
  createRoot(root).render(new URLSearchParams(window.location.search).get('study') === 'component-parity' ? <LabParityFixtureRoutes /> : <Lab />)
}
