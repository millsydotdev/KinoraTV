import { useEffect, useMemo, useRef, useState } from 'react'
import { IconAdjustmentsHorizontal, IconAlertTriangle, IconArrowsExchange, IconBook, IconBooks, IconBroadcast, IconBuildingBroadcastTower, IconCheck, IconChevronRight, IconCircleCheck, IconClock, IconCloudOff, IconDatabase, IconDeviceRemote, IconDeviceTv, IconDeviceUsb, IconFolder, IconHeadphones, IconHistory, IconHome, IconInfoCircle, IconList, IconLoader2, IconLock, IconMovie, IconMusic, IconPalette, IconPhoto, IconPlayerPlay, IconPoint, IconRadio, IconRocket, IconServer, IconSettings, IconShieldLock, IconSparkles, IconSubtitles, IconTypography, IconUserCircle, IconUsers, IconWifi, IconWorld, IconX } from '@tabler/icons-react'
import { Badge, Button, Checkbox, Input, Modal, SwitchControl } from '@kinora/components/design-system'
import { classicMaterial, defaultSpatialMaterial, readMaterialEnvironment, resolveMaterial } from '@kinora/lib/material'
import { addFixtureOnce, beginEasyDraft, buildEasyPath, cancelDraft, directionalFocusIndex, INTERESTS, leaveDraft as leaveSetupDraft, patchSourceDraft, resumeDraft as resumeSetupDraft, validateExampleAddress } from './flow.mjs'

const KEY = 'kinora.onboardingPrototype.v1'
const Tabler = { IconAdjustmentsHorizontal, IconAlertTriangle, IconArrowsExchange, IconBook, IconBooks, IconBroadcast, IconBuildingBroadcastTower, IconCheck, IconChevronRight, IconCircleCheck, IconClock, IconCloudOff, IconDatabase, IconDeviceRemote, IconDeviceTv, IconDeviceUsb, IconFolder, IconHeadphones, IconHistory, IconHome, IconInfoCircle, IconList, IconLoader2, IconLock, IconMovie, IconMusic, IconPalette, IconPhoto, IconPlayerPlay, IconPoint, IconRadio, IconRocket, IconServer, IconSettings, IconShieldLock, IconSparkles, IconSubtitles, IconTypography, IconUserCircle, IconUsers, IconWifi, IconWorld, IconX }
const FAMILY = {
  'live-tv': ['Add Live TV', 'IconDeviceTv'], films: ['Add films and series', 'IconMovie'], radio: ['Set up radio', 'IconRadio'],
  music: ['Explore music', 'IconMusic'], podcasts: ['Add a podcast feed', 'IconBroadcast'], audiobooks: ['Explore audiobooks', 'IconHeadphones'], books: ['Add books', 'IconBook'],
}
const INTEGRATIONS = [
  ['media-server', 'Plex, Jellyfin and Emby', 'Personal media server', 'Partially implemented', 'IconServer'],
  ['tracking', 'Trakt', 'Watch tracking and list sync', 'Requires verification', 'IconArrowsExchange'],
  ['metadata', 'TMDb, TVmaze and TVDB', 'Metadata and artwork', 'Requires verification', 'IconPhoto'],
  ['catalogues', 'Podcasts and OPDS', 'Feeds and catalogues', 'Implemented paths', 'IconBooks'],
  ['subtitles', 'Subtitle services', 'Languages and subtitle search', 'Requires verification', 'IconSubtitles'],
  ['history', 'Listening history', 'History sync', 'Proposed', 'IconHistory'],
  ['music', 'Spotify and Last.fm', 'Music services', 'Proposed', 'IconMusic'],
  ['cloud', 'Cloud storage', 'Remote backup', 'Unavailable', 'IconCloudOff'],
]
const GROUPS = [
  ['Personal and home', [['appearance', 'Appearance', 'Current theme and viewing comfort', 'Prototype only'], ['accessibility', 'Accessibility', 'Text, contrast, motion and transparency', 'Prototype only'], ['household', 'Household profiles', 'Local profiles and family controls', 'Fixture only']]],
  ['Libraries and sources', [['library', 'Media libraries', 'Folders, mounted storage and servers', 'Fixture only'], ['live-tv', 'Live TV sources', 'Playlist, provider and optional guide', 'Fixture only'], ['family', 'Music, radio, podcasts and books', 'Family-specific source paths', 'Mixed support'], ['integrations', 'Accounts and integrations', 'Scope, status and disconnect', 'Review']]],
  ['Playback and devices', [['playback', 'Playback preferences', 'Subtitles and viewing preferences', 'Prototype only'], ['audio', 'Audio and speakers', 'Output is not reported', 'Unverified'], ['video', 'Video and displays', 'Display is not reported', 'Unverified'], ['devices', 'Devices and input', 'Pairing needs platform verification', 'Review'], ['microphone', 'Microphone and voice', 'Future capability; no permission requested', 'Unavailable']]],
  ['Privacy and recovery', [['privacy', 'Privacy and permissions', 'Review access before requesting it', 'Disclosure only'], ['backup', 'Backup and restoration', 'Inspect a synthetic fixture', 'Fixture only'], ['storage', 'Storage', 'Browser capacity is not reported', 'Unverified']]],
]
const NAV_ICON = { appearance: 'IconPalette', accessibility: 'IconTypography', household: 'IconUsers', library: 'IconFolder', 'live-tv': 'IconDeviceTv', family: 'IconBooks', integrations: 'IconWorld', playback: 'IconDeviceRemote', audio: 'IconHeadphones', video: 'IconDeviceTv', devices: 'IconWifi', microphone: 'IconBroadcast', privacy: 'IconShieldLock', backup: 'IconHistory', storage: 'IconDatabase' }

const fresh = () => ({
  route: 'welcome', mode: 'easy', step: 'interests', interests: ['live-tv'], household: false, accessibility: false,
  familyType: 'Films and series', locations: [], fixtures: [], deferred: [], integrations: {},
  prefs: { highContrast: false, largeText: false, reduceMotion: false, reduceTransparency: false },
  tvMode: false, paused: false, complete: false, setupStatus: 'not_started', lastRoute: 'easy', lastStep: 'review', lastTask: '', sourceDrafts: {},
})
function readDraft() {
  try { const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (saved) delete saved.backupPreview; return saved ? { ...fresh(), ...saved, route: 'welcome', setupStatus: saved.setupStatus || (saved.paused ? 'paused' : saved.complete ? 'completed' : 'not_started') } : fresh() }
  catch { return fresh() }
}
function Icon({ name, size = 20, className }) {
  const Glyph = Tabler[name] || Tabler.IconPoint
  return <Glyph className={className} size={size} stroke={1.8} aria-hidden="true" focusable="false" />
}
function Action({ children, kind = 'secondary', className = '', ...props }) {
  return <Button variant={kind} size="large" className={`op-action ${className}`} data-tv-focusable="true" {...props}>{children}</Button>
}
function Choice({ checked, icon, title, detail, onClick, compact = false }) {
  return <button type="button" className={`op-choice ${checked ? 'is-selected' : ''} ${compact ? 'is-compact' : ''}`} aria-pressed={checked} data-tv-focusable="true" onClick={onClick}><span className="op-choice-icon"><Icon name={icon} /></span><span className="op-choice-copy"><strong>{title}</strong>{detail && <small>{detail}</small>}</span><span className="op-check" aria-hidden="true">{checked && <Icon name="IconCheck" size={14} />}</span></button>
}
function Status({ children, tone = 'neutral' }) { return <Badge className="op-status" tone={({ success: 'emerald', warning: 'amber', danger: 'crimson', info: 'blue', neutral: 'slate' })[tone]}>{children}</Badge> }
function Heading({ eyebrow, title, children }) { return <div className="op-heading"><p className="op-eyebrow">{eyebrow}</p><h1>{title}</h1>{children && <p className="op-lede">{children}</p>}</div> }

