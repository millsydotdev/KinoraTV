/** Local, current-menu typeahead. There is no global query or run action. */
const BUFFER_MS = 700

type Candidate = { element: HTMLElement; label: string }
type Search = {
  scope: HTMLElement
  submenuId: string | null
  candidates: Candidate[]
  focus: HTMLElement
  query: string
  at: number
}

function visibleWithin(node: HTMLElement, scope: HTMLElement): boolean {
  if (!node.isConnected || !scope.contains(node) ||
      node.closest('[hidden],[inert],[aria-hidden="true"]')) return false
  for (let parent: HTMLElement | null = node; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden') return false
    if (parent === scope) return true
  }
  return false
}

function logicalLabel(node: HTMLElement, scope: HTMLElement): string {
  // The actual rendered label excludes the separate shortcut hint, chevron
  // and icon. Do not search hidden content or a foreign nested item's label.
  const label = node.querySelector<HTMLElement>('.ds-context-label')
  if (!label || label.closest('[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]') !== node || !visibleWithin(label, scope)) return ''
  return (label.textContent ?? '').trim().replace(/\s+/gu, ' ').normalize('NFKC').toLocaleLowerCase()
}

function candidatesIn(scope: HTMLElement): Candidate[] {
  return [...scope.querySelectorAll<HTMLElement>('[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]')]
    .filter(item => item.closest('[role="menu"]') === scope &&
      (item.getAttribute('role') === 'menuitemradio' || !item.matches('[disabled],:disabled,[aria-disabled="true"]')) && visibleWithin(item, scope))
    .map(element => ({ element, label: logicalLabel(element, scope) }))
    .filter(item => item.label.length > 0)
}

function sameCandidates(a: Candidate[], b: Candidate[]): boolean {
  return a.length === b.length && a.every((item, index) => item.element === b[index]?.element && item.label === b[index]?.label)
}

export function createContextMenuTypeahead() {
  let search: Search | null = null
  let expectedFocus: HTMLElement | null = null
  const reset = () => { search = null }
  const focusChanged = (event: FocusEvent) => {
    // Only the synchronously requested exact typeahead focus is permitted to
    // continue the buffer. Arrow, pointer, external focus, or ABA retires it.
    if (expectedFocus === null || event.target !== expectedFocus) reset()
  }

  function handle(event: KeyboardEvent, scope: HTMLElement, submenuId: string | null, focusItem:(element:HTMLElement)=>void=element=>element.focus()): boolean {
    if (event.isComposing || event.keyCode === 229) { reset(); return false }
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.getModifierState('AltGraph') ||
        Array.from(event.key).length !== 1 || /[\s\p{C}]/u.test(event.key)) return false
    const focus = document.activeElement
    if (!(focus instanceof HTMLElement) || focus.closest('[role="menu"]') !== scope ||
        !(event.target instanceof Node) || !focus.contains(event.target)) return false
    const candidates = candidatesIn(scope)
    const current = candidates.findIndex(item => item.element === focus)
    if (current < 0) { reset(); return false }

    const key = event.key.normalize('NFKC').toLocaleLowerCase()
    if (!key || /[\s\p{C}]/u.test(key)) return false
    const now = performance.now()
    const continued = search && search.scope === scope && search.submenuId === submenuId &&
      search.focus === focus && sameCandidates(search.candidates, candidates) &&
      now >= search.at && now - search.at < BUFFER_MS
    const prior = continued ? search!.query : ''
    const combined = prior === key ? key : prior + key
    // Repeated single keys stay a single bounded prefix; an indefinitely
    // held key or unmatched long sequence cannot grow an unbounded buffer.
    const query = combined.length <= 128 ? combined : key
    const repeated = query === key
    const prefix = query
    // A single/repeated key cycles from the following enabled item. A
    // multi-letter prefix may retain the currently matching item.
    const start = repeated ? current + 1 : current
    let match: HTMLElement | undefined
    for (let offset = 0; offset < candidates.length; offset++) {
      const candidate = candidates[(start + offset) % candidates.length]!
      if (candidate.label.startsWith(prefix)) { match = candidate.element; break }
    }

    const admitted: Search = { scope, submenuId, candidates, focus, query, at: now }
    search = admitted
    event.preventDefault()
    event.stopPropagation()
    if (match && match !== focus) {
      expectedFocus = match
      try { focusItem(match) } finally { expectedFocus = null }
      if (search === admitted && document.activeElement === match) admitted.focus = match
      else reset()
    }
    return true
  }

  return { handle, reset, focusChanged }
}
