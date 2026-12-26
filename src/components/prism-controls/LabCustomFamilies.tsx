import { useState, useRef } from 'react'
import { PrismButton, PrismButtonGroup, PrismCard, PrismCheckbox } from './PrismControls'
import { BulkActionBar, Drawer, Pagination, RadioGroup, SectionHeading } from '../design-system/Primitives'
import { EmptyState, ErrorState, RefreshStatusPill, SaveIndicator, SkeletonCard, SkeletonRail, type SaveStatusState } from '../design-system/Feedback'
import { Tooltip } from '../design-system/Tooltip'
import { TechnicalBadge, TechnicalBadgeGroup } from '../TechnicalBadges'
import { AgeRatingBadge, ratingSystemFromSource } from '../AgeRatingBadge'
import { RemoteHintBar } from '../RemoteHintBar'
import type { ResolvedInputProfile } from '../../lib/inputManager'
import './labCustomFamilies.css'

/** Actual shipped primitive owners in an isolated Lab. Metadata swatches use
 * explicitly authored values to demonstrate appearance, not source validation. */
export function LabCustomFamilies(){
  const [radio,setRadio]=useState('automatic')
  const [drawer,setDrawer]=useState<'right'|'bottom'|null>(null)
  const [selected,setSelected]=useState(true)
  const [page,setPage]=useState(1)
  const [save,setSave]=useState<SaveStatusState>('idle')
  const [refresh,setRefresh]=useState(false)
  const [skeleton,setSkeleton]=useState(false)
  const [hasError,setHasError]=useState(true)
  const [profile,setProfile]=useState<ResolvedInputProfile>('firestick')
  const [swapped,setSwapped]=useState(false)
  const selection=useRef<HTMLButtonElement>(null)
  const clear=()=>{setSelected(false);requestAnimationFrame(()=>selection.current?.focus({preventScroll:true}))}
  return <section aria-label="Kinora-only component families" className="kp-lab-custom">
    <PrismCard data-sample="radio-group"><SectionHeading title="Radio group and section heading" subtitle="Exclusive audio mode"/>
      <RadioGroup ariaLabel="Audio mode" value={radio} onChange={setRadio} options={[
        {value:'automatic',label:'Automatic',description:'Use source information'},
        {value:'original',label:'Original'},
        {value:'unsupported',label:'Unavailable',disabled:true},
      ]}/><output>{radio}</output>
    </PrismCard>
    <PrismCard data-sample="drawer"><h2>Drawer and bottom sheet</h2><PrismButtonGroup aria-label="Open drawer">
      <PrismButton onClick={()=>setDrawer('right')}>Open side drawer</PrismButton><PrismButton onClick={()=>setDrawer('bottom')}>Open bottom sheet</PrismButton>
    </PrismButtonGroup><Drawer open={drawer!==null} onClose={()=>setDrawer(null)} side={drawer??'right'} title="Playback preferences" subtitle="Lab-only owner" className="kp-lab-custom-drawer" footer={<PrismButton onClick={()=>setDrawer(null)}>Done</PrismButton>}>
      <RadioGroup ariaLabel="Drawer audio mode" value={radio} onChange={setRadio} options={[{value:'automatic',label:'Automatic'},{value:'original',label:'Original'}]}/>
    </Drawer></PrismCard>
    <PrismCard data-sample="tooltip"><h2>Tooltip</h2>
      <Tooltip title="Playback information" shortcut="I" content="Shows current stream quality and source details."><PrismButton icon="info">Inspect playback</PrismButton></Tooltip>
    </PrismCard>
    <PrismCard data-sample="bulk-action"><h2>Bulk actions</h2>
      <PrismButton ref={selection} onClick={()=>setSelected(true)}>Select sample items</PrismButton>
      <BulkActionBar selectedCount={selected?3:0} onClear={clear} actions={<PrismButton variant="primary" onClick={clear}>Archive selected</PrismButton>}/>
    </PrismCard>
    <PrismCard data-sample="pagination"><h2>Pagination</h2><Pagination page={page} totalPages={3} onChange={setPage}/></PrismCard>
    <PrismCard data-sample="save-status"><h2>Save feedback</h2>
      <label>Save state <select value={save} onChange={e=>setSave(e.currentTarget.value as SaveStatusState)}>
        <option value="idle">Idle</option><option value="saving">Saving</option><option value="saved">Saved</option><option value="error">Failed</option>
      </select></label><SaveIndicator status={save} onRetry={()=>setSave('saving')}/>
    </PrismCard>
    <PrismCard data-sample="refresh-status"><h2>Refresh feedback</h2>
      <PrismCheckbox label="Simulate refreshing" checked={refresh} onChange={e=>setRefresh(e.currentTarget.checked)}/>
      {refresh&&<RefreshStatusPill label="Refreshing source" detail="Sample local state"/>}
    </PrismCard>
    <PrismCard data-sample="skeleton"><h2>Loading placeholders</h2>
      <PrismCheckbox label="Show sample loading state" checked={skeleton} onChange={e=>setSkeleton(e.currentTarget.checked)}/>
      {skeleton&&<><span role="status">Loading sample cards</span><SkeletonCard layout="wide"/><SkeletonRail layout="poster" count={3}/></>}
    </PrismCard>
    <PrismCard data-sample="empty-error"><h2>Empty and error feedback</h2>
      <EmptyState title="No sample titles" description="No provider library is loaded in the Lab." icon="library" action={<PrismButton onClick={()=>setHasError(true)}>Show demo error</PrismButton>}/>
      {hasError&&<ErrorState title="Sample source unavailable" description="Authored demonstration, not a network request." onRetry={()=>setHasError(false)}/>}
    </PrismCard>
    <PrismCard data-sample="technical-badges"><h2>Technical badges</h2><p>Authored source and current-stream labels, not decoded measurement.</p>
      <TechnicalBadgeGroup><TechnicalBadge format="4K" context="source"/><TechnicalBadge format="HDR10" context="source"/><TechnicalBadge format="5.1" context="stream"/><TechnicalBadge format="HEVC" context="stream"/><TechnicalBadge format="AD"/><TechnicalBadge format="Live"/><TechnicalBadge format="Rec"/><TechnicalBadge format="Catch-up"/></TechnicalBadgeGroup>
    </PrismCard>
    <PrismCard data-sample="age-rating"><h2>Age rating labels</h2><p>Authored demonstration inputs, not provider data or official certification. Neutral text reports the explicitly supplied authority only.</p>
      <TechnicalBadgeGroup>
        <AgeRatingBadge rating="PG-13" system={ratingSystemFromSource('MPAA')} showSourceLabel/>
        <AgeRatingBadge rating="TV-MA" system={ratingSystemFromSource('US TV Parental Guidelines')} showSourceLabel/>
        <AgeRatingBadge rating="15" system={ratingSystemFromSource(null)} showSourceLabel/>
      </TechnicalBadgeGroup>
      <p>Restricted or unrecognized explicit source authorities are withheld. Matching code spelling does not establish a territory.</p>
      <TechnicalBadgeGroup>
        <AgeRatingBadge rating="15" system={ratingSystemFromSource('BBFC')} showSourceLabel/>
        <AgeRatingBadge rating="15" system={ratingSystemFromSource('unknown')} showSourceLabel/>
        <AgeRatingBadge rating="12A" system={ratingSystemFromSource(null)} showSourceLabel/>
      </TechnicalBadgeGroup>
      <p>BBFC licensing is not established. No authority marks or unsupported neutral substitutes appear.</p>
    </PrismCard>
    <PrismCard data-sample="remote-hints"><h2>Remote and gamepad hints</h2>
      <label>Controller profile <select value={profile} onChange={e=>setProfile(e.currentTarget.value as ResolvedInputProfile)}>
        <option value="firestick">Firestick</option><option value="xbox">Xbox</option><option value="playstation">PlayStation</option><option value="nintendo">Nintendo</option>
      </select></label><PrismCheckbox label="Swap confirm and back" checked={swapped} onChange={e=>setSwapped(e.currentTarget.checked)}/>
      <RemoteHintBar profile={profile} swapConfirmBack={swapped} red="Record" green="Guide" yellow="Search" blue="Options" info="Programme details" playPause="Play or pause"/>
    </PrismCard>
  </section>
}