function PrototypeAppearance({ reduceTransparency }) {
  const [choice, setChoice] = useState('spatial')
  const material = resolveMaterial(
    choice === 'classic' ? classicMaterial : defaultSpatialMaterial,
    readMaterialEnvironment(reduceTransparency),
  )
  const preview = material.surfaces.homeControls.effective
  return <>
    <Heading eyebrow="PERSONALISATION" title="Preview your appearance">Compare two looks on the same scene. This preview changes no Kinora settings.</Heading>
    <div className="op-settings" role="group" aria-label="Appearance presets">
      <Choice checked={choice === 'spatial'} icon="IconSparkles" title="Spatial Glass" detail="Adaptive optical material" onClick={() => setChoice('spatial')} />
      <Choice checked={choice === 'classic'} icon="IconPalette" title="Kinora Classic" detail="Solid material" onClick={() => setChoice('classic')} />
    </div>
    <section className="op-appearance-material-scene" aria-label="Appearance preview" style={material.tokens}>
      <div className="op-appearance-material material-surface" data-material-surface="homeControls">
        <strong>{choice === 'classic' ? 'Kinora Classic' : 'Spatial Glass'}</strong>
        <small role="status">Effective: {preview.tier}; backdrop blur {preview.blur} px</small>
      </div>
    </section>
    <Button variant="secondary" onClick={() => setChoice('spatial')} disabled={choice === 'spatial'}>Revert preview</Button>
  </>
}

function BackupFixturePreview() {
  const [preview, setPreview] = useState('idle')
  return <div className="op-two-panel">
    <section className="op-panel">
      <h2>Backup fixture</h2><p>Use a synthetic preview. No file is read.</p>
      <div className="op-actions">
        <Action onClick={() => setPreview('ready')}>Load sample backup</Action>
        <Action onClick={() => setPreview('unreadable')}>Preview unreadable sample</Action>
      </div>
      {preview === 'ready' && <div className="op-result success" role="status"><Icon name="IconCircleCheck" />Example settings and source records are ready to review. Nothing was applied.</div>}
      {preview === 'unreadable' && <div className="op-result failure" role="alert"><Icon name="IconAlertTriangle" />This example backup cannot be read. Nothing was restored. Load the readable sample or cancel the preview.</div>}
    </section>
    <section className="op-panel">
      <h2>Restore action</h2><Status tone="warning">NOT APPLIED</Status><p>Merge and replace behavior is undecided. Restore stays disabled.</p>
      <Action onClick={() => setPreview('idle')}>Cancel preview</Action>
    </section>
  </div>
}

