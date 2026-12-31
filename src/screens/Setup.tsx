// First-run setup: explains what Kinora is and lets a new user connect their own playlist,
// source index (GitHub repo, Markdown list, or JSON manifest), and XMLTV guide.
// Every step can be skipped, and Settings › Data opens it again. Nothing is fetched until
// the user explicitly submits an address.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getConnectedGamepadsSnapshot, getGamepadReadStatus } from '../lib/inputManager'
import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Dialog } from '../components/Dialog'
import { ContextualTip } from '../components/ContextualTip'
import { VirtualKeyboard } from '../components/VirtualKeyboard'
import { Logo } from '../components/Sidebar'
import { SetupChecklist } from '../components/SetupChecklist'
import { StateBlock, Switch } from '../components/ui'
import {
  fetchGuide,
  fetchPlaylist,
  removeGuide,
  fetchSourceIndex,
  cancelSetupFetch,
  getAppInfo,
  inNativeShell,
  type AppInfo,
  type SourceIndexEntry,
  type SourceIndexReport,
  APP_VERSION,
} from '../lib/native'
import { uniqueImportName } from '../lib/sourceIndex'
import { guideStatusText, readGuideForPreview, type GuideSource } from '../state/guides'
import { validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { useSourceImportLease } from '../state/useSourceImportLease'
import { addressLabel, readForPreview } from '../state/playlists'
import { defaultPrefs, prefsForViewMode, useStore, type Prefs } from '../state/store'
import { loadMetadataConfig, saveMetadataPublicPreference } from '../data/metadataProviders'
import { getOnboardingWorkflowSteps, hasInterruptedOnboardingStep, isSavedOnlyOnboardingStep, type OnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { getPodcastSubscriptions } from '../state/podcastSubscriptions'
import { loadBookshelf } from '../state/bookshelf'
import {
  ACCENTS,
  SPATIAL_ENVIRONMENTS,
  THEME_PRESETS,
  resolveAppearance,
  type AccentName,
} from '../lib/theme'
import {
  classicMaterial,
  defaultSpatialMaterial,
  readMaterialEnvironment,
  resolveMaterial,
} from '../lib/material'
import { defaultGeometry, resolveGeometry } from '../lib/geometry'
import { resolveTypography } from '../lib/typography'
import { defaultMotion, resolveMotion } from '../lib/motion'
import { appearanceLookSettings, type AppearanceLookSettings } from '../lib/appearanceLooks'
import { applyInlineAppearanceTokens } from '../lib/appearanceInlineTokens'
import './Setup.css'

type Step = 'welcome' | 'advanced' | 'channels' | 'guide' | 'artwork' | 'films' | 'music' | 'radio' | 'podcasts' | 'books' | 'audiobooks' | 'appearance' | 'household' | 'devices' | 'done'
type SetupOperationKind = 'playlist' | 'index' | 'guide'

const setupSamples = [
  { title: 'Glasshouse', type: 'Sample film', art: '/art/glasshouse.jpg', route: '/movies/glasshouse' },
  { title: 'The Ninth Ward', type: 'Sample series', art: '/art/ninth-ward.jpg', route: '/series/ninth-ward' },
  { title: 'Low Orbit', type: 'Sample film', art: '/art/low-orbit.jpg', route: '/movies/low-orbit' },
] as const

function createSetupOperationId(kind: SetupOperationKind) {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function Setup() {
  const store = useStore()
  const navigate = useNavigate()
  const compactWelcomeQuery = '(max-width: 600px), (max-width: 950px) and (max-height: 500px)'
  const [compactWelcome, setCompactWelcome] = useState(() => window.matchMedia?.(compactWelcomeQuery).matches ?? false)
  useEffect(() => {
    const query = window.matchMedia?.(compactWelcomeQuery)
    if (!query) return
    const update = () => setCompactWelcome(query.matches)
    if (query.addEventListener) {
      query.addEventListener('change', update)
      return () => query.removeEventListener('change', update)
    }
    query.addListener?.(update)
    return () => query.removeListener?.(update)
  }, [compactWelcomeQuery])
  const setupBodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const orientation = window.matchMedia?.('(orientation: landscape)')
    const viewport = window.visualViewport
    let frame = 0
    const keepActiveFieldInView = () => {
      window.cancelAnimationFrame(frame)
      const field = document.activeElement
      if (window.innerWidth > 1024 || !(field instanceof HTMLElement) ||
        !field.matches('input:not([type="hidden"]), select, textarea') || !setupBodyRef.current?.contains(field)) return
      // Wait for the orientation-specific layout before checking the focused field.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          if (document.activeElement !== field || !setupBodyRef.current?.contains(field)) return
          const viewport = window.visualViewport
          const visualTop = viewport?.offsetTop ?? 0
          const visualBottom = visualTop + (viewport?.height ?? window.innerHeight)
          const scrollport = field.closest('.shell.is-setup > main')?.getBoundingClientRect()
          const top = Math.max(visualTop, scrollport?.top ?? visualTop)
          const bottom = Math.min(visualBottom, scrollport?.bottom ?? visualBottom)
          const rect = field.getBoundingClientRect()
          if (rect.top < top || rect.bottom > bottom) field.scrollIntoView({ block: 'center', inline: 'nearest' })
        })
      })
    }
    orientation?.addEventListener('change', keepActiveFieldInView)
    window.addEventListener('resize', keepActiveFieldInView)
    viewport?.addEventListener('resize', keepActiveFieldInView)
    viewport?.addEventListener('scroll', keepActiveFieldInView)
    return () => {
      window.cancelAnimationFrame(frame)
      orientation?.removeEventListener('change', keepActiveFieldInView)
      window.removeEventListener('resize', keepActiveFieldInView)
      viewport?.removeEventListener('resize', keepActiveFieldInView)
      viewport?.removeEventListener('scroll', keepActiveFieldInView)
    }
  }, [])
  const operationEpoch = useRef(0)
  const setupFetchIds = useRef(new Set<string>())
  const setupProfileId = useRef(store.activeProfile.id)
  const setupEntryProfiles = useRef(new Set<string>())
  const invalidateSetupOperations = () => {
    operationEpoch.current += 1
    for (const id of setupFetchIds.current) void cancelSetupFetch(id)
  }
  const getWorkflow = (path: 'easy' | 'advanced') => getOnboardingWorkflowSteps({
    path,
    interests: store.setupInterests,
    completedSteps: store.setupCompletedSteps,
    configuredSteps: [
      ...(store.playlists.length > 0 ? ['channels'] : []),
      ...(store.guides.length > 0 ? ['guide'] : []),
      ...(getPodcastSubscriptions(store.activeProfile.id).length > 0 ? ['podcasts'] : []),
      ...(loadBookshelf(store.activeProfile.id).length > 0 ? ['books'] : []),
    ],
  })
  const workflow = useMemo(() => getWorkflow(store.setupPath ?? 'advanced'), [store.activeProfile.id, store.setupPath, store.setupInterests, store.setupCompletedSteps, store.playlists.length, store.guides.length])
  const isKnownStep = (value: string): value is Step => value === 'welcome' || value === 'advanced' || workflow.some(({ id }) => id === value)
  const [step, setActiveStep] = useState<Step>(() => isKnownStep(store.setupStep) ? store.setupStep : 'welcome')
  const exitStepTour = (disposition: 'paused' | 'dismissed' | 'step-changed') => {
    // A saved Setup transition owns its route and leaves the old coach behind.
    window.dispatchEvent(new CustomEvent('kinora:setup-tour-exit', { detail: disposition }))
  }
  const setStep = (next: Step, outcome?: { completed?: string; deferred?: string }) => {
    invalidateSetupOperations()
    setActiveStep(next)
    if (store.saveSetupStep(next, outcome) && next !== step) exitStepTour('step-changed')
  }
  const advance = (current: Step, outcome: 'completed' | 'deferred' = 'completed') => {
    const index = workflow.findIndex(({ id }) => id === current)
    const next = workflow[index + 1]?.id ?? 'done'
    setStep(next as Step, outcome === 'completed' ? { completed: current } : { deferred: current })
  }
  const goBack = (current: Step) => {
    const index = workflow.findIndex(({ id }) => id === current)
    setStep(index > 0 ? workflow[index - 1]!.id as Step : store.setupPath === 'advanced' ? 'advanced' : 'welcome')
  }
  const selectSavedChecklistStep = (id: string) => {
    invalidateSetupOperations()
    setActiveStep(id as Step)
  }
  const startWorkflow = () => setStep((workflow[0]?.id ?? 'done') as Step)
  const beginSetup = (path: 'easy' | 'advanced', initialStep?: Step) => {
    invalidateSetupOperations()
    const firstStep = initialStep ?? (getWorkflow(path)[0]?.id as Step | undefined) ?? 'done'
    setActiveStep(firstStep)
    store.beginSetup(path, firstStep)
  }
  const reviewSteps = step === 'done' ? workflow.filter((item) => item.id !== 'done') : []
  const doneSteps = reviewSteps.filter((item) => item.completed).map((item) => item.title)
  const laterSteps = reviewSteps.filter((item) => !item.completed && store.setupUnresolvedRequirements.includes(item.id)).map((item) => item.title)
  const unfinishedSteps = reviewSteps.filter((item) => !item.completed && !store.setupUnresolvedRequirements.includes(item.id)).map((item) => item.title)
  const reviewProfileId = store.activeProfile.id
  const podcastCount = step === 'done' ? getPodcastSubscriptions(reviewProfileId).length : 0
  const bookCount = step === 'done' ? loadBookshelf(reviewProfileId).length : 0
  const booksStepDone = store.setupCompletedSteps.includes('books')
  const hasReviewMedia = store.playlists.length > 0 || podcastCount > 0 || bookCount > 0 || booksStepDone
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const leave = (to: string) => {
    invalidateSetupOperations()
    if (store.finishSetup()) navigate(to, { replace: true })
  }
  const finishWithTour = (tourId: 'first-run' | 'first-run-quick') => {
    invalidateSetupOperations()
    if (!store.finishSetup()) return
    navigate('/', { replace: true })
    window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId, profileId: store.activeProfile.id } }))
  }
  const saveAndLeave = () => {
    invalidateSetupOperations()
    if (!store.pauseSetup()) return
    exitStepTour('paused')
    navigate('/')
  }
  const cancel = () => {
    invalidateSetupOperations()
    if (!store.cancelSetup()) return
    exitStepTour('dismissed')
    navigate('/', { replace: true })
  }
  const [sampleChooser, setSampleChooser] = useState<{ profileId: string; step: Step } | null>(null)
  const showSampleChooser = () => setSampleChooser({ profileId: store.activeProfile.id, step })
  const closeSampleChooser = () => setSampleChooser(null)
  const exploreSample = (route: typeof setupSamples[number]['route']) => {
    invalidateSetupOperations()
    // An in-progress Studio visit is resumable. Unlike explicitly setting
    // setup aside, a sample detour must keep unsaved drafts for this session.
    const saved = step === 'advanced' ? store.pauseSetup() : store.deferSetup()
    if (!saved) return
    store.setPref('demoMode', true)
    navigate(route, { replace: true })
  }

  useEffect(() => () => { invalidateSetupOperations() }, [])
  useEffect(() => {
    if (setupProfileId.current === store.activeProfile.id) return
    setupProfileId.current = store.activeProfile.id
    invalidateSetupOperations()
  }, [store.activeProfile.id])
  useEffect(() => {
    void getAppInfo().then(setAppInfo)
  }, [])
  useEffect(() => {
    const profileId = store.activeProfile.id
    if (setupEntryProfiles.current.has(profileId)) return
    setupEntryProfiles.current.add(profileId)
    if (store.setupStatus === 'paused' || store.setupStatus === 'deferred') store.resumeSetup()
  }, [store.activeProfile.id])
  useEffect(() => {
    setActiveStep(isKnownStep(store.setupStep) ? store.setupStep : 'welcome')
  }, [store.activeProfile.id, store.setupStep, workflow])
  const needsRecovery = store.setupStatus === 'recovery_required'
  useEffect(() => {
    const heading = setupBodyRef.current?.querySelector<HTMLElement>('h1')
    if (!heading) return
    heading.tabIndex = -1
    heading.focus()
  }, [step, needsRecovery, store.activeProfile.id])

  if (needsRecovery) {
    const issue = store.setupRecoveryIssue
    const message = issue === 'unsupported_version'
      ? 'Kinora found setup data from a version it cannot read. The saved record has been left untouched.'
      : issue === 'corrupt_record'
        ? 'Kinora could not read the saved setup progress. The original record has been left untouched.'
        : issue === 'storage_conflict'
          ? 'Setup progress changed elsewhere. Restart Kinora to load the latest progress. The newer record was left untouched.'
        : issue === 'storage_unavailable'
          ? 'Kinora cannot access setup storage right now. Your existing media and profile data have not been reset.'
          : 'Kinora could not confirm that setup progress was saved. Your changes are still available in this session.'
    const canRetry = issue === 'persistence_failed'
    const canReset = issue === 'corrupt_record' || issue === 'unsupported_version' || canRetry
    return <div className="setup setup--flow"><header className="setup-head"><Logo /></header><div className="setup-body" ref={setupBodyRef}><section className="setup-card setup-recovery" role="alert" aria-labelledby="setup-recovery-title">
      <h1 id="setup-recovery-title">Setup needs attention</h1><p>{message}</p>
      <div className="setup-actions">
        {canRetry && <button type="button" className="btn btn-primary" onClick={store.retrySetupPersistence}>Retry saving progress</button>}
        <button type="button" className={`btn ${canRetry ? 'btn-secondary' : 'btn-primary'}`} onClick={() => { store.continueSetupRecovery(); navigate('/', { replace: true }) }}>Continue this session</button>
        {canReset && <button type="button" className="btn btn-ghost" aria-describedby="setup-reset-scope" onClick={store.resetSetup}>Reset setup progress</button>}
      </div>
      {canReset && <p id="setup-reset-scope" className="muted">Reset clears this profile’s setup checklist. It does not delete media, sources, or appearance settings.</p>}
    </section></div></div>
  }

  return (
    <div className={`setup${step === 'welcome' ? ' force-dark' : ''} ${step === 'welcome' && store.prefs.viewMode === 'tv' ? 'setup--tv' : step === 'welcome' ? 'setup--welcome' : step === 'advanced' ? 'setup--studio' : step === 'appearance' && store.prefs.viewMode === 'tv' ? 'setup--flow setup--appearance-tv' : (step === 'devices' || step === 'done') && store.prefs.viewMode === 'tv' ? 'setup--flow setup--summary-tv' : 'setup--flow'}`}>
      {step !== 'advanced' && <header className="setup-head">
        <Logo />
        {step !== 'welcome' && <button type="button" className="btn btn-ghost btn-small" onClick={saveAndLeave}>Save and leave</button>}
        {step !== 'welcome' && <button type="button" className="btn btn-ghost btn-small" onClick={cancel}>Cancel setup</button>}
        {step !== 'welcome' && <SetupChecklist variant="header" onSelect={selectSavedChecklistStep} />}
      </header>}
      <div className="setup-body" ref={setupBodyRef}>
        {store.setupPersistence === 'session_only' && <p role="status" className="setup-storage-notice">Setup progress is available for this session only because persistent storage is unavailable.</p>}
        {store.setupInterruptedOperations.length > 0 && <p role="status" className="setup-storage-notice">A source request was interrupted before its result could be confirmed. Review saved sources; re-enter the address if it was not added.</p>}
        {step === 'welcome' && (
          <>
          <section className="setup-welcome" aria-labelledby="setup-title">
            {store.prefs.viewMode === 'tv' ? <div className="setup-tv-welcome">
              <div className="setup-tv-hero">
                <div className="setup-tv-copy">
                  <span className="setup-version"><span className="setup-version-brand">Kinora</span><span>v{appInfo?.version ?? APP_VERSION}</span></span>
                  <h1 id="setup-title">Your personal media center, your way</h1>
                  <p>Bring together your own media, TV sources, music, podcasts, books and optional services in one comfortable experience.</p>
                  <span className="setup-tv-privacy">No Kinora account is required. Optional services connect only when you choose.</span>
                </div>
                <button type="button" className="setup-sample-preview" onClick={showSampleChooser}><Icon name="play" size={15} />Sample preview</button>
              </div>
              <div className="setup-tv-action-region">
                <div className="setup-tv-action-heading">
                  <h2>Choose how to get started</h2>
                  <p>Set up Kinora in a way that suits you. You can add or change things later.</p>
                </div>
                <div className="setup-tv-actions" aria-label="Choose how to get started">
                <button type="button" className="is-primary" onClick={() => beginSetup('easy')}><Icon name="rocket" size={34} /><strong>Easy Setup</strong><span>Get started quickly with recommended settings.</span><Icon name="right" size={20} /></button>
                <button type="button" onClick={() => beginSetup('advanced', 'advanced')}><Icon name="adjustments" size={34} /><strong>Advanced Setup</strong><span>Choose your sources, libraries and options.</span><Icon name="right" size={20} /></button>
                <Link to="/settings/data?restore=encrypted" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="history" size={34} /><strong>Restore a backup</strong><span>Inspect and restore an encrypted Kinora backup.</span><Icon name="right" size={20} /></Link>
                <button type="button" onClick={showSampleChooser}><Icon name="pip" size={34} /><strong>Explore sample content</strong><span>Try Kinora with a small set of sample media and sources.</span><Icon name="right" size={20} /></button>
                <button type="button" onClick={() => { if (store.deferSetup()) navigate('/', { replace: true }) }}><Icon name="clock" size={34} /><strong>Set up later</strong><span>Skip setup for now and explore Kinora.</span><Icon name="right" size={20} /></button>
                </div>
              </div>
              <fieldset className="setup-interests setup-tv-interests">
                <legend>What are you interested in?</legend>
                <InterestOptions />
              </fieldset>
            </div> : <div className="setup-welcome-copy">
              <span className="setup-version"><span className="setup-version-brand">Kinora</span><span>v{appInfo?.version ?? APP_VERSION}</span></span>
              <h1 id="setup-title">Welcome to Kinora</h1>
              <p className="setup-welcome-subtitle">Your private multi-media center</p>
              <p className="setup-welcome-description">Bring together TV, films, music, podcasts, books, and more,<br className="setup-welcome-break" /> from the sources you choose. Set it up your way and make<br className="setup-welcome-break" /> it yours.</p>
              {(compactWelcome ? ['actions', 'interests'] : ['interests', 'actions']).map((group) => group === 'interests' ? (
                <Fragment key="interests">
                  <fieldset className="setup-interests">
                    <legend>What do you want to use Kinora for?</legend>
                    <InterestOptions />
                  </fieldset>
                  <p className="setup-welcome-note">Choose any interests, or none. They customise your setup, not your sources.<br />No Kinora account is required.</p>
                </Fragment>
              ) : (
                <Fragment key="actions">
                  <div className="setup-actions setup-welcome-actions">
                    <button type="button" className="btn btn-primary" onClick={() => beginSetup('easy')}>Easy Setup<Icon name="right" size={18} /></button>
                    <button type="button" className="btn btn-secondary" onClick={() => beginSetup('advanced', 'advanced')}><Icon name="adjustments" size={18} />Advanced Setup</button>
                  </div>
                  <div className="setup-secondary-actions">
                    <Link to="/settings/data?restore=encrypted" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="history" size={17} />Restore a backup</Link>
                    <button type="button" onClick={showSampleChooser}><Icon name="playOutline" size={17} />Explore sample content</button>
                    <button type="button" className="setup-defer" onClick={() => { if (store.deferSetup()) navigate('/', { replace: true }) }}>Set up later</button>
                  </div>
                </Fragment>
              ))}
            </div>}
          </section>
          </>
        )}
        {step === 'advanced' && <AdvancedStep workflow={workflow} onBack={() => setStep('welcome')} onContinue={startWorkflow} onFinish={() => setStep('done')} onChooseStep={selectSavedChecklistStep} onExploreSample={showSampleChooser} />}
        {step === 'channels' && (
          <ChannelsStep operationEpoch={operationEpoch} setupFetchIds={setupFetchIds} onNext={() => advance('channels', store.playlists.length > 0 ? 'completed' : 'deferred')} onBack={() => goBack('channels')} />
        )}
        {step === 'guide' && (
          <GuideStep
            operationEpoch={operationEpoch}
            setupFetchIds={setupFetchIds}
            onNext={(outcome) => advance('guide', outcome)}
            onBack={() => goBack('guide')}
          />
        )}
        {step === 'artwork' && (
          <ArtworkStep
            onNext={() => advance('artwork')}
            onBack={() => goBack('artwork')}
          />
        )}
        {step === 'appearance' && (
          <AppearanceStep
            key={`appearance-step:${store.activeProfile.id}`}
            onComplete={() => advance('appearance', 'completed')}
            onSkip={() => advance('appearance', 'deferred')}
            onBack={() => goBack('appearance')}
          />
        )}
        {step === 'devices' && (
          <DevicesStep
            key={`devices-step:${store.activeProfile.id}`}
            onComplete={() => advance('devices', 'completed')}
            onSkip={() => advance('devices', 'deferred')}
            onBack={() => goBack('devices')}
          />
        )}
        {workflow.some(({ id }) => id === step && id !== 'channels' && id !== 'guide' && id !== 'artwork' && id !== 'appearance' && id !== 'devices' && id !== 'done') && (
          <OnboardingHandoffStep step={workflow.find(({ id }) => id === step)!} onComplete={() => advance(step)} onSkip={() => advance(step, 'deferred')} onBack={() => goBack(step)} />
        )}
        {step === 'done' && (
          <section className="setup-card" aria-labelledby="setup-title">
            <h1 id="setup-title" className="title-xl">Setup review</h1>
            {hasReviewMedia ? (
              <>
                <ul aria-label="Media setup summary">
                  {store.playlists.length > 0 && <li>{store.playlists.length} channel source{store.playlists.length === 1 ? ' is' : 's are'} saved on this device. Test a channel in Live TV to confirm playback.</li>}
                  {podcastCount > 0 && <li>{podcastCount} podcast subscription{podcastCount === 1 ? ' is' : 's are'} saved for this profile.</li>}
                  {bookCount > 0 && <li>{bookCount} book{bookCount === 1 ? ' is' : 's are'} saved to your Bookshelf.</li>}
                  {booksStepDone && bookCount === 0 && <li>The Books setup step was completed. Open Books to check current catalogue availability.</li>}
                </ul>
                <p className="muted">Saved sources and items do not confirm that playback or reading is available now.</p>
              </>
            ) : (
              <p className="muted">No saved TV sources, podcast subscriptions or Bookshelf items are shown in this review. Open a media area or return to setup from Settings.</p>
            )}

            {reviewSteps.length > 0 && <div className="setup-card-box">
              <strong>Setup checklist summary</strong>
              {doneSteps.length > 0 && <p><strong>Completed steps:</strong> {doneSteps.join(', ')}</p>}
              {unfinishedSteps.length > 0 && <p><strong>Not completed:</strong> {unfinishedSteps.join(', ')}</p>}
              {laterSteps.length > 0 && <p><strong>Saved for later:</strong> {laterSteps.join(', ')}</p>}
              {(unfinishedSteps.length > 0 || laterSteps.length > 0) && <p className="muted">You can return to setup from Settings.</p>}
            </div>}
            <p className="muted">Sample content is separate and is not included in this review.</p>

            {store.setupInterests.length > 0 && <nav className="setup-quick-starts" aria-label="Open selected media areas">
              {[
                { interests: ['tv'], label: 'Live TV', to: '/live' },
                { interests: ['films'], label: 'Films', to: '/movies' },
                { interests: ['films'], label: 'Series', to: '/series' },
                { interests: ['music'], label: 'Music', to: '/music' },
                { interests: ['radio'], label: 'Radio', to: '/radio' },
                { interests: ['podcasts'], label: 'Podcasts', to: '/podcasts' },
                { interests: ['books'], label: 'Books', to: '/books' },
                { interests: ['audiobooks'], label: 'Audiobooks', to: '/audiobooks' },
              ].filter((area) => area.interests.some((interest) => store.setupInterests.includes(interest as typeof store.setupInterests[number])))
                .map((area) => <Link key={area.to} className="btn btn-secondary" to={area.to} onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>{area.label}<Icon name="right" size={16} /></Link>)}
            </nav>}

            {store.playlists.length > 0 && (
              <div className="setup-recap-grid">
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.channels.length}</span>
                  <span className="setup-recap-lbl">Channels ({store.playlists.length} source{store.playlists.length === 1 ? '' : 's'})</span>
                </div>
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.guides.length}</span>
                  <span className="setup-recap-lbl">EPG Guides</span>
                </div>
                <div className="setup-recap-card">
                  <span className="setup-recap-val">{store.prefs.guideArt ? 'Allowed' : 'Off'}</span>
                  <span className="setup-recap-lbl">Programme artwork requests</span>
                </div>
              </div>
            )}

            <div className="setup-actions">
              <button type="button" className="btn btn-secondary" onClick={() => finishWithTour('first-run-quick')}>Quick orientation<Icon name="right" size={18} /></button>
              <button type="button" className="btn btn-secondary" onClick={() => finishWithTour('first-run')} title="Detailed tour of the media interests you selected">Detailed guided tour<Icon name="right" size={18} /></button>
              {store.playlists.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => leave('/')}>Go to Home</button>}
              <button type="button" className="btn btn-primary" onClick={() => leave(store.playlists.length > 0 ? '/live' : '/')} data-tour="setup-current-action">{store.playlists.length > 0 ? 'Open Live TV' : 'Go to Home'}</button>
            </div>
          </section>
        )}
      </div>
      <Dialog
        open={sampleChooser !== null && sampleChooser.profileId === store.activeProfile.id && sampleChooser.step === step}
        title="Explore sample content"
        onClose={closeSampleChooser}
        footer={<button type="button" className="btn btn-secondary" onClick={closeSampleChooser}>Back to setup</button>}
      >
        <p className="muted">Choose a sample title to explore Kinora. Sample titles are separate from your own library.</p>
        {step === 'advanced' && <p className="muted">Setup will pause. You can resume it in Settings, and any unsaved entries stay in this session only.</p>}
        {step === 'welcome' && <p className="muted">Choosing a sample sets setup aside. You can return to setup in Settings.</p>}
        <div className="setup-preview-samples">
          {setupSamples.map((sample) => (
            <button type="button" className="setup-preview-sample" key={sample.route} onClick={() => exploreSample(sample.route)}>
              <img src={sample.art} alt="" loading="lazy" />
              <span><strong>{sample.title}</strong><small>{sample.type}</small></span>
              <Icon name="right" size={18} aria-hidden="true" />
            </button>
          ))}
        </div>
      </Dialog>
    </div>
  )
}

