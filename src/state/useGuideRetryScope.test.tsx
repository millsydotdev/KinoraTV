// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {runGuideBatches} from './guideReadQueue'
import {guideRetryScopeKey,useGuideRetryScope} from './useGuideRetryScope'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
function hold(){
  let resolve!:()=>void
  const promise=new Promise<void>(done=>{resolve=done})
  return {promise,resolve}
}
describe('semantic Guide retry lifetime',()=>{
  let root:Root,host:HTMLDivElement
  let retry:ReturnType<typeof useGuideRetryScope>
  const render=async(actor:string,day:number,rows:readonly {memberIds:string[]}[])=>{
    // Keep the mounted producer component identity stable across receipt-driven
    // row object replacement; props only are replaced below.
    await act(async()=>root.render(<Stable actor={actor} day={day} rows={rows}/>))
  }
  function Stable({actor,day,rows}:{actor:string;day:number;rows:readonly {memberIds:string[]}[]}){
    retry=useGuideRetryScope(guideRetryScopeKey(actor,[day],rows.flatMap(row=>row.memberIds)))
    return <output>{retry.pending?'retrying':'idle'}</output>
  }
  beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host)})
  afterEach(async()=>{await act(async()=>root.unmount());host.remove()})
  it('continues the second exact batch when first native receipt replaces row objects with identical ordered members',async()=>{
    await render('owner-a',1,[{memberIds:['a']},{memberIds:['b']}])
    const first=hold(),read=vi.fn((_:number,ids:string[])=>ids[0]==='a'?first.promise:Promise.resolve())
    let running!:Promise<void>
    await act(async()=>{
      const ticket=retry.start()!
      const owner=retry
      running=runGuideBatches([['a'],['b']],[1],read,()=>owner.current(ticket)).finally(()=>owner.finish(ticket))
    })
    expect(read.mock.calls).toEqual([[1,['a']]])
    await render('owner-a',1,[{memberIds:['a']},{memberIds:['b']}])
    expect(host.textContent).toBe('retrying')
    await act(async()=>{first.resolve();await running})
    expect(read.mock.calls).toEqual([[1,['a']],[1,['b']]])
    expect(host.textContent).toBe('idle')
  })
  it.each([
    ['owner-b',1,['a','b']],
    ['owner-a',2,['a','b']],
    ['owner-a',1,['b','a']],
    ['owner-a',1,['a','c']],
  ] as const)('retires held old producer when semantic scope changes (%s,%s,%j)',async(actor,day,ids)=>{
    await render('owner-a',1,[{memberIds:['a','b']}])
    const first=hold(),read=vi.fn(()=>first.promise)
    let running!:Promise<void>,replacement!:symbol
    await act(async()=>{
      const owner=retry,ticket=owner.start()!
      running=runGuideBatches([['a'],['b']],[1],read,()=>owner.current(ticket)).finally(()=>owner.finish(ticket))
    })
    await render(actor,day,[{memberIds:[...ids]}])
    expect(host.textContent).toBe('idle')
    await act(async()=>{replacement=retry.start()!})
    await act(async()=>{first.resolve();await running})
    expect(read).toHaveBeenCalledTimes(1)
    expect(retry.current(replacement)).toBe(true)
    expect(host.textContent).toBe('retrying')
    await act(async()=>retry.finish(replacement))
  })
})