export function Prototype() {
  const [s, setS] = useState(readDraft)
  const [modal, setModal] = useState(null)
  const [message, setMessage] = useState('')
  const [connection, setConnection] = useState('idle')
  const [task, setTask] = useState(s.task || '')
  const [returnRoute, setReturnRoute] = useState('welcome')
  const fixtureTimer = useRef(null)
  const fixtureToken = useRef(0)
  const pageRef = useRef(null)

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...s, route: 'welcome', lastRoute: s.route === 'welcome' ? s.lastRoute : s.route, lastStep: s.route === 'welcome' ? s.lastStep : s.step, lastTask: s.route === 'task' ? task : s.lastTask })) } catch { /* In-memory prototype remains available. */ } }, [s, task])
  useEffect(() => () => { fixtureToken.current += 1; window.clearTimeout(fixtureTimer.current) }, [])
  useEffect(() => { window.scrollTo(0, 0); const heading = pageRef.current?.querySelector('h1'); heading?.setAttribute('tabindex', '-1'); heading?.focus({ preventScroll: true }) }, [s.route, s.step, task])
  const path = useMemo(() => buildEasyPath(s), [s.interests, s.household, s.accessibility, s.editingInterests])
  const index = Math.max(0, path.indexOf(s.step))
  const interest = s.route === 'task'
    ? ({ library: 'films', 'live-tv': 'live-tv' }[task] || (INTERESTS.some((item) => item.id === task) ? task : ''))
    : s.step.startsWith('source:') ? s.step.slice(7) : ''
  const progress = Math.round(((index + 1) / path.length) * 100)
  const onWelcome = s.route === 'welcome', onEasy = s.route === 'easy', onAdvanced = s.route === 'advanced' || s.route === 'task'
  const form = s.sourceDrafts?.[interest] || { address: '', location: 'Local folder', guide: false }

  function update(patch) { setS((prev) => ({ ...prev, ...patch })) }
  function pref(patch) { setS((prev) => ({ ...prev, prefs: { ...prev.prefs, ...patch } })) }
  function invalidateFixture() { fixtureToken.current += 1; window.clearTimeout(fixtureTimer.current); setConnection('idle') }
  function patchForm(patch) { invalidateFixture(); setMessage(''); setS((prev) => ({ ...prev, sourceDrafts: patchSourceDraft(prev.sourceDrafts || {}, interest, { ...form, ...patch }) })) }
  function setForm(patch) { patchForm(typeof patch === 'function' ? patch(form) : patch) }
  function go(route) { invalidateFixture(); setConnection('idle'); setMessage(''); if (route === 'welcome' && s.setupStatus === 'in_progress') setS((prev) => cancelDraft(prev)); else update({ route }) }
  function beginEasy() { invalidateFixture(); setMessage(''); setS((prev) => beginEasyDraft(prev)) }
  function beginAdvanced() { update({ route: 'advanced', mode: 'advanced', setupStatus: 'in_progress', paused: false, complete: false }) }
  function back() {
    if (s.route === 'easy') {
      const i = Math.max(0, path.indexOf(s.step))
      if (!i) return go('welcome')
      invalidateFixture()
      setMessage('')
      return update({ step: path[i - 1] })
    }
    if (s.route === 'task') return go('advanced')
    go('welcome')
  }
  function advance(patch = {}) { invalidateFixture(); setMessage(''); const p = buildEasyPath(s), i = Math.max(0, p.indexOf(s.step)); update({ ...patch, step: p[Math.min(i + 1, p.length - 1)], route: 'easy', mode: 'easy', editingInterests: false, lastRoute: 'easy' }) }
  function next() { advance(interest ? { deferred: s.deferred.filter((id) => id !== interest) } : {}) }
  function defer() { advance({ deferred: addFixtureOnce(s.deferred, interest || s.step) }) }
  function addFixture() {
    update({ fixtures: addFixtureOnce(s.fixtures, `fixture-${interest}`), deferred: s.deferred.filter((id) => id !== interest) })
    setConnection(s.route === 'task' ? 'idle' : 'success')
    if (s.route === 'task') setMessage(`${FAMILY[interest]?.[0] || 'Media'} fixture added to this prototype review.`)
    else next()
  }
  function saveLeave() { invalidateFixture(); setS((prev) => leaveSetupDraft(prev)); setMessage(s.setupStatus === 'in_progress' ? 'Draft saved in this browser tab only.' : 'Setup deferred. Your choices stay in this browser tab.') }
  function switchMode(mode) { invalidateFixture(); setConnection('idle'); setMessage(''); update(mode === 'advanced' ? { route: 'advanced', mode, setupStatus: 'in_progress', paused: false } : { route: 'easy', mode, step: path.includes(s.step) ? s.step : buildEasyPath(s)[0], setupStatus: 'in_progress', paused: false }) }
  function toggleInterest(id) { update({ interests: s.interests.includes(id) ? s.interests.filter((x) => x !== id) : [...s.interests, id] }) }
  function toggleWelcomeInterests(ids) { setS((prev) => { const allSelected = ids.every((id) => prev.interests.includes(id)); return { ...prev, interests: allSelected ? prev.interests.filter((id) => !ids.includes(id)) : [...new Set([...prev.interests, ...ids])] } }) }
  function fixtureCheck(label, result = 'success') {
    invalidateFixture()
    setConnection('loading'); setMessage('Checking a local prototype fixture. No network request is made.')
    const token = fixtureToken.current
    fixtureTimer.current = window.setTimeout(() => { if (token !== fixtureToken.current) return; setConnection(result); setMessage(result === 'success' ? `Prototype fixture: ${label} is ready. No real connection was made.` : `Prototype fixture: ${label} did not respond. Retry, edit, or skip.`) }, 350)
  }
  function selectLocalFixture(copy) { invalidateFixture(); setMessage(copy) }
  function cancelFixture() { invalidateFixture(); setConnection('cancelled'); setMessage('Preview cancelled. No connection was made.') }
  function restart() { invalidateFixture(); try { sessionStorage.removeItem(KEY) } catch { /* No Kinora data is stored. */ } setS(fresh()); setMessage(''); setConnection('idle') }
  function openTask(id) { setTask(id); go('task'); update({ task: id, lastRoute: 'task', lastTask: id }) }
  function openAccessibility() { setReturnRoute(s.route); go('accessibility') }
  function resumeDraft() { invalidateFixture(); setMessage(''); setS((prev) => resumeSetupDraft(prev)) }

  function sourceBlock() {
    const [title, icon] = FAMILY[interest] || ['Choose a source', 'IconFolder']
    const already = s.fixtures.includes(`fixture-${interest}`)
    return <>
      <div className="op-source-banner"><Icon name={icon} /><div><small>Development fixture only. No provider, folder or device is contacted.</small></div><Status tone="info">SIMULATED</Status></div>
      {interest === 'films' ? <div className="op-two-panel">
        <section className="op-panel"><h2>Where is it stored?</h2><p>Choose a location first. Network shares must already be mounted by your operating system.</p>{['Local folder', 'External drive', 'Mounted network share', 'Media server'].map((v) => <Choice key={v} compact checked={form.location === v} icon={v === 'Media server' ? 'IconServer' : v.includes('network') ? 'IconWifi' : v.includes('drive') ? 'IconDeviceUsb' : 'IconFolder'} title={v} detail={v === 'Media server' ? 'Plex, Jellyfin or Emby' : 'Prototype fixture path only'} onClick={() => setForm((old) => ({ ...old, location: v }))} />)}</section>
        <section className="op-panel"><h2>Classify this library</h2><div className="op-segment">{['Films and series', 'Films', 'Series'].map((v) => <button key={v} className={s.familyType === v ? 'is-active' : ''} aria-pressed={s.familyType === v} onClick={() => update({ familyType: v })} data-tv-focusable="true">{v}</button>)}</div>{form.location === 'Media server' ? <><Input label="Server address" value={form.address} onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))} placeholder="https://media.example" helperText="Reserved example host only; no request is sent." /><Action onClick={() => { const error = validateExampleAddress(form.address); setMessage(error); if (!error) fixtureCheck('media server') }}>Preview connection</Action></> : <div className="op-folder-row"><Icon name="IconFolder" /><div><strong>{s.locations.join(', ') || 'No folder selected'}</strong><small>No picker, file read or scan is started.</small></div><Action onClick={() => update({ locations: addFixtureOnce(s.locations, form.location === 'External drive' ? '/Demo/External/Films' : form.location === 'Mounted network share' ? '/Demo/Mounted/Films' : '/Demo/Films') })}>Add fixture location</Action></div>}{s.locations.length > 0 && <button className="op-text-action" onClick={() => update({ locations: s.locations.slice(0, -1) })}>Remove last fixture location</button>}</section>
      </div> : null}
      {interest === 'live-tv' && <div className="op-two-panel"><section className="op-panel"><h2>Choose a TV source</h2>{['M3U playlist', 'Provider account'].map((v) => <Choice key={v} compact checked={(form.source || 'M3U playlist') === v} icon={v.includes('Provider') ? 'IconBuildingBroadcastTower' : 'IconList'} title={v} detail={v.includes('Provider') ? 'Support requires verification' : 'Import does not confirm playback'} onClick={() => setForm((old) => ({ ...old, source: v }))} />)}<Checkbox checked={form.guide} onChange={(e) => setForm((old) => ({ ...old, guide: e.target.checked }))} label="Add an optional programme guide" description="Guide import and stream playback are separate." />{form.guide && <Input label="Example programme guide" value={form.guideAddress || ''} onChange={(e) => setForm((old) => ({ ...old, guideAddress: e.target.value }))} placeholder="https://guide.example/guide.xml" helperText="Optional. Uses a reserved .example address only." />}</section><section className="op-panel"><h2>Example playlist address</h2><Input label="Playlist address" value={form.address} onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))} placeholder="https://playlist.example/list.m3u" helperText="Only .example addresses are accepted." />{message && <p className="op-error" role="alert">{message}</p>}<Action onClick={() => { const error = validateExampleAddress(form.address) || (form.guide ? validateExampleAddress(form.guideAddress || '') : ''); setMessage(error); if (!error) fixtureCheck('playlist import', form.source === 'Provider account' ? 'failure' : 'success') }}>Preview import</Action></section></div>}
      {interest === 'radio' && <div className="op-two-panel"><section className="op-panel"><h2>Browse radio</h2><p>Browsing is separate from guaranteed playback.</p><Status tone="success">BROWSE EXPERIENCE</Status></section><section className="op-panel"><h2>Add a station fixture</h2><Input label="Station address" value={form.address} onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))} placeholder="https://radio.example/stream" />{message && <p className="op-error" role="alert">{message}</p>}<Action onClick={() => { const error = validateExampleAddress(form.address); setMessage(error); if (!error) fixtureCheck('radio station') }}>Preview station</Action></section></div>}
      {interest === 'podcasts' && <div className="op-two-panel"><section className="op-panel"><h2>Subscribe by address</h2><Input label="Podcast feed" value={form.address} onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))} placeholder="https://podcast.example/feed.xml" helperText="Reserved example host only." />{message && <p className="op-error" role="alert">{message}</p>}<Action onClick={() => { const error = validateExampleAddress(form.address); setMessage(error); if (!error) fixtureCheck('podcast feed') }}>Preview feed</Action></section><section className="op-panel"><h2>Import a list</h2><p>OPML is represented by a local fixture. No file picker is opened.</p><Action onClick={() => selectLocalFixture('Prototype fixture: 3 example feeds are ready to review.')}>Load OPML fixture</Action></section></div>}
      {interest === 'books' && <div className="op-two-panel"><section className="op-panel"><h2>Book files</h2><p>Use a synthetic sample, not a personal file.</p><Action onClick={() => selectLocalFixture('Prototype fixture: example.epub is ready. No file was opened.')}>Use sample book file</Action></section><section className="op-panel"><h2>OPDS catalogue</h2><Input label="Catalogue address" value={form.address} onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))} placeholder="https://books.example/opds" />{message && <p className="op-error" role="alert">{message}</p>}<Action onClick={() => { const error = validateExampleAddress(form.address); setMessage(error); if (!error) fixtureCheck('OPDS catalogue') }}>Preview catalogue</Action></section></div>}
      {['music', 'audiobooks'].includes(interest) && <section className="op-panel op-discovery"><h2>{interest === 'music' ? 'Music discovery' : 'Audiobook library'}</h2><p>{interest === 'music' ? 'Browse discovery surfaces. A music account or playback connection is not available here.' : 'Browse supported files. Playback depends on a verified player path.'}</p><Status tone="warning">{interest === 'music' ? 'NO PLAYBACK CONNECTOR' : 'PLAYBACK NEEDS VERIFICATION'}</Status></section>}
      {message && connection !== 'idle' && <div className={`op-result op-result-with-actions ${connection}`} role="status"><Icon name={connection === 'success' ? 'IconCircleCheck' : connection === 'loading' ? 'IconLoader2' : 'IconAlertTriangle'} /><span className="op-result-copy">{message}</span><div className="op-result-actions">{connection === 'loading' ? <Action onClick={cancelFixture}>Cancel preview</Action> : connection === 'failure' ? <><Action onClick={() => fixtureCheck(title, 'success')}>Retry fixture</Action><Action onClick={cancelFixture}>Cancel</Action></> : connection === 'cancelled' ? <Action onClick={() => { setConnection('idle'); setMessage('') }}>Dismiss</Action> : <><Action onClick={addFixture}>Add fixture to review</Action><Action onClick={cancelFixture}>Cancel</Action></>}</div></div>}
      {already && <div className="op-result success"><Icon name="IconCircleCheck" />This fixture is already in your review. Going back will not add it twice.</div>}
    </>
  }

  function preferences() {
    return <div className="op-settings">{[['largeText', 'Larger text', 'Increase text size in this prototype only.'], ['highContrast', 'Higher contrast', 'Strengthen text, focus and surface separation.'], ['reduceMotion', 'Reduce motion', 'Turn off nonessential transitions.'], ['reduceTransparency', 'Reduce transparency', 'Use opaque surfaces.']].map(([id, label, desc]) => <SwitchControl key={id} checked={s.prefs[id]} onChange={(v) => pref({ [id]: v })} label={label} description={desc} />)}</div>
  }

  function household() {
    return <div className="op-two-panel"><section className="op-panel"><h2>This device</h2><p>Profiles are optional and local in this prototype.</p><div className="op-profile"><Icon name="IconUserCircle" /><div><strong>Primary profile</strong><small>No Kinora account.</small></div><Status tone="success">CURRENT</Status></div><Action onClick={() => update({ fixtureProfile: 'Family profile' })}>Add a prototype profile</Action>{s.fixtureProfile && <div className="op-profile"><Icon name="IconUsers" /><div><strong>Family profile</strong><small>Fixture only; no profile was created.</small></div><Button variant="ghost" onClick={() => update({ fixtureProfile: '' })}>Remove</Button></div>}</section><section className="op-panel"><h2>Family controls</h2><Checkbox checked={Boolean(s.kidsMode)} onChange={(e) => update({ kidsMode: e.target.checked })} label="Preview Kids Mode" description="No PIN is saved or changed." /><Status tone="warning">PIN FLOW NOT ACTIVE</Status></section></div>
  }

  function review() {
    const selected = INTERESTS.filter((i) => s.interests.includes(i.id))
    return <><div className="op-review-list">{selected.length ? selected.map((item) => <div className="op-review-row" key={item.id}><span><Icon name={item.icon} /></span><div><strong>{item.label}</strong><small>{s.fixtures.includes(`fixture-${item.id}`) ? 'Prototype fixture added; no provider connection.' : s.deferred.includes(item.id) ? 'Deferred; return later.' : 'No source connected.'}</small></div><Status tone={s.fixtures.includes(`fixture-${item.id}`) ? 'success' : 'neutral'}>{s.fixtures.includes(`fixture-${item.id}`) ? 'FIXTURE' : s.deferred.includes(item.id) ? 'DEFERRED' : 'NOT CONNECTED'}</Status><Button variant="ghost" onClick={() => update({ step: `source:${item.id}` })}>Edit</Button></div>) : <div className="op-empty"><Icon name="IconSparkles" /><strong>Explore first, configure later</strong><span>No interests selected. This is a complete setup choice.</span></div>}</div><div className="op-actions"><Button variant="secondary" onClick={() => update({ step: 'interests', editingInterests: true })}>Edit interests</Button></div><div className="op-review-note"><Icon name="IconInfoCircle" /><p>Finishing records this prototype journey in this tab only. It does not add sources, scan folders or change Kinora settings.</p></div></>
  }

  function renderEasy() {
    if (s.step === 'interests') return <><Heading eyebrow="YOUR EXPERIENCE" title="What would you like to bring together?">Choose as many as you like. Only matching setup steps will follow.</Heading><div className="op-interest-grid">{INTERESTS.map((i) => <Choice key={i.id} checked={s.interests.includes(i.id)} icon={i.icon} title={i.label} detail={i.detail} onClick={() => toggleInterest(i.id)} />)}</div><div className="op-inline-options"><Checkbox checked={s.household} onChange={(e) => update({ household: e.target.checked })} label="Set up a household profile" description="Optional. Profiles stay in this prototype tab." /><Checkbox checked={s.accessibility} onChange={(e) => update({ accessibility: e.target.checked })} label="Review accessibility options" description="Optional and revisitable later." /></div><button className="op-text-action" onClick={() => setModal({ kind: 'journeys' })}>Try a sample journey</button></>
    if (interest) return <><Heading eyebrow="ADD MEDIA" title={FAMILY[interest][0]}>This step is optional. Example fixtures show the interaction; no service or device is contacted.</Heading>{sourceBlock()}</>
    if (s.step === 'household') return <><Heading eyebrow="HOUSEHOLD" title="Profiles are optional">Create only the profiles you need. Kinora accounts are not required.</Heading>{household()}</>
    if (s.step === 'accessibility') return <><Heading eyebrow="ACCESSIBILITY" title="Make Kinora comfortable">These preferences affect this prototype tab only.</Heading>{preferences()}</>
    if (s.step === 'review') return <><Heading eyebrow="REVIEW" title="Your choices are ready to review">Prototype fixtures are for review only; no real source is connected.</Heading>{review()}</>
    return null
  }

  function renderAdvanced() {
    const selected = INTERESTS.filter((item) => s.interests.includes(item.id))
    return <div className="op-studio-home">
      <div className="op-studio-home-main">
        <div className="op-studio-intro"><p className="op-eyebrow">SPATIAL CONFIGURATION STUDIO</p><h1>Welcome to Kinora</h1><p className="op-studio-subtitle">Configure your media centre your way.</p><p>Choose a guided path, restore a saved setup, or continue directly into the configuration sections. Optional services connect only when you choose.</p></div>
        <div className="op-mode-list" role="group" aria-label="Choose a setup path">
          <button className="op-mode-row" onClick={() => switchMode('easy')} data-tv-focusable="true"><span className="op-mode-icon"><Icon name="IconSparkles" /></span><span><strong>Easy Setup</strong><small>Get started quickly with recommended settings.</small></span><span className="op-mode-indicator" /><Icon name="IconChevronRight" /></button>
          <button className="op-mode-row is-selected" onClick={() => openTask('appearance')} data-tv-focusable="true"><span className="op-mode-icon"><Icon name="IconSettings" /></span><span><strong>Advanced Setup</strong><small>Configure appearance, playback, sources and more.</small></span><span className="op-mode-indicator" /><Icon name="IconChevronRight" /></button>
          <button className="op-mode-row" onClick={() => go('restore')} data-tv-focusable="true"><span className="op-mode-icon"><Icon name="IconHistory" /></span><span><strong>Restore a backup</strong><small>Inspect a synthetic backup preview.</small></span><span className="op-mode-indicator" /><Icon name="IconChevronRight" /></button>
          <button className="op-mode-row" onClick={() => go('samples')} data-tv-focusable="true"><span className="op-mode-icon"><Icon name="IconSparkles" /></span><span><strong>Explore sample content</strong><small>Look around without connecting a source.</small></span><span className="op-mode-indicator" /><Icon name="IconChevronRight" /></button>
          <button className="op-mode-row" onClick={saveLeave} data-tv-focusable="true"><span className="op-mode-icon"><Icon name="IconX" /></span><span><strong>Set up later</strong><small>Return to Kinora when you are ready.</small></span><span className="op-mode-indicator" /><Icon name="IconChevronRight" /></button>
        </div>
        <div className="op-studio-home-bottom">
          <section className="op-studio-activities"><h2>Optional activities</h2><p>Choose media you may want to add. Change these later.</p><div>{INTERESTS.filter((item) => ['live-tv', 'films', 'music', 'radio', 'podcasts', 'books'].includes(item.id)).map((item) => <button key={item.id} className={s.interests.includes(item.id) ? 'is-selected' : ''} aria-pressed={s.interests.includes(item.id)} onClick={() => toggleInterest(item.id)}><Icon name={item.icon} /><span>{item.label}</span>{s.interests.includes(item.id) && <Icon name="IconCheck" size={16} />}</button>)}</div></section>
          <section className="op-studio-next"><h2>What happens next</h2><ol><li><span>1</span><div><strong>Choose your setup</strong><small>Guided or hands-on.</small></div></li><li><span>2</span><div><strong>Add your sources</strong><small>Only the ones you choose.</small></div></li><li><span>3</span><div><strong>Review the result</strong><small>Nothing connects in this preview.</small></div></li></ol></section>
        </div>
        <div className="op-studio-home-footer"><Button variant="ghost" onClick={() => go('welcome')}>Cancel</Button><Action kind="primary" onClick={() => openTask('appearance')}>Continue to Spatial Configuration <Icon name="IconChevronRight" /></Action></div>
      </div>
      <aside className="op-studio-preview"><p className="op-eyebrow">SETUP PREVIEW</p><h2>This shows what the selected path will configure.</h2><div className="op-path-pill"><Icon name="IconSettings" />Path: Advanced Setup</div><h3>IN THIS PREVIEW</h3><ul><li><Icon name="IconCheck" />Appearance and viewing comfort</li><li><Icon name="IconCheck" />Sources you choose to review</li><li><Icon name="IconCheck" />Optional services and devices</li><li><Icon name="IconCheck" />A final review before completion</li></ul><div className="op-preview-sample"><img src="/low-orbit.jpg" alt="Illustrative sample artwork for Low Orbit" /><div><span>SAMPLE CATALOGUE</span><strong>Low Orbit</strong><small>Sample film · no playback</small></div><Status tone="warning">SAMPLE</Status></div><p className="op-studio-disclaimer">Illustrative only. No configuration or provider changes are made.</p></aside>
    </div>
  }

  function renderIntegrations() {
    return <><Heading eyebrow="ACCOUNTS AND SERVICES" title="Connect only what you need">Each service has a purpose and permission. Every outcome here is a local fixture.</Heading><div className="op-integration-list">{INTEGRATIONS.map(([id, title, kind, maturity, icon]) => { const state = s.integrations[id] || ''; const unavailable = maturity === 'Unavailable'; return <div className="op-integration-row" key={id}><span className="op-task-icon"><Icon name={icon} /></span><div className="op-task-copy"><strong>{title}</strong><small>{kind} · {maturity}</small></div><Status tone={state === 'simulated' ? 'success' : state === 'failed' || unavailable || maturity === 'Proposed' || maturity.includes('verification') ? 'warning' : 'neutral'}>{state === 'simulated' ? 'SIMULATED' : state === 'failed' ? 'RETRY AVAILABLE' : maturity.toUpperCase()}</Status>{state === 'simulated' ? <Button variant="ghost" onClick={() => update({ integrations: { ...s.integrations, [id]: '' } })}>Disconnect</Button> : <Button variant="secondary" disabled={unavailable} onClick={() => setModal({ kind: 'integration', id, title, integrationKind: kind })}>{unavailable ? 'Unavailable' : state === 'failed' ? 'Reconnect' : 'Review scope'}</Button>}</div> })}</div></>
  }

  function renderTaskContent() {
    if (task === 'integrations') return renderIntegrations()
    if (task === 'appearance') return <PrototypeAppearance reduceTransparency={s.prefs.reduceTransparency} />
    if (['accessibility', 'playback'].includes(task)) return <><Heading eyebrow="PERSONALISATION" title="Keep your preferences yours">These controls affect this prototype tab only.</Heading>{preferences()}</>
    if (task === 'household') return <><Heading eyebrow="HOUSEHOLD" title="Profiles are optional">No Kinora account is required.</Heading>{household()}</>
    if (task === 'library' || task === 'live-tv') { const item = task === 'library' ? 'films' : 'live-tv'; return <><Heading eyebrow="MEDIA SOURCES" title={FAMILY[item][0]}>Choose a fixture path. No scan or request is made.</Heading>{sourceBlock()}</> }
    if (task === 'family') return <><Heading eyebrow="MEDIA FAMILIES" title="Choose a catalogue or source">The next step depends on the family.</Heading><div className="op-interest-grid">{INTERESTS.filter((i) => ['radio', 'music', 'podcasts', 'audiobooks', 'books'].includes(i.id)).map((i) => <Choice key={i.id} checked={s.interests.includes(i.id)} icon={i.icon} title={i.label} detail={i.detail} onClick={() => setTask(i.id)} />)}</div></>
    if (['radio', 'music', 'podcasts', 'audiobooks', 'books'].includes(task)) return <><Heading eyebrow="MEDIA SOURCES" title={FAMILY[task][0]}>Choose a fixture path. No scan or request is made.</Heading>{sourceBlock()}</>
    if (task === 'audio') return <><Heading eyebrow="AUDIO AND SPEAKERS" title="Capability is not reported">Preferences, detection and effective output remain separate.</Heading><div className="op-capabilities">{[['Output device', 'Detected: not reported'], ['Speaker layout', 'Detected: not detected'], ['PCM or passthrough', 'Requested: not requested'], ['Current output', 'Observed: not reported'], ['Calibration', 'Unavailable in this prototype']].map(([a, b]) => <div key={a}><Icon name="IconHeadphones" /><span><strong>{a}</strong><small>{b}</small></span><Status tone="warning">UNVERIFIED</Status></div>)}</div><p className="op-muted">Player Control Hub remains the location for software audio controls. No hardware API is called.</p></>
    if (task === 'video') return <><Heading eyebrow="VIDEO AND DISPLAYS" title="Display capabilities are not reported">A preference does not prove it is applied or effective.</Heading><div className="op-settings"><SwitchControl checked={Boolean(s.prefs.captions)} onChange={(v) => pref({ captions: v })} label="Prefer subtitles when available" description="Prototype preference only." /><SwitchControl checked={Boolean(s.prefs.audioDescription)} onChange={(v) => pref({ audioDescription: v })} label="Prefer audio description" description="No display or stream is inspected." /></div><Status tone="warning">HDR AND REFRESH RATE: UNVERIFIED</Status></>
    if (task === 'devices') return <><Heading eyebrow="DEVICES AND INPUT" title="Pair only a verified device">No pairing session has started and no devices have been discovered.</Heading><div className="op-review-note"><Icon name="IconDeviceRemote" /><p>Pairing requires an explicit action and platform confirmation. This prototype does not scan a network.</p></div><Action onClick={() => setModal({ kind: 'permission', pairing: true })}>Review pairing disclosure</Action></>
    if (task === 'microphone') return <><Heading eyebrow="MICROPHONE AND VOICE" title="Unavailable in this build">No microphone permission has been requested. Voice control and external agents remain future capabilities.</Heading><Status tone="warning">NOT REQUESTED · UNAVAILABLE</Status></>
    if (task === 'privacy') return <><Heading eyebrow="PRIVACY" title="Review access before each action">Nothing has been requested or sent.</Heading><div className="op-review-note"><Icon name="IconShieldLock" /><p>Folder access comes from the system picker. External services explain their scope. You can cancel or disconnect.</p></div><Action onClick={() => setModal({ kind: 'permission' })}>Review permission disclosure</Action></>
    if (task === 'backup') return <><Heading eyebrow="BACKUP AND RESTORE" title="Inspect a prototype backup">No file picker is opened and no data is changed.</Heading><BackupFixturePreview /></>
    if (task === 'storage') return <><Heading eyebrow="STORAGE" title="Capacity is not reported">Browser preview does not read host storage.</Heading><Status tone="warning">UNAVAILABLE IN BROWSER</Status></>
    return <><Heading eyebrow="PLAYBACK" title="Playback preferences">Settings stay separate from observed capabilities.</Heading>{preferences()}</>
  }

  function renderTask() {
    const details = {
      appearance: ['Appearance', 'Preview theme and viewing comfort. No theme is saved to Kinora.'], accessibility: ['Accessibility', 'Preview text, contrast, motion and transparency settings in this tab.'], household: ['Profiles', 'Prototype profile rows only. Kinora profile storage is untouched.'], library: ['Media libraries', 'Folder and server paths are synthetic. No picker or media scan runs.'], 'live-tv': ['Live TV', 'Playlist and programme guide fixtures stay independent. Playback is not tested here.'], family: ['Media families', 'Music, radio, podcasts, audiobooks and books keep separate paths.'], integrations: ['Integrations', 'Review capability and permission scope before any real service is connected.'], playback: ['Playback', 'Preference controls do not verify device or stream capability.'], audio: ['Audio', 'Hardware detection is not reported by this browser preview.'], video: ['Video', 'Display capabilities and applied output are not reported.'], devices: ['Connected devices', 'No discovery or pairing request has started.'], microphone: ['Microphone and voice', 'Unavailable here. No microphone permission is requested.'], privacy: ['Privacy', 'No permissions or external service access are requested.'], backup: ['Backup and restoration', 'Sample backup preview only. Restore is disabled.'], storage: ['Storage', 'Host capacity is not available in a browser preview.']
    }
    const [title, description] = details[task] || ['Configuration summary', 'Review prototype selections before continuing.']
    return <div className="op-studio-task-layout"><section className="op-task-center">{renderTaskContent()}</section><aside className="op-studio-context"><p className="op-eyebrow">CURRENT SECTION</p><h2>{title}</h2><p>{description}</p><div className="op-context-preview"><span>THIS BROWSER TAB</span><strong>{s.fixtures.length ? 'Prototype fixtures saved' : 'No real connections'}</strong><small>{s.integrations && Object.values(s.integrations).some(Boolean) ? 'At least one service result is simulated.' : 'Kinora settings and services are unchanged.'}</small></div><div className="op-studio-selection"><span>Media interests</span><strong>{s.interests.length ? `${s.interests.length} selected` : 'None selected'}</strong>{s.interests.length > 0 && <ul>{INTERESTS.filter((item) => s.interests.includes(item.id)).map((item) => <li key={item.id}>{item.label}</li>)}</ul>}</div><Button variant="secondary" onClick={() => switchMode('easy')}>Use guided setup</Button></aside></div>
  }

  function renderMobileSectionPicker() {
    const activeSection = GROUPS.flatMap(([group, items]) => items.map(([id, title]) => ({ group, id, title }))).find((item) => item.id === task)
    const activeTitle = activeSection?.title || 'Workspace overview'
    function chooseSection(id) {
      const picker = document.querySelector('.op-mobile-section-picker')
      if (picker) picker.open = false
      if (id === 'overview') {
        setTask('')
        update({ route: 'advanced' })
      } else openTask(id)
    }
    return <details className="op-mobile-section-picker">
      <summary><span><small>SPATIAL CONFIGURATION</small><strong>{activeTitle}</strong></span><Icon name="IconChevronRight" /></summary>
      <div className="op-mobile-section-menu">
        <button className={!task ? 'is-active' : ''} aria-current={!task ? 'page' : undefined} onClick={() => chooseSection('overview')}><Icon name="IconHome" /><span>Workspace overview</span></button>
        {GROUPS.map(([group, items]) => <section key={group} aria-label={group}><h2>{group}</h2>{items.map(([id, title]) => <button key={id} className={task === id ? 'is-active' : ''} aria-current={task === id ? 'page' : undefined} onClick={() => chooseSection(id)}><Icon name={NAV_ICON[id] || 'IconSettings'} /><span>{title}</span>{task === id && <Icon name="IconCheck" size={16} />}</button>)}</section>)}
      </div>
    </details>
  }

  function renderSamples() { return <><Heading eyebrow="SAMPLE CONTENT" title="Explore without connecting a source">Illustrative items only. They are not playable and do not enter personal history.</Heading><div className="op-sample-list">{[['Films', 'The Quiet Atlas'], ['Series', 'Harbour Light'], ['Live TV', 'Channel preview']].map(([family, title]) => <div className="op-sample-row" key={title}><span className="op-task-icon"><Icon name={family === 'Films' ? 'IconMovie' : family === 'Series' ? 'IconDeviceTv' : 'IconBroadcast'} /></span><div><strong>{title}</strong><small>{family} · sample detail only</small></div><Status tone="warning">SAMPLE · NO PLAYBACK</Status><Button variant="ghost" onClick={() => setMessage(`${title}: no playback or history entry was created.`)}>Open detail</Button></div>)}</div></> }
  function renderRestore() { return <><Heading eyebrow="RESTORE" title="Inspect before restoring">The preview is read-only. No current data is changed.</Heading><BackupFixturePreview /></> }
  function renderComplete() { return <div className="op-complete"><span><Icon name="IconCheck" size={26} /></span><Heading eyebrow="PROTOTYPE JOURNEY COMPLETE" title="Your starting point is ready">This is a review of your choices, not a real Kinora configuration.</Heading><div className="op-review-note"><Icon name="IconLock" /><p>No Kinora profile, library, source, credential, preference, playback history, device or integration was changed. The prototype draft stays in this tab only.</p></div><div className="op-actions-inline"><Action kind="primary" onClick={restart}>Start another example</Action><Action onClick={() => go('welcome')}>Return to welcome</Action></div></div> }

  function body() {
    if (onWelcome) return <Welcome s={s} beginEasy={beginEasy} beginAdvanced={beginAdvanced} toggleWelcomeInterests={toggleWelcomeInterests} go={go} resume={resumeDraft} saveLeave={saveLeave} />
    if (onEasy) return renderEasy()
    if (s.route === 'advanced') return renderAdvanced()
    if (s.route === 'task') return renderTask()
    if (s.route === 'samples') return renderSamples()
    if (s.route === 'restore') return renderRestore()
    if (s.route === 'accessibility') return <><Heading eyebrow="ACCESSIBILITY" title="Make Kinora comfortable">These preferences apply to the prototype only.</Heading>{preferences()}</>
    if (s.route === 'complete') return renderComplete()
    return null
  }

  function footer() {
    if (onWelcome || s.route === 'complete') return null
    if (onEasy) return <footer className="op-footer"><Button variant="ghost" onClick={back}>Back</Button><span>{interest ? 'Optional step · skip is always available' : 'Choices can be edited before finishing.'}</span><div>{s.step !== 'review' && <Button variant="ghost" onClick={defer}>Skip this step</Button>}{s.step === 'review' ? <Action kind="primary" onClick={() => update({ route: 'complete', complete: true, setupStatus: 'completed', paused: false })}>Finish setup</Action> : <Action kind="primary" onClick={next}>Continue</Action>}</div></footer>
    if (s.route === 'advanced') return null
    if (s.route === 'task') return <footer className="op-footer"><Button variant="ghost" onClick={back}>Back to workspace</Button><span>Prototype fixtures only.</span><Action kind="primary" onClick={() => go('advanced')}>Return to workspace</Action></footer>
    if (s.route === 'samples') return <footer className="op-footer"><Button variant="ghost" onClick={() => go('welcome')}>Back</Button><span>No playback history is created.</span><Action kind="primary" onClick={beginEasy}>Start Easy Setup</Action></footer>
    if (s.route === 'restore') return <footer className="op-footer"><Button variant="ghost" onClick={() => go('welcome')}>Cancel restore</Button><span>Preview only. Nothing is applied.</span><Action disabled kind="primary">Apply restore</Action></footer>
    return <footer className="op-footer"><Button variant="ghost" onClick={() => go(returnRoute)}>Back</Button><span>Accessibility is revisitable later.</span><Action kind="primary" onClick={() => go(returnRoute)}>Done</Action></footer>
  }

  useEffect(() => {
    const listener = (event) => {
      if (event.key === 'Escape' && !modal) { if (s.route === 'easy') back(); else if (s.route === 'task') go('advanced'); else if (s.route === 'accessibility') go(returnRoute); else if (s.route !== 'welcome') go('welcome') }
      if (!s.tvMode || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('input:not([type="checkbox"]),textarea,select,[contenteditable="true"],[role="slider"]')) return
      const region = modal ? document.querySelector('[role="dialog"][aria-modal="true"]') : document.querySelector('.op-body')
      const candidates = [...(region?.querySelectorAll('button:not(:disabled), a[href], input[type="checkbox"]:not(:disabled)') || [])]
      if (!modal && !onWelcome) candidates.push(...document.querySelectorAll('.op-footer button:not(:disabled), .op-footer a[href]'))
      const visible = candidates.flatMap((el) => {
        const isCheckbox = el.matches('input[type="checkbox"]')
        const visual = isCheckbox ? el.labels?.[0] : el
        if (!visual || (isCheckbox && !region?.contains(visual)) ||
          el.closest('[hidden],[inert],[aria-hidden="true"]') || visual.closest('[hidden],[inert],[aria-hidden="true"]') ||
          getComputedStyle(el).visibility === 'hidden' || getComputedStyle(visual).visibility === 'hidden') return []
        const { left, top, width, height } = visual.getBoundingClientRect()
        return width && height ? [{ el, left, top, width, height }] : []
      }).sort((a, b) => a.top - b.top || a.left - b.left)
      if (!visible.length) return
      const activeIndex = visible.findIndex(({ el }) => el === document.activeElement)
      if (activeIndex < 0) { event.preventDefault(); visible[0].el.focus(); return }
      const nextIndex = directionalFocusIndex(visible, activeIndex, event.key)
      if (nextIndex >= 0) { event.preventDefault(); visible[nextIndex].el.focus() }
    }
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener)
  }, [s.tvMode, s.route, s.step, modal, returnRoute])

  return <div className={`op-shell ${s.tvMode ? 'is-tv' : ''} ${s.prefs.largeText ? 'is-large-text' : ''}`} data-route={s.route} data-contrast={s.prefs.highContrast ? 'high' : 'normal'} data-transparency={s.prefs.reduceTransparency ? 'reduced' : 'normal'} data-motion={s.prefs.reduceMotion ? 'reduce' : 'system'}>
    <header className="op-topbar"><a className="op-brand" href="#welcome" onClick={(e) => { e.preventDefault(); go('welcome') }}><img src="/kinora-mark.svg" alt="" /><strong>KINORA <span>TV</span></strong></a><div className="op-topbar-right"><span className="op-fixture-label"><i />Prototype preview · no live setup</span>{s.route === 'easy' && <Button variant="ghost" onClick={() => switchMode('advanced')}>Advanced</Button>}{(s.route === 'advanced' || s.route === 'task') && <Button variant="ghost" onClick={() => switchMode('easy')}>Guided Setup</Button>}<Button variant="ghost" onClick={openAccessibility}><Icon name="IconTypography" />Accessibility</Button><Button variant={s.tvMode ? 'accent' : 'ghost'} onClick={() => update({ tvMode: !s.tvMode })}>{s.tvMode ? 'Desktop view' : 'TV view'}</Button></div></header>
    {onEasy && <div className="op-progress"><span>Easy Setup <small>{index + 1} of {path.length}</small></span><div role="progressbar" aria-label="Easy Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{ width: `${progress}%` }} /></div></div>}
    <div className={`op-body ${onWelcome ? 'is-welcome' : ''} ${onAdvanced ? 'is-advanced' : ''}`}>
      {onAdvanced && <><aside className="op-rail"><p>SPATIAL CONFIGURATION</p><button className={`op-rail-overview ${!task ? 'is-active' : ''}`} aria-current={!task ? 'page' : undefined} onClick={() => { setTask(''); update({ route: 'advanced' }) }}><Icon name="IconHome" /><span>Welcome</span></button>{GROUPS.map(([group, items]) => <section key={group}><small>{group}</small>{items.map(([id, title]) => <button key={id} className={task === id ? 'is-active' : ''} aria-current={task === id ? 'page' : undefined} onClick={() => openTask(id)}><Icon name={NAV_ICON[id] || 'IconSettings'} /><span>{title}</span></button>)}</section>)}<button className="op-rail-leave" onClick={saveLeave}><Icon name="IconX" /><span>Save and leave</span></button></aside>{renderMobileSectionPicker()}</>}
      <main className="op-main" ref={pageRef}>{body()}</main>
    </div>
    {footer()}
    {message && !(interest && (onEasy || s.route === 'task') && (connection !== 'idle' || ['live-tv', 'radio', 'podcasts', 'books'].includes(interest))) && <div className="op-toast" role="status"><Icon name="IconInfoCircle" />{message}<button onClick={() => setMessage('')} aria-label="Dismiss message"><Icon name="IconX" /></button></div>}
    <Modal isOpen={Boolean(modal)} onClose={() => setModal(null)} title={modal?.kind === 'journeys' ? 'Try a sample journey' : modal?.kind === 'integration' ? `Review ${modal.title}` : modal?.pairing ? 'Before pairing' : 'Review permission'} description="Prototype fixture only. Nothing is sent or written to Kinora.">
      {modal?.kind === 'journeys' ? <div className="op-journeys">{[['live-tv', 'Beginner Live TV', ['live-tv']], ['local', 'Local films and series', ['films']], ['server', 'Media server household', ['films', 'live-tv'], true], ['kids', 'Household with children', ['films', 'live-tv'], true, false, true], ['listen', 'Podcast and book listener', ['podcasts', 'books']], ['cinema', 'Home cinema enthusiast', ['films']], ['access', 'Accessibility-focused setup', ['live-tv'], false, true]].map(([id, title, interests, household, accessibility, kids]) => <button key={id} onClick={() => { const draft = { ...s, interests, household: Boolean(household), accessibility: Boolean(accessibility) }; update({ ...draft, kidsMode: Boolean(kids), fixtureProfile: '', fixtures: [], deferred: [], locations: [], integrations: {}, editingInterests: false, step: buildEasyPath(draft)[0], route: 'easy', mode: 'easy', setupStatus: 'in_progress', paused: false }); setModal(null) }}><strong>{title}</strong><small>{interests.length === 1 ? 'One matching source step' : `${interests.length} matching source steps`}</small><Icon name="IconChevronRight" /></button>)}</div> : modal?.kind === 'integration' ? <div className="op-disclosure"><p><strong>Purpose:</strong> {modal.integrationKind}</p><p>Provider-owned sign-in is simulated. No password, token or provider URL is requested.</p><div className="op-actions"><Action kind="primary" onClick={() => { update({ integrations: { ...s.integrations, [modal.id]: 'simulated' } }); setModal(null); setMessage('Prototype fixture: simulated authorisation only. No provider was contacted.') }}>Simulate connection</Action><Action onClick={() => { setModal(null); setMessage('Authorisation cancelled. No connection was made.') }}>Cancel</Action><Action onClick={() => { update({ integrations: { ...s.integrations, [modal.id]: 'failed' } }); setModal(null); setConnection('failure'); setMessage('Prototype fixture: connection failed. Reconnect or leave it unconnected.') }}>Preview failure</Action></div></div> : <div className="op-disclosure"><p>{modal?.pairing ? 'The platform must confirm device identity and a matching code before control is granted.' : 'The next step would open the system picker or provider-owned authorisation.'}</p><p>No permission was requested, no pairing code exists, and no network request was made.</p><div className="op-actions"><Action kind="primary" onClick={() => { setModal(null); setMessage('Disclosure reviewed. No permission or pairing request was started.') }}>Understood</Action><Action onClick={() => { setModal(null); setMessage('Cancelled. No permission was requested.') }}>Cancel</Action></div></div>}
    </Modal>
  </div>
}

