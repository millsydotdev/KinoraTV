// @vitest-environment happy-dom
import {act,createElement,useLayoutEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it} from 'vitest'
import {neutralStockTokens,readNeutralOpticalProfile,useNeutralOpticalProfile} from './PrismNeutralOpticalProfile'
import {defaultAppearance,resolveAppearance,THEME_PRESETS} from '../../lib/theme'
import {opticalRasterSize,opticalSamplePlan,renderOpticalPixels,resolveOpticalSettings,type OpticalProfile,type OpticalWorkspace} from './prismOpticalSurfaceMath'

const gridScene = {left:0,top:0,width:1440,height:340}
const swatches=[[50,145,255,255],[251,191,36,255],[204,52,131,255],[33,189,155,255]]
function raster(family:'card'|'button',profile:OpticalProfile|undefined,pattern:'grid'|'stripes',workspace:OpticalWorkspace={},changed=false){
  const surface=family==='button'?{left:676,top:146,width:88,height:48}:{left:560,top:90,width:320,height:160}
  const size=opticalRasterSize(surface.width,surface.height,1)!
  const settings=resolveOpticalSettings({material:family==='button'?'hybrid':'frosted',edgeFamily:family,frost:8,tintAmount:.1128,light:'dark',profile})
  const plan=opticalSamplePlan(gridScene,surface,size,settings)!
  const data=new Uint8ClampedArray(plan.rasterWidth*plan.rasterHeight*4)
  for(let y=0;y<plan.rasterHeight;y++)for(let x=0;x<plan.rasterWidth;x++){
    const gx=Math.floor(plan.left+(x+.5)/plan.xScale),gy=Math.floor(plan.top+(y+.5)/plan.yScale)
    const color=pattern==='stripes'&&gx%36<18?swatches[Math.floor(gx/36)%4]!:pattern==='grid'&&(gx%36===0||gy%36===0)?[52,57,65,255]:[37,40,46,255]
    data.set([color[0]!+(changed&&gx>700?45:0),color[1]!,color[2]!,255],(y*plan.rasterWidth+x)*4)
  }
  const output=renderOpticalPixels({data,width:plan.rasterWidth,height:plan.rasterHeight},plan,surface,size,family==='button'?24:28,settings,workspace)!
  const pixel=(x:number,y:number)=>Array.from(output.slice(((y-surface.top)*size.width+x-surface.left)*4,((y-surface.top)*size.width+x-surface.left)*4+4))
  return {pixel,plan,settings}
}
it('neutral stock button transmits the measured dark grid without leaking a sharp one-pixel line',()=>{
  const original=raster('button',undefined,'grid'),candidate=raster('button','neutral-button-dark','grid')
  // Independently authored source coordinates match the actual prior browser
  // neutral grid sample. Tolerances are calibration targets, not browser evidence.
  expect(original.pixel(710,156)).toEqual([57,60,66,255]);expect(original.pixel(720,156)).toEqual([67,71,79,255])
  for(const x of [710,720,721]){
    const p=candidate.pixel(x,156);[43,47,55,255].forEach((target,c)=>expect(Math.abs(p[c]!-target)).toBeLessThanOrEqual(2))
  }
  expect(Math.abs(candidate.pixel(720,156)[0]!-candidate.pixel(721,156)[0]!)).toBeLessThanOrEqual(1)
  expect(candidate.plan.margin).toBeGreaterThan(original.plan.margin)
  expect(raster('button','neutral-button-dark','grid',{},true).pixel(710,156)[0]!).toBeGreaterThan(candidate.pixel(710,156)[0]!+20)
})
it('neutral stock card keeps the matching crest, lifts the recessed inner shoulder, and uses real directional chroma only at the edge',()=>{
  const original=raster('card',undefined,'grid'),candidate=raster('card','neutral-card-dark','grid')
  expect(Math.abs(candidate.pixel(710,90)[0]!-original.pixel(710,90)[0]!)).toBeLessThanOrEqual(1)
  expect(candidate.pixel(710,93)[0]!-original.pixel(710,93)[0]!).toBeGreaterThanOrEqual(3)
  expect(candidate.pixel(710,170)).toEqual(original.pixel(710,170))
  const a=raster('card',undefined,'stripes'),b=raster('card','neutral-card-dark','stripes')
  expect(a.pixel(720,90)).toEqual(a.pixel(720,249))
  expect(b.pixel(720,249)[2]!-b.pixel(720,90)[2]!).toBeGreaterThan(8)
  expect(b.pixel(756,249)[0]!-b.pixel(756,90)[0]!).toBeGreaterThan(5)
  expect(b.pixel(720,170)).toEqual(a.pixel(720,170))
  const workspace:OpticalWorkspace={};const first=raster('card','neutral-card-dark','stripes',workspace).pixel(720,249),geometry=workspace.geometry
  const next=raster('card','neutral-card-dark','stripes',workspace,true).pixel(720,249)
  expect(workspace.geometry).toBe(geometry);expect(next).not.toEqual(first)
})
// Exact measured Dim Graphite comparison palette from the actual resolver.
const dim=THEME_PRESETS.find(p=>p.id==='dim-charcoal')!
const palette=resolveAppearance({theme:dim.theme,themeMode:dim.theme,accent:'custom',customAccent:'#3291ff',appearance:{...defaultAppearance,
  accentDistribution:'balanced',accentIntensity:dim.glowIntensity,secondaryAccentMode:'inherited',secondaryAccent:null,environmentTint:null,
  roleOverrides:{primaryActions:1,focus:1}}}).tokens
