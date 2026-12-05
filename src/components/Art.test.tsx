// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as native from '../lib/native'
import { Art } from './ui'

describe('Art candidate recovery', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  it('advances to the next valid candidate when the selected image fails to decode', async () => {
    await act(async () => {
      root.render(<Art src="https://images.example/primary.jpg" candidateSrcs={["https://images.example/backup.jpg"]} alt="A title" />)
    })

    const image = host.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://images.example/primary.jpg')

    await act(async () => image?.dispatchEvent(new Event('error')))

    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://images.example/backup.jpg')
  })

  it('advances when the native artwork cache rejects a candidate', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const load = vi.spyOn(native, 'loadCachedArtwork')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('data:image/png;base64,VALID')

    await act(async () => {
      root.render(<Art src="https://images.example/primary.jpg" candidateSrcs={["https://images.example/backup.jpg"]} eager />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(load.mock.calls.map(([, url]) => url)).toEqual([
      'https://images.example/primary.jpg',
      'https://images.example/backup.jpg',
    ])
  })
})
