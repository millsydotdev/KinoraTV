import { useState, useMemo } from 'react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { StoreProvider } from '../../state/store'
import { NotificationProvider, useNotifications } from '../Notifications'
import { DropdownSelect } from '../design-system/DropdownSelect'
import { PrismDropdownActions } from './PrismDropdownActions'
import { PrismLayeredSearch, type PrismSearchLayer } from './PrismLayeredSearch'
import { PrismAnchoredMenu } from './PrismAnchoredMenu'
import { Modal } from '../design-system/Modal'
import { CommandPalette } from '../design-system/CommandPalette'
import { PrismButton, PrismButtonGroup, PrismCard, PrismInput } from './PrismControls'
import { PrismMaterialFace } from './PrismMaterialFace'
import type { PrismSceneOptions } from './PrismSceneDecoration'
import './labOverlayFamilies.css'

function DropdownStudy(){
  const [value,setValue]=useState('original')
  return <PrismCard data-sample="select-custom"><h2>Glass select</h2>
    <DropdownSelect ariaLabel="Audio format choice" value={value} onChange={setValue}
      options={[{value:'original',label:'Original audio'},{value:'stereo',label:'Stereo'},{value:'surround',label:'Surround 5.1'},{value:'unavailable',label:'Unavailable',disabled:true}]}/>
    <output>Selected audio: {value}</output>
  </PrismCard>
}

function DropdownActionsStudy(){
  const [picked,setPicked]=useState('No action')
  const [over,setOver]=useState<'center'|'edge'>('center')
  return <PrismCard data-sample="dropdown-menu"><h2>Dropdown actions</h2>
    <label>Dropdown placement <select value={over} onChange={event=>setOver(event.currentTarget.value==='edge'?'edge':'center')}><option value="center">Centered</option><option value="edge">Adjacent</option></select></label>
    <PrismDropdownActions label="Sample title options" over={over} actions={[
      {id:'rename',label:'Rename',icon:'edit',run:()=>setPicked('Rename selected')},
      {id:'share',label:'Share',icon:'share',run:()=>setPicked('Share selected')},
      {id:'unavailable',label:'Unavailable',disabled:true},
      'separator',{id:'remove',label:'Remove from sample list',icon:'trash',destructive:true,run:()=>setPicked('Remove selected')},
    ]}/>
    <output role="status">{picked}</output>
  </PrismCard>
}

export function MenuStudy(){
  const [result,setResult]=useState('No action')
  const select=(label:string)=>()=>setResult(`${label} selected`)
  return <PrismCard data-sample="menu" className="kp-lab-menu-study"><h2>Menu</h2>
    {/* Direct first-party counterpart to the pinned Menu lab specimen. */}
    <div className="kp-lab-menu-backdrop" data-kp-menu-backdrop="">
      <PrismAnchoredMenu label="More" icon="more" iconOnly optical align="center" items={[
        {id:'save',label:'Save to library',icon:'heart',run:select('Save to library')},
        {id:'share',label:'Share',icon:'share',run:select('Share')},
        {id:'download',label:'Download',icon:'download',run:select('Download')},
        {id:'move',label:'Move to',icon:'folderMove',children:[
          {id:'favourites',label:'Favourites',run:select('Favourites')},
          {id:'archive',label:'Archive',run:select('Archive')},
          {id:'new-folder',label:'New folder…',run:select('New folder')},
        ]},
        'separator',
        {id:'delete',label:'Delete',icon:'trash',destructive:true,run:select('Delete')},
      ]}/>
    </div>
    <output role="status">{result}</output>
  </PrismCard>
}

function DialogStudy(){
  const [open,setOpen]=useState(false),[value,setValue]=useState(''),[committed,setCommitted]=useState(''),[result,setResult]=useState('Not applied')
  const closeDialog=()=>{setValue(committed);setOpen(false)}
  return <PrismCard data-sample="dialog"><h2>Dialog</h2>
    <PrismButton onClick={()=>{setValue(committed);setOpen(true)}}>Review playback options</PrismButton>
    <Modal isOpen={open} onClose={closeDialog} title="Playback preferences" description="Preview only" className="study-dialog"
      footer={<PrismButtonGroup aria-label="Dialog actions"><PrismButton onClick={closeDialog}>Cancel</PrismButton>
        <PrismButton variant="primary" onClick={()=>{setCommitted(value);setResult(value||'Applied');setOpen(false)}}>Apply</PrismButton></PrismButtonGroup>}>
      <PrismInput aria-label="Playback preference name" value={value} onChange={e=>setValue(e.currentTarget.value)} />
    </Modal><output>{result}</output>
  </PrismCard>
}

