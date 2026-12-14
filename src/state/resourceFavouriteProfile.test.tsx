// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { usePersonalMediaLibrary } from './mediaLibrary'

it('keeps station favourite clicks and saved metadata with the currently mounted profile', async () => {
  const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const wasAct = actEnvironment.IS_REACT_ACT_ENVIRONMENT
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
  const ownerKey = 'kinora.personalMediaLibrary.v1'
  const guest = 'station-profile-fixture'
  const guestKey = ownerKey + '.' + guest
  const savedBefore = [localStorage.getItem(ownerKey), localStorage.getItem(guestKey)]
  localStorage.removeItem(ownerKey)
  localStorage.removeItem(guestKey)
  const resourceId = 'res-rad-somafm-groovesalad'
  const record = { resourceId, addedAt: 1, isFavourite: false, notes: 'Guest saved note', enabled: false }
  localStorage.setItem(guestKey, JSON.stringify({ version: 1, items: { [resourceId]: record }, customResources: {}, lastUpdated: 1 }))
  const mount = document.body.appendChild(document.createElement('div'))
  const root = createRoot(mount)
  const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}').items?.[resourceId]
  function StationCard({ owner }: { owner: string }) {
    const lib = usePersonalMediaLibrary(owner)
    return <button type="button" aria-pressed={lib.isResourceFavourite(resourceId)}
      onClick={() => lib.toggleResourceFavourite(resourceId)}>Favourite station</button>
  }
  const render = async (owner: string) => { await act(async () => root.render(<StationCard owner={owner} />)) }
  const button = () => mount.querySelector<HTMLButtonElement>('button')!
  const click = async () => { await act(async () => button().click()) }
  try {
    await render('default')
    expect(button().getAttribute('aria-pressed')).toBe('false')
    await render(guest)
    await click()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    expect(read(guestKey)).toEqual({ ...record, isFavourite: true })
    expect(read(ownerKey)).toBeUndefined()
    await render('default')
    expect(button().getAttribute('aria-pressed')).toBe('false')
    await click()
    expect(read(ownerKey)).toMatchObject({ resourceId, isFavourite: true })
    await render(guest)
    await click()
    expect(button().getAttribute('aria-pressed')).toBe('false')
    expect(read(guestKey)).toEqual(record)
    expect(read(ownerKey)?.isFavourite).toBe(true)
  } finally {
    await act(async () => root.unmount())
    mount.remove()
    for (const [i, key] of [ownerKey, guestKey].entries()) {
      const prior = savedBefore[i]
      if (prior === null || prior === undefined) localStorage.removeItem(key)
      else localStorage.setItem(key, prior)
    }
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = wasAct
  }
})
