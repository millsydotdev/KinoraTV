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

export function buildEasyPath(draft) {
  const picked = new Set(draft.interests || [])
  return [
    'interests',
    ...EASY_ORDER.filter((id) => picked.has(id)).map((id) => `source:${id}`),
    ...(draft.household ? ['household'] : []),
    ...(draft.accessibility ? ['accessibility'] : []),
    'review',
  ]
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