const policy=(root:HTMLElement,owner:HTMLElement)=>{
  Object.assign(root.dataset,{mode:'desktop',theme:'dim',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',materialTier:'full',prismContentTier:'full',motion:'refined',prismAppearanceChoice:'dim-charcoal'})
  for(const [name,value] of Object.entries({...neutralStockTokens,...palette}))owner.style.setProperty(name,value)
}
it('calibrated neutral profile requires true secondary/default host and exact stock palette; custom variants, colours and material remain ordinary',()=>{
  const root=document.createElement('div'),button=document.createElement('button'),layout=document.createElement('span'),owner=document.createElement('span'),card=document.createElement('div'),cardFace=document.createElement('span')
  button.className='ds-btn ds-btn-secondary kp-scene-host kp-scene-button';layout.className='kp-scene-button-face-layout';owner.className='kp-scene-face'
  card.className='ds-card ds-card-default kp-scene-host kp-scene-card';card.dataset.materialSurface='content';cardFace.className='kp-scene-face'
  layout.append(owner);button.append(layout);card.append(cardFace);root.append(button,card);document.body.append(root)
  try{policy(root,owner);policy(root,cardFace)
    expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBe('neutral-button-dark')
    expect(readNeutralOpticalProfile(root,cardFace,'card','frosted',{})).toBe('neutral-card-dark')
    button.classList.add('ds-btn-accent');expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBeNull();button.classList.remove('ds-btn-accent')
    card.classList.add('ds-card-surface');expect(readNeutralOpticalProfile(root,cardFace,'card','frosted',{})).toBeNull();card.classList.remove('ds-card-surface')
    for(const option of [{tint:[50,145,255] as const},{tintAmount:.5},{frost:2},{strength:.5},{light:'light' as const},{role:'playbackControls'}])expect(readNeutralOpticalProfile(root,owner,'button','hybrid',option)).toBeNull()
    for(const [name,value] of Object.entries(neutralStockTokens)){owner.style.setProperty(name,'unqualified');expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBeNull();owner.style.setProperty(name,value)}
    for(const key of ['--material-tint','--material-tint-color','--shadow-tint','--surface-2','--role-primary-action']){
      const before=cardFace.style.getPropertyValue(key);cardFace.style.setProperty(key,'#ff0033');expect(readNeutralOpticalProfile(root,cardFace,'card','frosted',{})).toBeNull();cardFace.style.setProperty(key,before)
    }
    root.dataset.prismAppearanceChoice='custom-roles';expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBeNull()
    root.dataset.prismAppearanceChoice='dim-charcoal';expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBe('neutral-button-dark')
    delete root.dataset.mode;expect(readNeutralOpticalProfile(root,owner,'button','hybrid',{})).toBeNull()
  }finally{root.remove()}
})
it('actual mounted local neutral profile synchronously retires material, semantic class and Appearance choice A-B-A',async()=>{
  const html=document.documentElement,attrs=Array.from(html.attributes,a=>[a.name,a.value] as const),host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const oldAct=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  let lease:ReturnType<typeof useNeutralOpticalProfile>=null
  function Probe(){const [owner,setOwner]=useState<HTMLSpanElement|null>(null);const value=useNeutralOpticalProfile(owner,'button','hybrid',{},true);useLayoutEffect(()=>{lease=value},[value]);return createElement('button',{className:'ds-btn ds-btn-secondary kp-scene-host kp-scene-button'},createElement('span',{className:'kp-scene-button-face-layout'},createElement('span',{ref:setOwner,className:'kp-scene-face',style:{...neutralStockTokens,...palette}})))}
  try{policy(html,html);await act(async()=>root.render(createElement(Probe)))
    const current=lease as ReturnType<typeof useNeutralOpticalProfile>;expect(current?.isCurrent()).toBe(true)
    const owner=host.querySelector('.kp-scene-face') as HTMLElement,name='--material-content-highlight-effective',old=owner.style.getPropertyValue(name)
    await act(async()=>{owner.style.setProperty(name,'0.1');owner.style.setProperty(name,old);expect(current?.isCurrent()).toBe(false);expect(current?.signal.aborted).toBe(true)})
    const afterMaterial=lease as ReturnType<typeof useNeutralOpticalProfile>;expect(afterMaterial?.isCurrent()).toBe(true)
    const button=host.querySelector('button')!;await act(async()=>{button.classList.replace('ds-btn-secondary','ds-btn-accent');button.classList.replace('ds-btn-accent','ds-btn-secondary');expect(afterMaterial?.isCurrent()).toBe(false);expect(afterMaterial?.signal.aborted).toBe(true)})
    const afterClass=lease as ReturnType<typeof useNeutralOpticalProfile>;expect(afterClass?.isCurrent()).toBe(true)
    await act(async()=>{html.dataset.prismAppearanceChoice='custom-roles';html.dataset.prismAppearanceChoice='dim-charcoal';expect(afterClass?.isCurrent()).toBe(false);expect(afterClass?.signal.aborted).toBe(true)})
    expect((lease as ReturnType<typeof useNeutralOpticalProfile>)?.isCurrent()).toBe(true)
  }finally{await act(async()=>root.unmount());host.remove();for(const a of Array.from(html.attributes))html.removeAttribute(a.name);for(const [name,value] of attrs)html.setAttribute(name,value);(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=oldAct}
})
