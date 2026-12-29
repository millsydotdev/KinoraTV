// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it,vi} from 'vitest'
import {PrismMaterialFace} from './PrismMaterialFace'
import {PrismLayeredSearch} from './PrismLayeredSearch'
import {PrismGroupedActions} from './PrismGroupedActions'
import {readPrismSceneRole} from './PrismSceneDecoration'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

it('binds each material to its own effective role, including custom tier and TV withdrawal',()=>{
  const root=document.createElement('div')
  Object.assign(root.dataset,{materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',motion:'full',mode:'desktop'})
  for(const role of ['notification','playbackControls','search','homeControls'] as const){
    const set=(key:string,value:string)=>root.style.setProperty('--material-'+role+'-'+key+'-effective',value)
    expect(readPrismSceneRole(root,role)).toBeNull()
    set('opacity','53');set('tier','full');set('filter','blur(8px)');set('blur','8')
    expect(readPrismSceneRole(root,role)).toEqual({opacity:53,blur:8})
    root.dataset.mode='tv';expect(readPrismSceneRole(root,role)).toBeNull()
    root.dataset.mode='desktop';set('filter','none');expect(readPrismSceneRole(root,role)).toBeNull()
  }
})

it('keeps native owners when an explicit scene is absent or withdrawn',()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host), run=vi.fn()
  const controller=new AbortController()
  const scene={source:document.createElement('canvas'),signal:controller.signal,revision:1,isCurrent:()=>!controller.signal.aborted,bounds:{left:0,top:0,width:500,height:500}}
  const render=(active:boolean)=>act(()=>{
    const optical={scene:active?scene:null}
    root.render(<>
      <PrismGroupedActions optical={optical} label="Actions" groups={[{id:'mail',label:'Mail',actions:[{id:'save',icon:'bookmark',label:'Save',run}]}]}/>
      <PrismLayeredSearch optical={optical} label="Library" layers={[]} onAction={run}/>
      <div><PrismMaterialFace surface="notification" optical={optical}/><button>Dismiss</button></div>
    </>)
  })
  try{
    render(true)
    const field=host.querySelector('input')!,target=host.querySelector('button')!
    expect(Array.from(host.querySelectorAll('.kp-material-face')).map(x=>x.getAttribute('data-prism-surface'))).toEqual(['playbackControls','search','notification'])
    expect(host.querySelector('[data-optical-ready]')).toBeNull()
    act(()=>{field.focus();controller.abort()})
    render(false)
    expect(document.activeElement).toBe(field)
    expect(host.querySelector('.kp-material-face')).toBeNull()
    expect(host.querySelector('button')).toBe(target)
    act(()=>target.click())
    expect(run).toHaveBeenCalledTimes(1)
  }finally{act(()=>root.unmount());host.remove()}
})