function InterestOptions({ variant = 'tiles' }: { variant?: 'tiles' | 'rows' }) {
  const store = useStore()
  return <div className="setup-interest-list">
    {[
      { label: 'Live TV', icon: 'tv' as const, description: 'Live channels and TV guides', interests: ['tv'] as const },
      { label: 'Films & Series', icon: 'film' as const, description: 'Your film and series libraries', interests: ['films'] as const },
      { label: 'Music & Radio', icon: 'music' as const, description: 'Play your music and radio', interests: ['music', 'radio'] as const },
      { label: 'Podcasts', icon: 'podcast' as const, description: 'Discover and follow podcasts', interests: ['podcasts'] as const },
      { label: 'Books', icon: 'book' as const, description: 'Read and listen to books', interests: ['books', 'audiobooks'] as const },
    ].map((group) => {
      const selected = group.interests.every((interest) => store.setupInterests.includes(interest))
      return <button key={group.label} type="button" className="setup-interest" data-interest={group.label} aria-pressed={selected} onClick={() => {
        const ids = new Set<string>(group.interests)
        store.setSetupInterests(selected ? store.setupInterests.filter((interest) => !ids.has(interest)) : [...store.setupInterests, ...group.interests])
      }}>
        {variant === 'rows' ? <><span className="setup-interest-check-box" aria-hidden="true">{selected && <Icon name="check" size={13} />}</span><Icon name={group.icon} size={19} /><span className="setup-interest-label">{group.label}</span><small>{group.description}</small></> : <><Icon name={group.icon} size={21} /><span>{group.label}</span>{selected && <Icon name="check" size={16} className="setup-interest-check" />}</>}
      </button>
    })}
  </div>
}

