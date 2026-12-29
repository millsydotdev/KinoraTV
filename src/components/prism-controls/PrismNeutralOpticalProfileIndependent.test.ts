// @vitest-environment happy-dom
import {expect,it} from 'vitest'
import {neutralStockTokens,readNeutralOpticalProfile} from './PrismNeutralOpticalProfile'
const stock=(root:HTMLElement,face:HTMLElement)=>{
 Object.assign(root.dataset,{mode:'desktop',theme:'dim',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',materialTier:'full',prismContentTier:'full',motion:'refined',prismAppearanceChoice:'dim-charcoal'})
 for(const [key,value] of Object.entries(neutralStockTokens))face.style.setProperty(key,value)
}
it('a real accent button face cannot acquire the reference neutral secondary calibration',()=>{
 const root=document.createElement('div'),button=document.createElement('button'),layout=document.createElement('span'),face=document.createElement('span')
 button.className='ds-btn ds-btn-accent kp-scene-host kp-scene-button';layout.className='kp-scene-button-face-layout';face.className='kp-scene-face'
 layout.append(face);button.append(layout);root.append(button);document.body.append(root)
 try{
  stock(root,face)
  // Accent owns a different material pigment, even when the exact caller
  // content role has the same stock optical settings.
  face.style.setProperty('--role-primary-action','#e50914')
  expect(readNeutralOpticalProfile(root,face,'button','hybrid',{})).toBeNull()
 }finally{root.remove()}
})
it('same Full content material with a local custom palette or alternate choice cannot qualify as the measured stock neutral profile',()=>{
 const root=document.createElement('div'),card=document.createElement('div'),face=document.createElement('span')
 card.className='ds-card ds-card-default kp-scene-host kp-scene-card';face.className='kp-scene-face';card.append(face);root.append(card);document.body.append(root)
 try{
  stock(root,face)
  root.dataset.prismAppearanceChoice='custom-roles'
  face.style.setProperty('--material-tint','#ff0033')
  face.style.setProperty('--material-tint-color','#ff0033')
  face.style.setProperty('--shadow-tint','rgba(255,0,0,.65)')
  expect(readNeutralOpticalProfile(root,face,'card','frosted',{})).toBeNull()
 }finally{root.remove()}
})