function Welcome({ s, beginEasy, beginAdvanced, toggleWelcomeInterests, go, resume, saveLeave }) {
  const groups = [
    { ids: ['live-tv'], icon: 'IconDeviceTv', title: 'TV' },
    { ids: ['films'], icon: 'IconMovie', title: 'Films & Series' },
    { ids: ['music', 'radio'], icon: 'IconMusic', title: 'Music & Radio' },
    { ids: ['podcasts'], icon: 'IconBroadcast', title: 'Podcasts' },
    { ids: ['books', 'audiobooks'], icon: 'IconBook', title: 'Books' },
  ]
  const canResume = ['in_progress', 'paused', 'cancelled'].includes(s.setupStatus)
  const version = <div className="op-welcome-version"><span>Kinora</span><small>v0.6.2</small></div>
  const interests = <div className="op-welcome-interests" role="group" aria-label="Optional media interests">{groups.map(({ ids, icon, title }) => { const chosen = ids.filter((id) => s.interests.includes(id)).length; return <Choice key={title} checked={chosen > 0} icon={icon} title={title} detail={chosen > 0 && chosen < ids.length ? `${chosen} of ${ids.length} selected` : ''} onClick={() => toggleWelcomeInterests(ids)} /> })}</div>
  const prototypeNote = <p className="op-prototype-note"><i />Prototype preview. No Kinora settings or data are changed.</p>

  if (s.tvMode) {
    const actions = [
      ['Easy Setup', 'Get started with recommended settings.', 'IconRocket', beginEasy],
      ['Advanced Setup', 'Choose sources, libraries and preferences in detail.', 'IconAdjustmentsHorizontal', beginAdvanced],
      ['Restore a backup', 'Preview what would be restored from a backup file.', 'IconHistory', () => go('restore')],
      ['Explore sample content', 'Try a sample library without connecting a source.', 'IconPlayerPlay', () => go('samples')],
      ['Set up later', 'Skip setup for now and return when you’re ready.', 'IconClock', saveLeave],
    ]
    return <section className="op-welcome op-tv-welcome" aria-label="Welcome">
      <div className="op-tv-welcome-copy">
        <div className="op-tv-hero">
          {version}
          <h1>Your personal media center, your way</h1>
          <p className="op-welcome-lede">Bring together your TV sources, films, music, podcasts, books and optional services in one place.</p>
        </div>
        <div className="op-tv-setup">
          <h2 id="tv-setup-heading">Choose how to get started</h2>
          <p className="op-tv-section-help">You can add or change things later. No Kinora account is required.</p>
          <nav aria-labelledby="tv-setup-heading" className="op-welcome-actions op-tv-action-grid">
            {actions.map(([title, detail, icon, onClick], index) => <button type="button" key={title} className={`op-tv-card${index === 0 ? ' op-tv-card-primary' : ''}`} aria-labelledby={`tv-action-${index}`} aria-describedby={`tv-action-detail-${index}`} data-tv-focusable="true" onClick={onClick}>
              <Icon name={icon} className="op-tv-card-icon" />
              <span className="op-tv-card-heading"><strong id={`tv-action-${index}`}>{title}</strong><Icon name="IconChevronRight" /></span>
              <small id={`tv-action-detail-${index}`}>{detail}</small>
            </button>)}
          </nav>
          {canResume && <Action className="op-tv-resume" onClick={resume}><Icon name="IconHistory" />Resume setup</Action>}
        </div>
        <div className="op-tv-interests">
          <h2 className="op-welcome-prompt">What are you interested in? <span>Optional</span></h2>
          {interests}
          <p className="op-welcome-optional">Choose one, several, or none. Easy Setup uses these choices to suggest what to add.</p>
        </div>
        {prototypeNote}
      </div>
    </section>
  }

  return <section className="op-welcome op-welcome-room" aria-label="Welcome"><div className="op-welcome-copy">{version}<h1>Welcome to Kinora</h1><p className="op-welcome-subtitle">Your private multi-media center</p><p className="op-welcome-lede">Bring together TV, films, music, podcasts, books, and more from the sources you choose. Set it up your way and make it yours.</p><h2 className="op-welcome-prompt">What do you want to use Kinora for?</h2>{interests}<p className="op-welcome-optional">Optional paths. You can choose one, several, or none and change this later. No Kinora account is required.</p><div className="op-welcome-actions">{canResume && <Action kind="secondary" className="op-resume" onClick={resume}><Icon name="IconHistory" /><span><strong>Resume setup</strong><small>Continue where you left off</small></span></Action>}<Action kind="primary" className="op-easy" onClick={beginEasy}><span><strong>Easy Setup</strong><small>Recommended</small></span><Icon name="IconChevronRight" size={19} /></Action><Action className="op-advanced" onClick={beginAdvanced}><Icon name="IconSettings" size={19} /><span><strong>Advanced Setup</strong></span></Action></div><nav className="op-welcome-links" aria-label="Other setup options"><button onClick={() => go('restore')} data-tv-focusable="true"><Icon name="IconHistory" /><span><strong>Restore a backup</strong><small>Inspect a saved configuration</small></span><Icon className="op-link-arrow" name="IconChevronRight" /></button><button onClick={() => go('samples')} data-tv-focusable="true"><Icon name="IconSparkles" /><span><strong>Explore sample content</strong><small>Look around without connecting sources</small></span><Icon className="op-link-arrow" name="IconChevronRight" /></button><button className="op-defer-action" onClick={saveLeave} data-tv-focusable="true"><Icon name="IconClock" /><span><strong>Set up later</strong><small>Return when you are ready</small></span><Icon className="op-link-arrow" name="IconChevronRight" /></button></nav>{prototypeNote}</div><div className="op-welcome-art"><button className="op-screen-sample" onClick={() => go('samples')} data-tv-focusable="true"><Icon name="IconSparkles" size={16} />Sample content</button></div></section>
}
