import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { advanceOwnedHistory, HISTORY_SESSION_KEY, HISTORY_STATE_KEY, readOwnedHistory, routerEntry, type OwnedHistory } from '../lib/ownedNavigation'

const disabled = { canBack: false, canForward: false, move: (_delta: -1 | 1) => {} }
const HeaderNavigationContext = createContext(disabled)

function cachedHistory(): OwnedHistory | null {
  try { return readOwnedHistory(JSON.parse(window.sessionStorage.getItem(HISTORY_SESSION_KEY) ?? 'null')) }
  catch { return null }
}

/** Shares the app's proven history range between PageHeaders without replacing BrowserRouter. */
export function HeaderNavigationProvider({ children }: { children: ReactNode }) {
  const { key } = useLocation()
  const kind = useNavigationType()
  const navigate = useNavigate()
  const last = useRef<OwnedHistory | null>(null)
  const moving = useRef(false)
  const [current, setCurrent] = useState<{ key: string; history: OwnedHistory } | null>(null)
  useLayoutEffect(() => {
    const state = window.history.state
    const entry = routerEntry(state, key)
    if (!entry) return
    const cached = last.current ?? cachedHistory()
    const previous = last.current ?? (cached?.scope === entry.scope ? cached : null)
    const next = advanceOwnedHistory(previous, entry, kind, () => Array.from(window.crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, '0')).join(''))
    try {
      if (entry.scope !== next.scope) {
        // Preserve React Router's usr/key/idx fields and the existing URL.
        window.history.replaceState({ ...state, [HISTORY_STATE_KEY]: next.scope }, '')
      }
    } catch {
      return // without ownership proof, don't leave the app via a header control
    }
    last.current = next
    moving.current = false
    try { window.sessionStorage.setItem(HISTORY_SESSION_KEY, JSON.stringify(next)) } catch { /* live history remains usable */ }
    setCurrent({ key, history: next })
  }, [key, kind])

  const history = current?.key === key ? current.history : null
  const canBack = !!history && history.index > history.low
  const canForward = !!history && history.index < history.high
  const move = (delta: -1 | 1) => {
    if (moving.current || !history || (delta === -1 ? !canBack : !canForward)) return
    const entry = routerEntry(window.history.state, key)
    if (entry?.scope === history.scope && entry.index === history.index) {
      // Two quick clicks must not step past the single adjacent owned entry.
      moving.current = true
      navigate(delta)
    }
  }
  return <HeaderNavigationContext.Provider value={{ canBack, canForward, move }}>{children}</HeaderNavigationContext.Provider>
}

export function useHeaderNavigation() { return useContext(HeaderNavigationContext) }
