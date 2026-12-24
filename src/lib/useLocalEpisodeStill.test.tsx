// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as native from './native'
import { useLocalEpisodeStill } from './useLocalEpisodeStill'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('requests only fresh exact still role, retires pending owners and never renders raw filesystem path', async () => {
  vi.spyOn(native,'inNativeShell').mockReturnValue(true)
  let old!: (value:string|null)=>void
  let current!: (value:string|null)=>void
  const read=vi.spyOn(native,'loadLocalMediaArtwork')
    .mockImplementationOnce(()=>new Promise(resolve=>{old=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{current=resolve}))
    .mockResolvedValueOnce(null)
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  function Probe({ id, path }: {id:string;path:string|null}) {
    const result=useLocalEpisodeStill(id,path)
    return <output>{JSON.stringify(result)}</output>
  }
  try {
    await act(async()=>root.render(<Probe id="a" path="/fixture/private/a.png"/>))
    expect(host.textContent).toBe('{"src":null,"checking":true}')
    await act(async()=>root.render(<Probe id="b" path="/fixture/private/b.png"/>))
    expect(read.mock.calls).toEqual([['a','still',true],['b','still',true]])
    await act(async()=>old('data:image/png;base64,OLD'))
    expect(host.textContent).toBe('{"src":null,"checking":true}')
    await act(async()=>current('data:image/png;base64,NEW'))
    expect(host.textContent).toBe('{"src":"data:image/png;base64,NEW","checking":false}')
    await act(async()=>root.render(<Probe id="b" path="/fixture/private/changed.png"/>))
    expect(read.mock.calls.at(-1)).toEqual(['b','still',true])
    expect(host.textContent).toBe('{"src":null,"checking":false}')
    expect(host.textContent).not.toContain('/fixture')
    let next!: (value:string|null)=>void
    let last!: (value:string|null)=>void
    read.mockResolvedValueOnce('data:image/png;base64,FIRST')
      .mockImplementationOnce(()=>new Promise(resolve=>{next=resolve}))
      .mockImplementationOnce(()=>new Promise(resolve=>{last=resolve}))
    await act(async()=>root.render(<Probe id="a" path="/fixture/private/a.png"/>))
    expect(host.textContent).toContain('FIRST')
    await act(async()=>root.render(<Probe id="b" path="/fixture/private/b.png"/>))
    await act(async()=>root.render(<Probe id="a" path="/fixture/private/a.png"/>))
    expect(host.textContent).toBe('{"src":null,"checking":true}')
    await act(async()=>next('data:image/png;base64,LATE'))
    expect(host.textContent).toBe('{"src":null,"checking":true}')
    await act(async()=>last('data:image/png;base64,RENEWED'))
    expect(host.textContent).toBe('{"src":"data:image/png;base64,RENEWED","checking":false}')
  } finally {
    await act(async()=>root.unmount());host.remove();vi.restoreAllMocks()
  }
})