function OnboardingHandoffStep({
  step,
  onComplete,
  onSkip,
  onBack,
}: {
  step: OnboardingWorkflowStep
  onComplete: () => void
  onSkip: () => void
  onBack: () => void
}) {
  const store = useStore()
  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">{step.title}</h1>
      <p className="muted">{step.description}</p>
      {step.destinations?.map((destination) => (
        <Link key={destination.to} className="btn btn-secondary" to={destination.to} onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }} data-tour={destination === step.destinations?.[0] ? 'setup-current-action' : undefined}>
          {destination.label}<Icon name="right" size={16} />
        </Link>
      ))}
      <p className="muted">Your setup checkpoint is saved before opening this area. Use Back to return here. Opening it does not mark this step complete.</p>
      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onComplete}>I have finished this step</button>
        <button type="button" className="btn btn-ghost" onClick={onSkip}>Continue without configuring</button>
        <button type="button" className="btn btn-ghost" onClick={onBack}><Icon name="back" size={18} />Back</button>
      </div>
    </section>
  )
}

function AdvancedStep({ workflow, onBack, onContinue, onFinish, onChooseStep, onExploreSample }: { workflow: OnboardingWorkflowStep[]; onBack: () => void; onContinue: () => void; onFinish: () => void; onChooseStep: (id: string) => void; onExploreSample: () => void }) {
  const store = useStore()
  const navigate = useNavigate()
  return (
    <section className="setup-studio" aria-labelledby="setup-studio-title">
      <nav className="setup-studio-nav" aria-label="Configuration sections">
        <Logo />
        <p className="setup-studio-nav-title">SETUP</p>
        <div className="setup-studio-nav-scroll">
          <div className="setup-studio-nav-links" onFocus={(event) => {
            const item = event.target as HTMLElement
            if (!item.classList.contains('setup-studio-nav-item')) return
            const strip = event.currentTarget
            const bounds = strip.getBoundingClientRect()
            const target = item.getBoundingClientRect()
            const left = bounds.left + 8
            const right = bounds.right - 8
            if (target.left < left) strip.scrollLeft += left - target.left
            else if (target.right > right) strip.scrollLeft += target.right - right
          }}>
            <button type="button" className="setup-studio-nav-item" aria-current="page" onClick={onBack}><Icon name="home" size={20} />Welcome</button>
            <Link className="setup-studio-nav-item" to="/settings/appearance" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="adjustments" size={20} />Appearance &amp; Accessibility</Link>
            <Link className="setup-studio-nav-item" to="/sources" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="link" size={20} />Sources &amp; Services</Link>
            <Link className="setup-studio-nav-item" to="/settings/storage" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="folder" size={20} />Media Library</Link>
            <button type="button" className="setup-studio-nav-item" onClick={onFinish}><Icon name="checkCircle" size={20} />Finish</button>
          </div>
          <div className="setup-studio-nav-footer">
            <button type="button" className="setup-studio-settings setup-studio-save" onClick={() => { if (store.pauseSetup()) navigate('/', { replace: true }) }}><Icon name="clock" size={17} />Save and leave</button>
            <Link to="/settings" className="setup-studio-settings setup-studio-settings-link" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="settings" size={17} />Settings</Link>
            <button type="button" className="setup-studio-settings setup-studio-cancel" onClick={() => { if (store.cancelSetup()) navigate('/', { replace: true }) }}><Icon name="close" size={17} />Cancel setup</button>
          </div>
        </div>
      </nav>
      <div className="setup-studio-workspace">
        <div className="setup-studio-workspace-scroll">
          <span className="setup-version"><span className="setup-version-brand">Kinora</span><span>v{APP_VERSION}</span></span>
          <h1 id="setup-studio-title" tabIndex={-1}>Welcome to Kinora</h1>
          <h2 className="setup-studio-subtitle">Spatial Configuration Studio</h2>
          <p className="setup-studio-description">Set up your media centre the way you want. Choose a path below, add the sources and services you use, and configure your viewing experience in a few clear steps.</p>
          <p className="setup-studio-privacy">No Kinora account is required. Optional services connect only when you choose.</p>
          <fieldset className="setup-studio-paths">
            <legend className="sr-only">Choose how to get started</legend>
            <button type="button" aria-pressed={store.setupPath === 'easy'} onClick={() => store.setSetupPath('easy')}>
              <Icon name="sparkles" size={24} /><span><strong>Easy Setup</strong><small>Get started quickly with recommended settings.</small></span><span className="setup-studio-choice" aria-hidden="true" />
            </button>
            <button type="button" aria-pressed={store.setupPath !== 'easy'} onClick={() => store.setSetupPath('advanced')}>
              <Icon name="adjustments" size={24} /><span><strong>Advanced Setup</strong><small>Review the appearance, playback, sources and devices supported by this build.</small></span><span className="setup-studio-choice" aria-hidden="true" />
            </button>
            <Link to="/settings/data?restore=encrypted" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}><Icon name="history" size={24} /><span><strong>Restore a backup</strong><small>Inspect and restore a password-protected Kinora backup.</small></span><Icon name="right" size={18} /></Link>
            <button type="button" onClick={onExploreSample}><Icon name="library" size={24} /><span><strong>Explore sample content</strong><small>Try Kinora with sample films, series, music and more.</small></span><Icon name="right" size={18} /></button>
            <button type="button" onClick={() => { if (store.deferSetup()) navigate('/', { replace: true }) }}><Icon name="clock" size={24} /><span><strong>Set up later</strong><small>Skip setup now and go to Kinora. You can configure everything later in Settings.</small></span><Icon name="right" size={18} /></button>
          </fieldset>
          <div className="setup-studio-lower">
            <fieldset className="setup-studio-interests">
              <legend>Optional activities</legend>
              <p>Pick what you want to use. This changes the suggested steps, not your library or accounts.</p>
              <InterestOptions variant="rows" />
            </fieldset>
            <section className="setup-studio-next" aria-label="What happens next">
              <SetupChecklist variant="studio" title="What happens next" onSelect={onChooseStep} />
            </section>
          </div>
          <details className="setup-studio-compact-preview">
            <summary>
              <span>Setup plan details</span>
              <Icon name="down" size={18} className="setup-studio-plan-chevron" aria-hidden="true" />
            </summary>
            <div className="setup-studio-plan-details">
              <p>Path: <strong>{store.setupPath === 'easy' ? 'Easy Setup' : 'Advanced Setup'}</strong></p>
              <p>The checklist above shows your selected steps. Optional activities can be finished later.</p>
              <p>Connecting or signing in can make a catalogue available, but does not confirm playback.</p>
            </div>
          </details>
        </div>
        <div className="setup-studio-footer">
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back to Welcome</button>
          <button type="button" className="btn btn-primary" onClick={onContinue}>Continue setup<Icon name="right" size={17} /></button>
        </div>
      </div>
      <aside className="setup-studio-preview" aria-label="Setup summary">
        <h2>Setup Preview</h2>
        <p>This shows the steps selected for this setup. Optional work stays optional.</p>
        <div className="setup-preview-path"><Icon name={store.setupPath === 'easy' ? 'sparkles' : 'adjustments'} size={17} />Path: {store.setupPath === 'easy' ? 'Easy Setup' : 'Advanced Setup'}</div>
        <SetupPlan steps={workflow} completedSteps={store.setupCompletedSteps} unresolvedRequirements={store.setupUnresolvedRequirements} interruptedOperations={store.setupInterruptedOperations} />
        <p className="setup-preview-footnote">Choose an optional activity to add its steps to this preview. You can return to unfinished steps later.</p>
      </aside>
    </section>
  )
}

