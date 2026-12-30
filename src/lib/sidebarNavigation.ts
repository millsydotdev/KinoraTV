import { useEffect, useState } from 'react'
import type { IconName } from '../components/Icon'

// App chrome and its Settings editor use the same destinations and persistence.
export interface NavLeaf {
  to: string
  label: string
  icon: IconName
  exact?: boolean
}

export interface NavSection {
  id: string
  label: string
  icon: IconName
  to?: string
  children?: NavLeaf[]
}

interface NavGroup {
  id: string
  title?: string
  sections: NavSection[]
}

export const navGroups: NavGroup[] = [
  {
    id: 'primary',
    sections: [
      {
        id: 'home',
        label: 'Home',
        icon: 'home',
        to: '/',
      },
      {
        id: 'live',
        label: 'Live TV',
        icon: 'live',
        to: '/live',
        children: [
          { to: '/live', label: 'TV Guide', icon: 'calendar', exact: true },
          { to: '/live?view=channels', label: 'Channels', icon: 'grid' },
          { to: '/live?tab=catchup', label: 'Catch-Up', icon: 'rotateCw' },
          { to: '/recordings', label: 'Recordings', icon: 'record' },
        ],
      },
      {
        id: 'movies-series',
        label: 'Movies & Series',
        icon: 'film',
        to: '/movies',
        children: [
          { to: '/movies', label: 'Movies', icon: 'film' },
          { to: '/series', label: 'TV Shows', icon: 'series' },
        ],
      },
      {
        id: 'library',
        label: 'Media Library',
        icon: 'library',
        to: '/library',
      },
      {
        id: 'sources',
        label: 'Sources',
        icon: 'sources',
        to: '/sources',
      },
      {
        id: 'help',
        label: 'Help & Learning',
        icon: 'info',
        to: '/help',
      },
    ],
  },
  {
    id: 'audio-reading',
    title: 'Audio & Books',
    sections: [
      {
        id: 'audio',
        label: 'Audio',
        icon: 'audio',
        to: '/radio',
        children: [
          { to: '/radio', label: 'Radio', icon: 'radio' },
          { to: '/music', label: 'Music', icon: 'music' },
          { to: '/podcasts', label: 'Podcasts', icon: 'podcast' },
          { to: '/audiobooks', label: 'Audiobooks', icon: 'book' },
        ],
      },
      {
        id: 'reading',
        label: 'Books',
        icon: 'book',
        to: '/books',
      },
    ],
  },
  {
    id: 'explore-group',
    title: 'Discover',
    sections: [
      {
        id: 'genres',
        label: 'Browse Genres',
        icon: 'tag',
        to: '/discover',
      },
      {
        id: 'discover',
        label: 'Discover',
        icon: 'compass',
        to: '/documentaries',
        children: [
          { to: '/documentaries', label: 'Documentaries', icon: 'documentary' },
          { to: '/news', label: 'News', icon: 'news' },
          { to: '/sports', label: 'Sports', icon: 'sports' },
          { to: '/education', label: 'Education', icon: 'education' },
          { to: '/culture', label: 'Culture & Arts', icon: 'palette' },
          { to: '/nature-science', label: 'Nature & Space', icon: 'nature' },
          { to: '/gaming', label: 'Gaming', icon: 'gaming' },
          { to: '/language', label: 'Languages', icon: 'globe' },
          { to: '/archives', label: 'Media Archives', icon: 'archive' },
        ],
      },
    ],
  },
]

const CUSTOMIZATION_KEY = 'kinora.sidebar.customization.v1.'
export const PROTECTED_ROOT_DESTINATIONS = new Set(['home', 'sources', 'help'])
// LiveTV chooses the Channels composition first. An explicit group overrides
// an old tab fallback, while tune/time/filter parameters do not own navigation.
export function liveSidebarDestination(params: URLSearchParams): string {
  if (params.get('view') === 'channels') return '/live?view=channels'
  const catchup = (params.get('group') ?? (params.get('tab') === 'catchup' ? 'Catch-up' : null)) === 'Catch-up'
  return catchup ? '/live?tab=catchup' : '/live'
}
export const childId = (section: NavSection, leaf: NavLeaf) => `${section.id}:${leaf.to}`
export const SIDEBAR_ITEM_IDS = navGroups.flatMap((group) => group.sections.flatMap((section) => [section.id, ...(section.children ?? []).map((leaf) => childId(section, leaf))]))

interface SidebarCustomization {
  order: string[]
  favorites: string[]
  hidden: string[]
  density: 'comfortable' | 'compact'
}

export const defaultCustomization: SidebarCustomization = { order: [], favorites: [], hidden: [], density: 'comfortable' }

export function sidebarOrderRank(customization: SidebarCustomization, id: string): number {
  const index = customization.order.indexOf(id)
  return index < 0 ? customization.order.length + SIDEBAR_ITEM_IDS.indexOf(id) : index
}

export function orderSidebarItems<T>(items: readonly T[], getId: (item: T) => string, customization: SidebarCustomization): T[] {
  return [...items].sort((a, b) => {
    const aId = getId(a)
    const bId = getId(b)
    const favoriteDelta = Number(customization.favorites.includes(bId)) - Number(customization.favorites.includes(aId))
    return favoriteDelta || sidebarOrderRank(customization, aId) - sidebarOrderRank(customization, bId)
  })
}

function loadCustomization(profileId: string): SidebarCustomization {
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOMIZATION_KEY + profileId) ?? '{}')
    const valid = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((id): id is string => SIDEBAR_ITEM_IDS.includes(id)))] : []
    return {
      order: valid(saved.order),
      favorites: valid(saved.favorites),
      hidden: valid(saved.hidden).filter((id) => !PROTECTED_ROOT_DESTINATIONS.has(id)),
      density: saved.density === 'compact' ? 'compact' : 'comfortable',
    }
  } catch {
    return defaultCustomization
  }
}

function saveCustomization(profileId: string, value: SidebarCustomization): boolean {
  const serialized = JSON.stringify(value)
  try {
    const key = CUSTOMIZATION_KEY + profileId
    localStorage.setItem(key, serialized)
    if (localStorage.getItem(key) !== serialized) return false
  } catch { return false }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:sidebar-customization', { detail: { profileId, value } }))
  }
  return true
}

export function useSidebarCustomization(profileId: string) {
  const [state, setState] = useState(() => ({ profileId, value: loadCustomization(profileId) }))
  const [saveFailed, setSaveFailed] = useState(() => ({ profileId, value: false }))
  const customization = state.profileId === profileId ? state.value : loadCustomization(profileId)
  const saveWasNotConfirmed = saveFailed.profileId === profileId && saveFailed.value

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ profileId: string; value: SidebarCustomization }>).detail
      if (detail?.profileId === profileId) {
        setState({ profileId, value: detail.value })
        setSaveFailed({ profileId, value: false })
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === CUSTOMIZATION_KEY + profileId) {
        setState({ profileId, value: loadCustomization(profileId) })
        setSaveFailed({ profileId, value: false })
      }
    }
    window.addEventListener('kinora:sidebar-customization', sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('kinora:sidebar-customization', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [profileId])

  const update = (next: SidebarCustomization): boolean => {
    if (!saveCustomization(profileId, next)) {
      setSaveFailed({ profileId, value: true })
      return false
    }
    setState({ profileId, value: next })
    setSaveFailed({ profileId, value: false })
    return true
  }

  return [customization, update, saveWasNotConfirmed] as const
}