function SearchOwner(){
  const [open,setOpen]=useState(false)
  const location=useLocation()
  return <><PrismButton onClick={()=>setOpen(true)}>Search commands</PrismButton>
    <CommandPalette open={open} onClose={()=>setOpen(false)}/>
    <output aria-label="Selected command destination">{location.pathname}{location.search}</output></>
}
function SearchStudy(){
  // Real production CommandPalette with its actual store/navigation owners in
  // a disposable Lab browser profile. No remote provider content or routes
  // are loaded; MemoryRouter records genuine command navigation only.
  const router=useMemo(()=>createMemoryRouter([{path:'*',element:<StoreProvider initialPlaylists={[]}><SearchOwner/></StoreProvider>}]),[])
  return <PrismCard data-sample="command-palette"><h2>Full command palette</h2><RouterProvider router={router}/></PrismCard>
}

const authoredSearchLayers:PrismSearchLayer[]=[
  {id:'movies',label:'Films',icon:'film',items:[{id:'low-orbit',label:'Low Orbit',description:'Authored sample film'},{id:'ninth-ward',label:'Ninth Ward',description:'Authored sample film'}]},
  {id:'series',label:'Series',icon:'series',items:[{id:'night-lines',label:'Night Lines',description:'Authored sample series'},{id:'ocean-scenes',label:'Ocean Scenes',description:'Authored sample series'}]},
  {id:'library',label:'Library',icon:'library',search:(query,signal)=>new Promise(resolve=>{
    // Deliberately authored local asynchronous catalogue, no network/credentials.
    const timer=window.setTimeout(()=>{if(!signal.aborted)resolve([{id:'night-list',label:'Night listening list'},{id:'ocean-list',label:'Ocean collection'}].filter(item=>item.label.toLowerCase().includes(query.toLowerCase())))},250)
    signal.addEventListener('abort',()=>{window.clearTimeout(timer);resolve([])},{once:true})
  })},
  {id:'actions',label:'Actions',icon:'settings',items:[{id:'sources',label:'Manage sources',keywords:['library']},{id:'preferences',label:'Playback preferences'}]},
]
function LayeredSearchStudy({optical}:{optical?:PrismSceneOptions}){
  const [picked,setPicked]=useState('No result selected')
  return <PrismCard data-sample="search"><h2>Layered media search</h2><p>Authored local catalogue demonstration, including an independently resolving layer.</p>
    <PrismLayeredSearch optical={optical} label="Layered media search" placeholder="Find a film, series or action" layers={authoredSearchLayers} onAction={(item,layer)=>setPicked(layer.label+': '+item.label)}/>
    <output aria-label="Selected layered search result">{picked}</output>
  </PrismCard>
}

function ToastStudy(){
  const {push}=useNotifications()
  const [saved,setSaved]=useState(false)
  return <PrismCard data-sample="toast"><h2>Toast notifications</h2>
    <PrismButtonGroup aria-label="Toast actions">
      <PrismButton onClick={()=>{setSaved(true);push('Event created','Friday, June 12 at 10:00',{level:'info',inAppOnly:true,duration:5000,action:{label:'Undo',run:()=>setSaved(false)}})}}>Notify event</PrismButton>
      <PrismButton onClick={()=>push('Connection lost','Local sample source is unavailable',{level:'error',inAppOnly:true})}>Notify critical</PrismButton>
    </PrismButtonGroup><output aria-label="Sample event state">{saved?'Event created':'Event not saved'}</output>
  </PrismCard>
}

export function LabOverlayFamilies({optical}:{optical?:PrismSceneOptions}={}){
  return <section aria-label="Overlay component families">
    <DropdownStudy/><DropdownActionsStudy/><MenuStudy/><DialogStudy/><LayeredSearchStudy optical={optical}/><SearchStudy/>
    <NotificationProvider toastPlacement="top-end" toastDecoration={<PrismMaterialFace optical={optical} surface="notification"/>}><ToastStudy/></NotificationProvider>
  </section>
}
