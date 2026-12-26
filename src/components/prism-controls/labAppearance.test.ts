// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { labAppearanceChoices, labCustomDefaults, labMaterialForChoice, type LabCustomAppearance } from './labAppearance'
import { defaultMaterialEnvironment, resolveMaterial } from '../../lib/material'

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
