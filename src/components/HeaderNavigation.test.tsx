// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import { HeaderNavigationProvider, useHeaderNavigation } from './HeaderNavigation'
import { HISTORY_SESSION_KEY, HISTORY_STATE_KEY } from '../lib/ownedNavigation'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function TestHeader() {
  const { canBack, canForward, move } = useHeaderNavigation()
  const { pathname } = useLocation()
  return <>
    <output>{pathname}</output>
    <Link to="/header-nav-next" state={{ owner: 'existing-router-state' }}>Within app</Link>
    <button type="button" disabled={!canBack} onClick={() => move(-1)}>Back</button>
    <button type="button" disabled={!canForward} onClick={() => move(1)}>Forward</button>
  </>
}

it('keeps direct landing controls honest and preserves existing BrowserRouter state for an observed app link', async () => {
  const url = window.location.href
  const previous = window.history.state
  sessionStorage.removeItem(HISTORY_SESSION_KEY)
  window.history.replaceState({ idx: 8, usr: { owner: 'landing' } }, '', '/header-nav-start')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label)!
  try {
    await act(async () => root.render(<BrowserRouter><HeaderNavigationProvider><TestHeader /></HeaderNavigationProvider></BrowserRouter>))
    expect(button('Back').disabled).toBe(true)
    expect(button('Forward').disabled).toBe(true)
    expect(window.history.state).toMatchObject({ idx: 8, usr: { owner: 'landing' } })
    const marker = window.history.state[HISTORY_STATE_KEY]
    expect(typeof marker).toBe('string')
    await act(async () => host.querySelector('a')!.click())
    expect(host.querySelector('output')?.textContent).toBe('/header-nav-next')
    expect(button('Back').disabled).toBe(false)
    expect(button('Forward').disabled).toBe(true)
    expect(window.history.state).toMatchObject({ idx: 9, usr: { owner: 'existing-router-state' }, [HISTORY_STATE_KEY]: marker })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    window.history.replaceState(previous, '', url)
    sessionStorage.removeItem(HISTORY_SESSION_KEY)
  }
})
