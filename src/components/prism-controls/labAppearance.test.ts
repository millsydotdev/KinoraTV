// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { LAB_DEFAULT_APPEARANCE,labAppearanceChoices, labCustomDefaults, labMaterialForChoice, type LabCustomAppearance } from './labAppearance'
import { defaultMaterialEnvironment, resolveMaterial } from '../../lib/material'

it('defaults to Spatial Glass rather than the optional amber Dim Graphite role',()=>{
  const chosen=labAppearanceChoices.find(choice=>choice.id===LAB_DEFAULT_APPEARANCE)
  const warm=labAppearanceChoices.find(choice=>choice.id==='dim-charcoal')
  expect(chosen?.settings.accent).toBe('teal')
  expect(warm?.settings.accent).toBe('amber')
})

it('explicit Lab content blur affects only the real requested surface; inherited Dense content does not sample',()=>{
  const chosen=labAppearanceChoices.find(choice=>choice.id==='custom-roles')?.settings
  if(!chosen)throw Error('Missing actual custom Lab choice')
  const inherited={...labCustomDefaults,contentTier:'full' as const,contentBlur:null}
  // Same construction and resolver used by the live Lab; avoid repeating
  // hundreds of DOM CSS property writes in a pure resolver unit test.
  const resolve=(custom:LabCustomAppearance,reducedTransparency=false)=>
    resolveMaterial(labMaterialForChoice(chosen,'custom-roles','full',custom),{...defaultMaterialEnvironment,backdropFilterSupported:true,reducedTransparency})
  const original=resolve(inherited)
  expect(original.tokens['--material-content-filter-effective']).toBe('none')
  const menu=original.tokens['--material-menu-filter-effective']
  expect(menu).not.toBe('none')
  const explicit=resolve({...inherited,contentBlur:8})
  expect(explicit.tokens['--material-content-tier-effective']).toBe('full')
  expect(explicit.tokens['--material-content-filter-effective']).toContain('blur(8px)')
  expect(explicit.tokens['--material-menu-filter-effective']).toBe(menu)
  expect(resolve({...inherited,contentBlur:8},true).tokens['--material-content-filter-effective']).toBe('none')
  expect(resolve(inherited).tokens['--material-content-filter-effective']).toBe('none')
})


it('Lab-only content optical study respects actual Light and Spatial choices, Classic and accessibility',()=>{
  for(const id of ['light','spatial-glass','kinora-classic']){
    const option=labAppearanceChoices.find(choice=>choice.id===id)
    if(!option)throw Error('Missing actual Lab choice '+id)
    const material=(optical:boolean,tier:'full'|'solid'='full',reducedTransparency=false)=>
      resolveMaterial(labMaterialForChoice(option.settings,id,tier,labCustomDefaults,optical),{...defaultMaterialEnvironment,reducedTransparency})
    const normal=material(false)
    expect(normal.tokens['--material-content-filter-effective']).toBe('none')
    const study=material(true)
    expect(study.tokens['--material-menu-filter-effective']).toBe(normal.tokens['--material-menu-filter-effective'])
    if(id==='kinora-classic'){
      expect(study.tokens['--material-content-filter-effective']).toBe('none')
    }else{
      expect(study.tokens['--material-content-tier-effective']).toBe('full')
      expect(study.tokens['--material-content-filter-effective']).toContain('blur(8px)')
    }
    expect(material(true,'solid').tokens['--material-content-filter-effective']).toBe('none')
    expect(material(true,'full',true).tokens['--material-content-filter-effective']).toBe('none')
  }
})