function SetupPlan({ steps, completedSteps, unresolvedRequirements, interruptedOperations }: { steps: OnboardingWorkflowStep[]; completedSteps: readonly string[]; unresolvedRequirements: string[]; interruptedOperations: readonly string[] }) {
  const plannedSteps = steps.filter(({ id }) => id !== 'done')
  return (
    <section className="setup-preview-plan" aria-label="Steps in this setup">
      <p className="setup-preview-label">IN THIS PATH</p>
      {plannedSteps.length > 0 ? <ul>
        {plannedSteps.map((step) => <li key={step.id}>
          <span>{step.title}</span>
          <small>{hasInterruptedOnboardingStep(step.id, interruptedOperations) ? 'Review needed' : isSavedOnlyOnboardingStep(step, completedSteps) ? 'Saved, setup not completed' : step.completed ? 'Complete' : unresolvedRequirements.includes(step.id) ? 'Optional' : 'In this path'}</small>
        </li>)}
      </ul> : <p className="setup-preview-plan-empty">Choose one or more media areas to preview their setup steps.</p>}
      <p className="setup-preview-plan-note">The checklist tracks setup. Connecting or signing in can make a catalogue available; neither confirms that an item will play.</p>
    </section>
  )
}

function ChannelsStep({ onNext, onBack, operationEpoch, setupFetchIds }: { onNext: () => void; onBack: () => void; operationEpoch: { current: number }; setupFetchIds: { current: Set<string> } }) {
  const store = useStore()
  const { playlistUrl, playlistName, sourceIndexUrl, sourceIndexQuery } = store.setupDraft
  const draftRef = useRef(store.setupDraft)
  draftRef.current = store.setupDraft
  const [vkOpen, setVkOpen] = useState(false)
  const [rawIndexReport, setIndexReport] = useState<SourceIndexReport | null>(null)
  const indexOwner=useRef<typeof store.sourceEditOwner|null>(null)
  const indexAddress=useRef<string|null>(null)
  const indexInputEpoch=useRef(0)
  const indexQueryEpoch=useRef(0)
  const clearIndexReport=()=>{indexOwner.current=null;indexAddress.current=null;setIndexReport(null)}
  const indexReport=indexOwner.current===store.sourceEditOwner&&indexAddress.current===sourceIndexUrl.trim()?rawIndexReport:null
  const beginSourceImport=useSourceImportLease(store.sourceEditOwner,store.canWriteSourceOwner,!store.isKidsMode)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The outgoing import lease cannot clear UI owned by a new profile epoch.
  // Retire its indicator and preview here, keeping the profile's own draft.
  useLayoutEffect(() => {
    setBusy(null)
    setError(null)
    indexOwner.current = null
    indexAddress.current = null
    setIndexReport(null)
  }, [store.sourceEditOwner, store.isKidsMode])
  const beginOperation = (kind: Exclude<SetupOperationKind, 'guide'>) => {
    const id = createSetupOperationId(kind)
    return store.beginSetupOperation(id) ? id : null
  }

  const playlistEntries = useMemo(() => {
    if (!indexReport) return []
    const playlists = indexReport.entries.filter((e) => e.kind === 'playlist')
    const q = sourceIndexQuery.trim().toLowerCase()
    if (!q) return playlists.slice(0, 12)
    return playlists
      .filter((e) => e.name.toLowerCase().includes(q) || e.category.toLowerCase().includes(q))
      .slice(0, 12)
  }, [indexReport, sourceIndexQuery])

  const addDirectPlaylist = async () => {
    const trimmed = playlistUrl.trim()
    const requestedName = playlistName.trim()
    if (!trimmed) return
    const lease=beginSourceImport()
    if(!lease)return
    const operation = operationEpoch.current
    const operationId = beginOperation('playlist')
    if (!operationId) {lease.finish();return}
    const current=()=>lease.current()&&operationEpoch.current===operation&&draftRef.current.playlistUrl.trim()===trimmed&&draftRef.current.playlistName.trim()===requestedName
    setupFetchIds.current.add(operationId)
    setBusy('direct')
    setError(null)
    try {
      const result = await readForPreview(() => fetchPlaylist(trimmed, operationId))
      if (!current()) return
      if ('error' in result) return setError(result.error)
      const taken = [...store.playlists, ...store.guides, ...store.sources, ...store.xtreamSources].map((x) => x.name)
      const desired = requestedName || addressLabel(trimmed)
      const finalName = uniqueImportName(desired, 'Playlist', taken)
      const receipt=await store.addCheckedPlaylist({ name: finalName, origin: 'url', url: trimmed, label: addressLabel(trimmed) },result.report,current)
      if (!current()) return
      if (receipt.status!=='saved') return setError(receipt.status==='uncertain'?'The playlist save could not be verified. Restart Kinora before retrying.':'Kinora read the playlist but could not save it. Check available storage and try again.')
      store.updateSetupDraft({ playlistUrl: '', playlistName: '' })
    } finally {
      store.finishSetupOperation(operationId)
      setupFetchIds.current.delete(operationId)
      if (lease.finish()&&operationEpoch.current===operation) setBusy(null)
    }
  }

  const loadIndex = async () => {
    const trimmed = sourceIndexUrl.trim()
    if (!trimmed) return
    const lease=beginSourceImport()
    if(!lease)return
    const operation = operationEpoch.current
    const operationId = beginOperation('index')
    if (!operationId) {lease.finish();return}
    const inputEpoch=indexInputEpoch.current
    const current=()=>lease.current()&&operationEpoch.current===operation&&indexInputEpoch.current===inputEpoch&&draftRef.current.sourceIndexUrl.trim()===trimmed
    setupFetchIds.current.add(operationId)
    setBusy('index')
    // Explicit reload retires the prior report: refusal must not look like a
    // newly checked list for the same address.
    clearIndexReport()
    setError(null)
    try {
      const report = await fetchSourceIndex(trimmed, operationId)
      if (!current()) return
      if (!report) {
        setError('Loading remote source indexes requires the Kinora desktop app.')
      } else {
        indexOwner.current=store.sourceEditOwner
        indexAddress.current=trimmed
        setIndexReport(report)
      }
    } catch (e) {
      if (!current()) return
      setError(e instanceof Error ? e.message : 'Kinora could not read this source index.')
    } finally {
      store.finishSetupOperation(operationId)
      setupFetchIds.current.delete(operationId)
      if (lease.finish()&&operationEpoch.current===operation) setBusy(null)
    }
  }

  const addFromIndex = async (entry: SourceIndexEntry) => {
    if(!indexReport||!indexReport.entries.includes(entry))return
    const lease=beginSourceImport()
    if(!lease)return
    const operation = operationEpoch.current
    const requestedIndex = sourceIndexUrl.trim()
    const requestedQuery = sourceIndexQuery.trim()
    const operationId = beginOperation('playlist')
    if (!operationId) {lease.finish();return}
    const inputEpoch=indexInputEpoch.current,queryEpoch=indexQueryEpoch.current
    const current=()=>lease.current()&&operationEpoch.current===operation&&indexInputEpoch.current===inputEpoch&&indexQueryEpoch.current===queryEpoch&&draftRef.current.sourceIndexUrl.trim()===requestedIndex&&draftRef.current.sourceIndexQuery.trim()===requestedQuery
    setupFetchIds.current.add(operationId)
    setBusy(entry.id)
    setError(null)
    try {
      const result = await readForPreview(() => fetchPlaylist(entry.url, operationId))
      if (!current()) return
      if ('error' in result) return setError(result.error)
      const taken = [...store.playlists, ...store.guides, ...store.sources, ...store.xtreamSources].map((x) => x.name)
      const receipt=await store.addCheckedPlaylist(
        { name: uniqueImportName(entry.name, indexReport.title, taken), origin: 'url', url: entry.url, label: addressLabel(entry.url) },
        result.report,current,
      )
      if (!current()) return
      if(receipt.status!=='saved')setError(receipt.status==='uncertain'?'The playlist save could not be verified. Restart Kinora before retrying.':'Kinora read the playlist but could not save it. Check available storage and try again.')
    } finally {
      store.finishSetupOperation(operationId)
      setupFetchIds.current.delete(operationId)
      if (lease.finish()&&operationEpoch.current===operation) setBusy(null)
    }
  }

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Add your channel source</h1>
      <p className="muted">
        A TV provider supplies your channels. Enter the M3U or M3U8 playlist address it gives you, or browse an index to find a playlist.
        An index lists sources; it does not supply channels by itself. Only add sources you are allowed to use.
      </p>
      <p className="muted">Addresses you have not submitted stay in this session. A saved playlist tells Kinora where to find channels; open a channel in Live TV to check that it plays.</p>
      <p className="sr-only" role="status" aria-live="polite">{busy === 'direct' ? 'Adding playlist...' : busy === 'index' ? 'Reading source index...' : busy ? 'Adding selected playlist...' : ''}</p>
      <ContextualTip beforeHelp={store.pauseSetup}>Start with a playlist you already have permission to use. You can skip this step and connect a source later. Opening Help saves your setup position first.</ContextualTip>

      {!inNativeShell() ? (
        <StateBlock icon="warning" title="This needs the desktop app">
          Channel playlists and source indexes are read by the Kinora desktop app.
        </StateBlock>
      ) : (
        <>
          {store.playlists.length > 0 && (
            <div className="setup-card-box">
              <strong>Added Sources ({store.playlists.length})</strong>
              <ul style={{ margin: 0, paddingLeft: '20px' }}>
                {store.playlists.map((p) => (
                  <li key={p.id}>
                    {p.name} ({p.channels.length} channels)
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="setup-card-box">
            <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <strong>M3U / M3U8 Playlist URL</strong>
              <input
                className="input"
                type="url"
                placeholder="https://example.com/channels.m3u"
                value={playlistUrl}
                onChange={(e) => { setError(null); store.updateSetupDraft({ playlistUrl: e.target.value }) }}
                data-tour="setup-current-action"
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span className="faint">Name (optional)</span>
              <input
                className="input"
                type="text"
                placeholder="My Live TV"
                value={playlistName}
                onChange={(e) => { setError(null); store.updateSetupDraft({ playlistName: e.target.value }) }}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy !== null || !playlistUrl.trim()}
                onClick={() => void addDirectPlaylist()}
              >
                {busy === 'direct' ? 'Adding playlist...' : 'Add Playlist'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setVkOpen(true)}
                aria-label="Open on-screen keyboard for playlist URL"
              >
                <Icon name="keyboard" size={16} />
                <span>On-Screen Keyboard</span>
              </button>
            </div>
            <VirtualKeyboard
              open={vkOpen}
              value={playlistUrl}
              onChange={(value) => store.updateSetupDraft({ playlistUrl: value })}
              onSubmit={() => { setVkOpen(false); void addDirectPlaylist() }}
              onClose={() => setVkOpen(false)}
              title="Enter Playlist URL"
              placeholder="https://example.com/channels.m3u"
              urlMode={true}
            />
          </div>

          <div className="setup-card-box">
            <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <strong>Or browse a Source Index (GitHub repo, Markdown list, or JSON manifest)</strong>
              <input
                className="input"
                type="url"
                placeholder="https://github.com/owner/repo or https://example.com/index.json"
                value={sourceIndexUrl}
                onChange={(e) => {
                  if(e.target.value.trim()!==draftRef.current.sourceIndexUrl.trim()){indexInputEpoch.current++;clearIndexReport()}
                  setError(null);store.updateSetupDraft({sourceIndexUrl:e.target.value})
                }}
              />
            </label>
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy !== null || !sourceIndexUrl.trim()}
                onClick={() => void loadIndex()}
              >
                {busy === 'index' ? 'Reading index...' : 'Load Source Index'}
              </button>
            </div>

            {indexReport && (
              <>
                <label className="setup-search">
                  <span className="sr-only">Filter playlists in index</span>
                  <Icon name="search" size={18} />
                  <input
                    className="input"
                    type="search"
                    placeholder={`Filter ${indexReport.title}`}
                    value={sourceIndexQuery}
                    onChange={(e) => {if(e.target.value.trim()!==draftRef.current.sourceIndexQuery.trim())indexQueryEpoch.current++;setError(null);store.updateSetupDraft({sourceIndexQuery:e.target.value})}}
                  />
                </label>
                <ul className="setup-list">
                  {playlistEntries.map((e) => {
                    const added = store.playlists.some((p) => p.url === e.url)
                    return (
                      <li key={e.id}>
                        <button
                          type="button"
                          className="setup-row"
                          disabled={added || busy !== null}
                          onClick={() => void addFromIndex(e)}
                        >
                          <span aria-hidden="true" className="setup-flag"><Icon name="live" /></span>
                          <strong>{e.name}</strong>
                          <span className="faint">
                            {added ? 'Added' : busy === e.id ? 'Reading...' : e.channels !== null ? `${e.channels} listed` : 'Add'}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {playlistEntries.length === 0 && <p className="muted">No playlist matches that filter.</p>}
              </>
            )}
          </div>

          {error && <p className="field-error" role="alert">{error}</p>}
        </>
      )}

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onNext} data-tour="setup-current-action">
          {store.playlists.length > 0 ? 'Continue' : 'Skip this step'}
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <Icon name="back" size={18} />
          Back
        </button>
        <Link to="/sources?tab=discovery" className="text-link" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
          Manage source indexes in Discovery
        </Link>
      </div>
    </section>
  )
}

function GuideStep({
  onNext,
  onBack,
  operationEpoch,
  setupFetchIds,
}: {
  onNext: (outcome: 'completed' | 'deferred') => void
  onBack: () => void
  operationEpoch: { current: number }
  setupFetchIds: { current: Set<string> }
}) {
  const store = useStore()
  const { guideUrl } = store.setupDraft
  const draftRef = useRef(store.setupDraft)
  draftRef.current = store.setupDraft
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const beginSourceImport=useSourceImportLease(store.sourceEditOwner,store.canWriteSourceOwner,!store.isKidsMode)
  useLayoutEffect(() => {
    setBusy(false)
    setError(null)
  }, [store.sourceEditOwner, store.isKidsMode])
  const beginOperation = () => {
    const id = createSetupOperationId('guide')
    return store.beginSetupOperation(id) ? id : null
  }

  const add = async (url: string, name: string) => {
    const requestedUrl = url.trim()
    if (!requestedUrl) return
    const lease=beginSourceImport()
    if(!lease)return
    const operation = operationEpoch.current
    const operationId = beginOperation()
    if (!operationId) {lease.finish();return}
    const current=()=>lease.current()&&operationEpoch.current===operation&&draftRef.current.guideUrl.trim()===requestedUrl
    setupFetchIds.current.add(operationId)
    setBusy(true)
    setError(null)
    const guideId = `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    let preserveCache=false
    let publication:string|undefined
    try {
      const result = await readGuideForPreview(
        async()=>{const summary=await fetchGuide(guideId,requestedUrl,operationId);publication=summary?.publication;return summary},
        async () => ({ matched: 0, wanted: 0 }),
      )
      if (!current()) return
      if ('error' in result) { setError(result.error); return }
      const taken = [...store.playlists, ...store.guides, ...store.sources, ...store.xtreamSources].map((x) => x.name)
      const finalName = taken.some(existing=>existing.toLowerCase()===name.toLowerCase()) ? uniqueImportName(name,'Guide',taken) : name
      preserveCache=true
      const receipt=await store.addCheckedGuide(guideId, {
        name: finalName, origin: 'url', url: requestedUrl, label: addressLabel(requestedUrl),
        playlists: store.playlists.map((p) => p.id),
      },result.summary,current)
      preserveCache=receipt.status!=='failed'
      if(!current())return
      if (receipt.status === 'uncertain') return setError('The guide save could not be verified. Restart Kinora before retrying.')
      if (receipt.status === 'failed') {
        return setError(receipt.reason === 'guide-preview-stale'
          ? 'This guide changed before it could be saved. Read it again.'
          : 'Kinora read the guide but could not save it. Check available storage and try again.')
      }
      store.updateSetupDraft({ guideUrl: '' })
      onNext('completed')
    } finally {
      if(!preserveCache)await removeGuide(guideId,publication).catch(()=>undefined)
      store.finishSetupOperation(operationId)
      setupFetchIds.current.delete(operationId)
      if (lease.finish()&&operationEpoch.current===operation) setBusy(false)
    }
  }

  const now = Date.now()
  const listingStatus = (guide: GuideSource) => {
    const restoring = store.isRestoringGuide(guide)
    if (!restoring && guide.status !== 'importing' && !validXtreamPublication(guide.summary?.publication)) {
      return guide.status === 'failed' ? 'Refresh failed · Listings unavailable' : 'Listings unavailable'
    }
    return guideStatusText(guide, now, restoring)
  }
  const existingGuides = store.guides
  const canCheckGuideMatches = store.playlists.some((playlist) =>
    playlist.channels.length > 0 && existingGuides.some((guide) => guide.playlists.includes(playlist.id)),
  )

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Electronic Programme Guide (EPG)</h1>
      <p className="muted">
        An XMLTV guide lists programmes and times. It does not add channels or play video.
        Add your guide's .xml or .xml.gz address separately from your channel playlist.
      </p>
      <p className="muted">Addresses you have not submitted stay in this session. A saved guide can be matched to channels; it does not verify their streams.</p>
      <p className="sr-only" role="status" aria-live="polite">{busy ? 'Reading guide...' : ''}</p>
      {existingGuides.length > 0 && <p className="muted">{canCheckGuideMatches
        ? 'Check channel matches and listing availability in TV Guide.'
        : 'Save a channel source before matching this guide to channels.'}</p>}

      {existingGuides.length > 0 && (
        <div className="setup-card-box">
          <strong>Saved TV guides ({existingGuides.length})</strong>
          <ul style={{ margin: 0, paddingLeft: '20px' }}>
            {existingGuides.map((g) => (
              <li key={g.id}>
                {g.name} ({listingStatus(g)})
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="setup-card-box">
        <label style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <strong>Add Custom XMLTV Guide URL</strong>
          <input
            className="input"
            type="url"
            placeholder="https://example.com/epg.xml.gz"
            value={guideUrl}
            onChange={(e) => { setError(null); store.updateSetupDraft({ guideUrl: e.target.value }) }}
            data-tour="setup-current-action"
          />
        </label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !guideUrl.trim()}
            onClick={() => void add(guideUrl, 'Custom Guide')}
          >
            {busy ? 'Reading guide...' : 'Add XMLTV Guide'}
          </button>
        </div>
      </div>

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={() => onNext(store.guides.length > 0 ? 'completed' : 'deferred')}>
          {store.guides.length > 0 ? 'Continue' : 'Skip guide'}
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <Icon name="back" size={18} />
          Back
        </button>
      </div>
    </section>
  )
}

function ArtworkStep({
  onNext,
  onBack,
}: {
  onNext: () => void
  onBack: () => void
}) {
  const store = useStore()
  const { prefs } = store
  const [autoEnrichEpg, setAutoEnrichEpg] = useState(() => loadMetadataConfig().autoEnrichEpg)
  const [artworkSaveError, setArtworkSaveError] = useState(false)
  const [cinematicSaveError, setCinematicSaveError] = useState(false)
  const [metadataSaveError, setMetadataSaveError] = useState(false)

  useEffect(() => {
    const readCurrent = () => setAutoEnrichEpg(loadMetadataConfig().autoEnrichEpg)
    window.addEventListener('kinora:metadata-config-changed', readCurrent)
    window.addEventListener('storage', readCurrent)
    return () => {
      window.removeEventListener('kinora:metadata-config-changed', readCurrent)
      window.removeEventListener('storage', readCurrent)
    }
  }, [])

  const updateMetaEnrichment = (enabled: boolean) => {
    // Setup edits exactly one public preference. Never submit a credential
    // snapshot or stale sibling settings from when this step was mounted.
    const saved = saveMetadataPublicPreference('autoEnrichEpg', enabled)
    setAutoEnrichEpg(loadMetadataConfig().autoEnrichEpg)
    setMetadataSaveError(!saved)
  }

  return (
    <section className="setup-card setup-wide" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Logos & Artwork Privacy</h1>
      <p className="muted">
        Kinora can show channel logos and programme stills. Source credentials are managed separately from these artwork settings.
      </p>
      <p className="muted" style={{ fontSize: '0.8125rem', borderLeft: '2px solid var(--line-strong)', paddingLeft: '10px' }}>
        Privacy disclosure: When Kinora fetches an image, its host sees your IP address. Turning off programme artwork
        does not disconnect your sources or turn off optional metadata lookups.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div className="setup-option-card">
          <div className="set-text">
            <strong>Show Programme Artwork</strong>
            <span className="faint">Displays programme thumbnails and stills inside Live TV and guides.</span>
          </div>
          <Switch
            checked={prefs.guideArt}
            onChange={(guideArt) => setArtworkSaveError(!store.importPrefs({ guideArt }))}
            label="Show Programme Artwork"
            dataTour="setup-current-action"
          />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Cinematic Artwork Backgrounds</strong>
            <span className="faint">Atmospheric backdrop imagery on details sheets, hero stages, and cards.</span>
          </div>
          <Switch
            checked={prefs.showArtworkBackgrounds}
            onChange={(showArtworkBackgrounds) => setCinematicSaveError(!store.importPrefs({ showArtworkBackgrounds }))}
            label="Cinematic Artwork Backgrounds"
          />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Open Metadata Enrichment (TVMaze / TMDb)</strong>
            <span className="faint">Optional lookup for synopsis, episode names, and poster art for known titles.</span>
          </div>
          <Switch
            checked={autoEnrichEpg}
            onChange={updateMetaEnrichment}
            label="Open Metadata Enrichment"
          />
        </div>
      </div>
      {artworkSaveError && <p className="field-error" role="alert">Kinora could not save your programme artwork setting. Check available storage and try again.</p>}
      {cinematicSaveError && <p className="field-error" role="alert">Kinora could not save your cinematic artwork setting. Check available storage and try again.</p>}
      {metadataSaveError && <p className="field-error" role="alert">Kinora could not save your metadata enrichment preference. Check available storage and try again.</p>}

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onNext} disabled={artworkSaveError || cinematicSaveError || metadataSaveError} data-tour="setup-current-action">
          Continue setup
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <Icon name="back" size={18} />
          Back
        </button>
      </div>
    </section>
  )
}

function AppearanceStep({
  onComplete,
  onSkip,
  onBack,
}: {
  onComplete: () => void
  onSkip: () => void
  onBack: () => void
}) {
  const store = useStore()
  const savedPrefs = store.prefs
  const [draft, setDraft] = useState<AppearanceLookSettings>(() => appearanceLookSettings(savedPrefs))
  const [reduceMotionDraft, setReduceMotionDraft] = useState(savedPrefs.reduceMotion)
  const [reduceTransparencyDraft, setReduceTransparencyDraft] = useState(savedPrefs.reduceTransparency)
  const [saveError, setSaveError] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(appearanceLookSettings(savedPrefs)) ||
    reduceMotionDraft !== savedPrefs.reduceMotion ||
    reduceTransparencyDraft !== savedPrefs.reduceTransparency

  const applyConfig = (config: AppearanceLookSettings, reduceMotion: boolean, reduceTransparency: boolean, prefs: Prefs) => {
    const root = document.documentElement
    const systemTheme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    const appearance = resolveAppearance({
      theme: config.theme, accent: config.accent, customAccent: config.customAccent,
      appearance: config.appearance, themeMode: config.themeMode, systemTheme,
    })
    root.dataset.theme = appearance.theme
    const geometry = resolveGeometry(config.geometry)
    const typography = resolveTypography(config.typography, prefs.textSize)
    const systemReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const motion = resolveMotion(config.motion, { reduceMotion, animatedTransitions: prefs.animatedTransitions, systemReducedMotion })
    const environment = readMaterialEnvironment(reduceTransparency)
    const material = resolveMaterial(config.material, environment)
    root.dataset.geometryPreset = geometry.config.preset
    root.dataset.typographyDensity = typography.config.density
    root.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
    root.dataset.motionSource = systemReducedMotion ? 'system' : reduceMotion || !prefs.animatedTransitions ? 'application' : 'preference'
    root.dataset.transparency = environment.reducedTransparency ? 'reduced' : 'full'
    root.dataset.materialStyle = material.requested.blur > 0 && material.requested.tier !== 'solid' ? 'optical' : 'solid'
    root.dataset.materialTier = material.effective.tier
    root.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
    root.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
    applyInlineAppearanceTokens(root, { ...appearance.tokens, ...geometry.tokens, ...typography.tokens, ...motion.tokens, ...material.tokens })
  }
  const restoreSavedAppearance = useRef<() => void>(() => {})
  const applyLivePreview = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    restoreSavedAppearance.current = () => applyConfig(appearanceLookSettings(savedPrefs), savedPrefs.reduceMotion, savedPrefs.reduceTransparency, savedPrefs)
    applyLivePreview.current = () => applyConfig(draft, reduceMotionDraft, reduceTransparencyDraft, savedPrefs)
    applyLivePreview.current()
  }, [draft, reduceMotionDraft, reduceTransparencyDraft, savedPrefs])

  // The application's persisted appearance also responds to these system
  // events. Reapply the latest owned draft after those listeners, before paint.
  // Cancel pending frames when the keyed preview leaves so old owners cannot
  // overwrite the restored saved appearance.
  useLayoutEffect(() => {
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        frame = null
        applyLivePreview.current()
      })
    }
    const queries = [
      '(prefers-color-scheme: dark)',
      '(prefers-reduced-motion: reduce)',
      '(prefers-reduced-transparency: reduce)',
      '(forced-colors: active)',
      '(prefers-contrast: more)',
    ].map((query) => window.matchMedia?.(query))
    for (const query of queries) query?.addEventListener?.('change', schedule)
    return () => {
      for (const query of queries) query?.removeEventListener?.('change', schedule)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [])
  // Preview changes own the current appearance. Restore the latest persisted
  // profile only when the keyed appearance step actually leaves the screen.
  useLayoutEffect(() => () => restoreSavedAppearance.current(), [])

  const chooseLook = (profile: 'spatial' | 'classic') => {
    const preset = THEME_PRESETS.find((item) => item.profile === profile)!
    const material = profile === 'spatial' ? defaultSpatialMaterial : classicMaterial
    setDraft((current) => ({
      ...current,
      theme: preset.theme,
      themeMode: preset.theme,
      accent: preset.accent,
      customAccent: preset.accentHex,
      appearance: profile === 'spatial'
        ? defaultPrefs.appearance
        : { accentDistribution: 'balanced', accentIntensity: 0.55, secondaryAccentMode: 'inherited', secondaryAccent: null, environmentTint: null, roleOverrides: {} },
      material: { ...material, values: { ...material.values, tier: current.material.values.tier } },
      geometry: defaultGeometry,
      typography: current.typography,
      motion: defaultMotion,
    }))
  }

  const isSpatialActive = draft.material.preset !== 'matte'

  const revertPreview = () => {
    setDraft(appearanceLookSettings(savedPrefs))
    setReduceMotionDraft(savedPrefs.reduceMotion)
    setReduceTransparencyDraft(savedPrefs.reduceTransparency)
    setSaveError(false)
  }

  const applyAndContinue = () => {
    const patch: Partial<Prefs> = {
      ...draft,
      reduceMotion: reduceMotionDraft,
      reduceTransparency: reduceTransparencyDraft,
    }
    if (!store.importPrefs(patch)) {
      setSaveError(true)
      return
    }
    const committed = { ...savedPrefs, ...patch }
    restoreSavedAppearance.current = () => applyConfig(appearanceLookSettings(committed), committed.reduceMotion, committed.reduceTransparency, committed)
    setSaveError(false)
    onComplete()
  }

  return (
    <section className="setup-card setup-wide setup-appearance-step" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Make Kinora yours</h1>
      <p className="muted">
        Preview Spatial Glass or Kinora Classic, choose your accent and text comfort, and apply the look to this profile.
        Changes preview live and only save when you apply them.
      </p>

      <div className="setup-appearance-presets" role="group" aria-label="Choose a Kinora look">
        <button
          type="button"
          className={`setup-appearance-card material-surface${isSpatialActive ? ' is-active' : ''}`}
          data-material-surface="content"
          aria-pressed={isSpatialActive}
          onClick={() => chooseLook('spatial')}
          data-tour="setup-current-action"
        >
          <strong>Spatial Glass</strong>
          <span className="faint">Layered translucent navigation, floating overlays, and calm readable content cards.</span>
        </button>
        <button
          type="button"
          className={`setup-appearance-card material-surface${!isSpatialActive ? ' is-active' : ''}`}
          data-material-surface="content"
          aria-pressed={!isSpatialActive}
          onClick={() => chooseLook('classic')}
        >
          <strong>Kinora Classic</strong>
          <span className="faint">Opaque graphite surfaces with crisp borders and zero backdrop blur.</span>
        </button>
      </div>

      <div className="setup-card-box">
        <div className="setup-appearance-row">
          <label htmlFor="setup-spatial-env">
            <strong>Spatial environment</strong>
            <span className="faint">Adjusts translucent surface atmosphere without replacing your accent.</span>
          </label>
          <select
            id="setup-spatial-env"
            className="select"
            value={SPATIAL_ENVIRONMENTS.find(({ tint, secondary }) => draft.appearance.environmentTint === tint && draft.appearance.secondaryAccent === secondary)?.tint ?? ''}
            onChange={(event) => {
              const env = SPATIAL_ENVIRONMENTS.find(({ tint }) => tint === event.target.value)
              if (!env) return
              setDraft((current) => ({
                ...current,
                appearance: { ...current.appearance, environmentTint: env.tint, secondaryAccent: env.secondary, secondaryAccentMode: 'custom' },
              }))
            }}
          >
            <option value="" disabled>Custom environment</option>
            {SPATIAL_ENVIRONMENTS.map(({ name, tint }) => <option key={tint} value={tint}>{name}</option>)}
          </select>
        </div>

        <div className="setup-appearance-row">
          <div>
            <strong>Accent colour</strong>
            <span className="faint">Highlights primary actions, active navigation, and keyboard focus.</span>
          </div>
          <div className="setup-accent-swatches" role="radiogroup" aria-label="Onboarding accent colour">
            {(Object.entries(ACCENTS) as [AccentName, string][]).map(([name, hex]) => {
              const selected = draft.accent === name
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`Accent ${name}`}
                  className={`setup-accent-swatch${selected ? ' is-active' : ''}`}
                  style={{ background: hex }}
                  onClick={() => setDraft((current) => ({ ...current, accent: name }))}
                >
                  {selected && <Icon name="check" size={14} />}
                </button>
              )
            })}
          </div>
        </div>

        <div className="setup-appearance-row">
          <label htmlFor="setup-text-scale">
            <strong>Text scale ({Math.round(draft.typography.textScale)}%)</strong>
            <span className="faint">Adjust interface text size for desktop or living-room distance.</span>
          </label>
          <input
            id="setup-text-scale"
            aria-label="Onboarding text scale"
            type="range"
            min="85"
            max="150"
            step="5"
            value={draft.typography.textScale}
            onChange={(event) => setDraft((current) => ({
              ...current,
              typography: { ...current.typography, textScale: Number(event.target.value) },
            }))}
          />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Reduce transparency</strong>
            <span className="faint">Use solid opaque panels instead of translucent glass.</span>
          </div>
          <Switch checked={reduceTransparencyDraft} onChange={setReduceTransparencyDraft} label="Reduce transparency" />
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Reduce motion</strong>
            <span className="faint">Minimise interface transitions and animations.</span>
          </div>
          <Switch checked={reduceMotionDraft} onChange={setReduceMotionDraft} label="Reduce motion" />
        </div>
      </div>

      {saveError && <p className="field-error" role="alert">Kinora could not save your appearance settings. Check available storage and try again.</p>}

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={applyAndContinue}>
          {dirty ? 'Apply to this profile & Continue' : 'Keep current look & Continue'}
          <Icon name="right" size={18} />
        </button>
        {dirty && <button type="button" className="btn btn-secondary" onClick={revertPreview}>Revert preview</button>}
        <button type="button" className="btn btn-ghost" onClick={onSkip}>Continue without configuring</button>
        <Link className="btn btn-ghost" to="/settings/appearance" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
          Open full Appearance Studio
        </Link>
        <button type="button" className="btn btn-ghost" onClick={onBack}><Icon name="back" size={18} />Back</button>
      </div>
    </section>
  )
}

function DevicesStep({
  onComplete,
  onSkip,
  onBack,
}: {
  onComplete: () => void
  onSkip: () => void
  onBack: () => void
}) {
  const store = useStore()
  const isNative = inNativeShell()
  // Observe the existing navigation poll. Opening Setup must not probe hardware.
  const [controllers, setControllers] = useState(() => ({
    count: getConnectedGamepadsSnapshot().length, status: getGamepadReadStatus(),
  }))
  useEffect(() => {
    const sync = () => setControllers({ count: getConnectedGamepadsSnapshot().length, status: getGamepadReadStatus() })
    window.addEventListener('kinora:gamepads-changed', sync)
    sync()
    return () => window.removeEventListener('kinora:gamepads-changed', sync)
  }, [])
  const hasSpeechApi = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)

  const [viewingModeError, setViewingModeError] = useState(false)
  const setViewingMode = (mode: 'desktop' | 'tv') => {
    const { viewMode, layoutMode, desktopLayoutMode } = prefsForViewMode(store.prefs, mode)
    if (store.prefs.viewMode === viewMode && store.prefs.layoutMode === layoutMode && store.prefs.desktopLayoutMode === desktopLayoutMode) {
      setViewingModeError(false)
      return
    }
    setViewingModeError(!store.importPrefs({ viewMode, layoutMode, desktopLayoutMode }))
  }

  return (
    <section className="setup-card setup-wide setup-devices-step" aria-labelledby="setup-title">
      <h1 id="setup-title" className="title-l">Devices and controls</h1>
      <p className="muted">
        Kinora checks only what this runtime supports. Nothing scans your network, starts a remote server, or opens your microphone during setup.
      </p>

      <div className="setup-card-box">
        <div className="setup-option-card">
          <div className="set-text">
            <strong>Navigation &amp; viewing mode</strong>
            <span className="faint">
              Keyboard and D-pad navigation are active. Choose 10ft TV Mode for larger remote targets across Kinora.
            </span>
          </div>
          <div className="setup-device-mode-toggle" role="group" aria-label="Viewing mode">
            <button
              type="button"
              className={`chip${store.prefs.viewMode !== 'tv' ? ' is-active' : ''}`}
              aria-pressed={store.prefs.viewMode !== 'tv'}
              onClick={() => setViewingMode('desktop')}
              data-tour="setup-current-action"
            >
              Desktop
            </button>
            <button
              type="button"
              className={`chip${store.prefs.viewMode === 'tv' ? ' is-active' : ''}`}
              aria-pressed={store.prefs.viewMode === 'tv'}
              onClick={() => setViewingMode('tv')}
            >
              TV Mode (10ft)
            </button>
          </div>
          {viewingModeError && <p className="field-error" role="alert">Kinora could not save the viewing mode. Check available storage and try again.</p>}
        </div>

        <div data-tour="setup-devices-guide" />

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Gamepads &amp; remote shortcuts</strong>
            <span className="faint" role="status">
              {controllers.status === 'blocked'
                ? 'Controller detection could not be checked. Use the keyboard or check again in Controls.'
                : controllers.status === 'unsupported'
                  ? 'Gamepad API is unavailable in this environment. Standard keyboard shortcuts remain supported.'
                  : controllers.status === 'unchecked'
                    ? 'Controller detection has not run yet. Keyboard shortcuts remain available.'
                    : controllers.count > 0
                      ? `${controllers.count} controller${controllers.count === 1 ? '' : 's'} detected by this runtime.`
                      : 'Gamepad input API is available, but this runtime has not detected a controller. Remote companion pairing is separate.'}
            </span>
            <span className="faint">Fire TV / Firestick remotes may work as keyboard or gamepad input when connected to this host. Use Controls to review mappings. Setup does not install a Fire TV app or verify a physical remote.</span>
          </div>
          <Link className="btn btn-secondary btn-small" to="/settings/shortcuts" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
            Controls
          </Link>
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Casting &amp; local network receivers</strong>
            <span className="faint">
              {isNative
                ? 'Review casting in this desktop app. Receiver availability is unknown until you choose Scan Network in Casting settings.'
                : 'Requires the Kinora desktop app. Browser preview cannot scan your local network for receivers.'}
            </span>
          </div>
          <Link className="btn btn-secondary btn-small" to="/settings/casting" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
            Casting
          </Link>
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Kinora Remote companion</strong>
            <span className="faint">
              {isNative
                ? 'Off by default. Pair a phone or tablet over your LAN only when you explicitly start the remote service.'
                : 'A Kinora desktop app is required to start the companion service. Review the device hub without starting a service here.'}
            </span>
          </div>
          <Link className="btn btn-secondary btn-small" to="/settings/data?highlight=set-connected-devices-hub" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
            Remote
          </Link>
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Audio and video preferences</strong>
            <span className="faint">Review language, decoding and playback preferences. Setup does not configure physical audio devices or verify their output.</span>
          </div>
          <div className="setup-device-mode-toggle">
            <Link className="btn btn-secondary btn-small" to="/settings/audio" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>Audio &amp; Sound</Link>
            <Link className="btn btn-secondary btn-small" to="/settings/playback" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>Playback &amp; Video</Link>
          </div>
        </div>

        <div className="setup-option-card">
          <div className="set-text">
            <strong>Voice search &amp; microphone</strong>
            <span className="faint">
              {isNative
                ? 'Native microphone support is checked in Voice settings. Setup has not verified a microphone or enabled recognition. Typed search and the device keyboard remain available.'
                : hasSpeechApi
                  ? 'This browser exposes a speech recognition API, but microphone permission and recognition are not verified. Each capture requires opt-in and separate consent because your browser may use an external recognition service.'
                  : 'Speech recognition is unavailable in this browser runtime. Typed search and on-screen keyboard are always available.'}
            </span>
            <span className="faint">Amazon Alexa and other external voice assistants are not connected or configured by this setup. Voice search here does not link an assistant account.</span>
          </div>
          <Link className="btn btn-secondary btn-small" to="/settings/data?highlight=set-ai-voice-services" onClick={(event) => { if (!store.pauseSetup()) event.preventDefault() }}>
            Voice settings
          </Link>
        </div>
      </div>

      <div className="setup-actions">
        <button type="button" className="btn btn-primary" onClick={onComplete} disabled={viewingModeError}>
          I have reviewed devices &amp; controls
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onSkip}>Continue without configuring</button>
        <button type="button" className="btn btn-ghost" onClick={onBack}><Icon name="back" size={18} />Back</button>
      </div>
    </section>
  )
}
