export const INTERESTS = [
  { id: 'live-tv', label: 'Live TV', icon: 'IconDeviceTv', detail: 'Playlists and optional programme guides' },
  { id: 'films', label: 'Films and series', icon: 'IconMovie', detail: 'Folders, drives or a media server' },
  { id: 'radio', label: 'Radio', icon: 'IconRadio', detail: 'Browse or add a station address' },
  { id: 'music', label: 'Music discovery', icon: 'IconMusic', detail: 'Browse what this build can show' },
  { id: 'podcasts', label: 'Podcasts', icon: 'IconBroadcast', detail: 'A feed or OPML list' },
  { id: 'audiobooks', label: 'Audiobooks', icon: 'IconHeadphones', detail: 'Browse; playback support needs verification' },
  { id: 'books', label: 'Books', icon: 'IconBook', detail: 'Files or an OPDS catalogue' },
]

export const EASY_ORDER = INTERESTS.map(({ id }) => id)

const FOCUS_DIRECTIONS = {
  ArrowUp: [0, -1, 'y'], ArrowDown: [0, 1, 'y'],
  ArrowLeft: [-1, 0, 'x'], ArrowRight: [1, 0, 'x'],
}

// Choose the nearest control in the requested direction; at an edge, wrap to
// the opposite edge while preferring controls on a similar row/column.
export function directionalFocusIndex(items, activeIndex, key) {
  const [dx, dy, axis] = FOCUS_DIRECTIONS[key] || []
  if (!dx && !dy) return -1
  if (items.length < 2) return -1
  const current = items[activeIndex]
  if (!current) return 0
  const point = ({ left, top, width, height }) => [left + width / 2, top + height / 2]
  const [cx, cy] = point(current)
  const ranked = items.map((item, index) => {
    if (index === activeIndex) return null
    const [x, y] = point(item)
    const vx = x - cx, vy = y - cy
    const forward = vx * dx + vy * dy
    const cross = Math.abs(vx * dy - vy * dx)
    return { index, forward, cross, distance: Math.hypot(vx, vy), edge: axis === 'x' ? x : y }
  }).filter(Boolean)
  const ahead = ranked.filter((entry) => entry.forward > 0)
    .sort((a, b) => (a.cross * 2 + a.distance * .25) - (b.cross * 2 + b.distance * .25))
  if (ahead.length) return ahead[0].index
  const direction = axis === 'x' ? dx : dy
  const edgeValues = ranked.map(({ edge }) => edge)
  const oppositeEdge = direction > 0 ? Math.min(...edgeValues) : Math.max(...edgeValues)
  return ranked.filter(({ edge }) => edge === oppositeEdge)
    .sort((a, b) => (a.cross * 2 + a.distance * .25) - (b.cross * 2 + b.distance * .25))[0]?.index ?? -1
}

export function buildEasyPath(draft) {
  const picked = new Set(draft.interests || [])
  return [
    ...(draft.editingInterests ? ['interests'] : []),
    ...EASY_ORDER.filter((id) => picked.has(id)).map((id) => `source:${id}`),
    ...(draft.household ? ['household'] : []),
    ...(draft.accessibility ? ['accessibility'] : []),
    'review',
  ]
}

export function beginEasyDraft(draft) {
  const next = { ...draft, route: 'easy', mode: 'easy', editingInterests: false, setupStatus: 'in_progress', paused: false, complete: false }
  const step = buildEasyPath(next)[0]
  return { ...next, step, lastRoute: 'easy', lastStep: step }
}

export function leaveDraft(draft) {
  return {
    ...draft,
    route: 'welcome',
    setupStatus: draft.setupStatus === 'in_progress' ? 'paused' : 'deferred',
    lastRoute: draft.route === 'welcome' ? draft.lastRoute || 'easy' : draft.route,
    lastStep: draft.route === 'welcome' ? draft.lastStep || 'review' : draft.step,
    lastTask: draft.task || '',
    paused: draft.setupStatus === 'in_progress',
  }
}

export function cancelDraft(draft) {
  return { ...draft, route: 'welcome', setupStatus: 'cancelled', lastRoute: draft.route, lastStep: draft.step, lastTask: draft.task || '', paused: false }
}

export function resumeDraft(draft) {
  return { ...draft, route: draft.lastRoute || 'easy', step: draft.lastStep || 'review', task: draft.lastTask || '', setupStatus: 'in_progress', paused: false }
}

export function patchSourceDraft(drafts, family, patch) {
  return { ...drafts, [family]: { ...drafts[family], ...patch } }
}

export function validateExampleAddress(value) {
  const input = value.trim()
  if (!input) return 'Enter an example address to preview this flow.'
  try {
    const url = new URL(input)
    if (!['https:', 'http:'].includes(url.protocol)) return 'Use an http or https example address.'
    if (!url.hostname.endsWith('.example')) return 'Use a reserved .example host. Real services are blocked in this prototype.'
    if (url.username || url.password || url.search || url.hash) return 'Credentials, query strings, and fragments are not accepted.'
    return ''
  } catch {
    return 'Enter a complete example address such as https://media.example.'
  }
}

export function addFixtureOnce(existing, fixtureId) {
  if (existing.includes(fixtureId)) return existing
  return [...existing, fixtureId]
}
