export const HOME_HUB_SCHEDULE_SIZES = {
  compact: { label: 'Compact (2 channels)', rows: 2 },
  standard: { label: 'Standard (4 channels)', rows: 4 },
} as const
export type HomeHubScheduleSize = keyof typeof HOME_HUB_SCHEDULE_SIZES

export function isHomeHubScheduleSize(value: unknown): value is HomeHubScheduleSize {
  return typeof value === 'string' && Object.hasOwn(HOME_HUB_SCHEDULE_SIZES, value)
}

export type HomeHubActivityPart = 'playback' | 'tasks'
export type HomeHubActivityVisibility = Readonly<Record<HomeHubActivityPart, boolean>>

export const DEFAULT_HOME_HUB_ACTIVITY_VISIBILITY: HomeHubActivityVisibility = Object.freeze({ playback: true, tasks: true })

export function normalizeHomeHubActivityVisibility(value: unknown): HomeHubActivityVisibility {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_HOME_HUB_ACTIVITY_VISIBILITY
  const candidate = value as Partial<HomeHubActivityVisibility>
  return {
    playback: Object.hasOwn(candidate, 'playback') && typeof candidate.playback === 'boolean' ? candidate.playback : true,
    tasks: Object.hasOwn(candidate, 'tasks') && typeof candidate.tasks === 'boolean' ? candidate.tasks : true,
  }
}

type WidgetHostMetadata = {
  home: {
    pickerTitle: string
    title: string
    subtitle: string
    viewAll: string
    icon: 'live' | 'play'
    layout: 'wide'
  }
  'now-next': {
    title: string
    listLabel: string
  }
  'home-side-hub': {
    title: string
    tabsLabel: string
    sizes: typeof HOME_HUB_SCHEDULE_SIZES
  }
  'home-side-hub-activity': {
    title: string
    subtitle: string
    playbackLabel: string
    tasksLabel: string
  }
}

export type ContentWidgetHost = keyof WidgetHostMetadata

type WidgetDefinition = Readonly<Partial<WidgetHostMetadata>>
const registered: Readonly<Record<string, WidgetDefinition>> = {
  'continue-watching': {
    home: {
      pickerTitle: 'Continue Watching',
      title: 'Jump Back In',
      subtitle: 'Pick up where you left off',
      viewAll: '/library?focus=continue-watching',
      icon: 'play',
      layout: 'wide',
    },
  },
  'live-tv-right-now': {
    home: {
      pickerTitle: 'Live TV Right Now',
      title: 'Live TV Right Now',
      subtitle: 'Broadcasts on air right now',
      viewAll: '/live',
      icon: 'live',
      layout: 'wide',
    },
    'now-next': {
      title: 'Now & Next',
      listLabel: 'Now and next by channel',
    },
    'home-side-hub': {
      title: 'Channel schedules',
      tabsLabel: 'Programme timing',
      sizes: HOME_HUB_SCHEDULE_SIZES,
    },
  },
  'current-activity': {
    'home-side-hub-activity': {
      title: 'Current activity',
      subtitle: 'Choose which status summaries appear in Live & Library.',
      playbackLabel: 'Live TV playback',
      tasksLabel: 'Background tasks',
    },
  },
}

/** Built-in placements only; provider data, profiles and actions stay with the host. */
type Placement<H extends ContentWidgetHost> = Readonly<WidgetHostMetadata[H]> & { readonly id: string }

export function findContentWidgetPlacement(id: string, host: 'home'): Placement<'home'> | undefined
export function findContentWidgetPlacement(id: string, host: 'now-next'): Placement<'now-next'> | undefined
export function findContentWidgetPlacement(id: string, host: 'home-side-hub'): Placement<'home-side-hub'> | undefined
export function findContentWidgetPlacement(id: string, host: 'home-side-hub-activity'): Placement<'home-side-hub-activity'> | undefined
export function findContentWidgetPlacement(id: string, host: ContentWidgetHost): Placement<ContentWidgetHost> | undefined {
  const placement = Object.hasOwn(registered, id) ? registered[id]?.[host] : undefined
  return placement ? { id, ...placement } : undefined
}

/** Only actual selectable Home placements; the standalone guide host is fixed. */
export function listHomeContentWidgets() {
  return Object.keys(registered).flatMap(id => {
    const home = findContentWidgetPlacement(id, 'home')
    return home ? [{ home, sideHub: findContentWidgetPlacement(id, 'home-side-hub') }] : []
  })
}

function builtIn<T>(placement: T | undefined, id: string) {
  if (!placement) throw new Error('Missing built-in content widget: ' + id)
  return placement
}

export const HOME_CONTINUATION_WIDGET = builtIn(findContentWidgetPlacement('continue-watching', 'home'), 'continue-watching on home')
export const HOME_EPG_WIDGET = builtIn(findContentWidgetPlacement('live-tv-right-now', 'home'), 'live-tv-right-now on home')
export const NOW_NEXT_EPG_WIDGET = builtIn(findContentWidgetPlacement('live-tv-right-now', 'now-next'), 'live-tv-right-now on now-next')
export const HOME_SIDE_HUB_EPG_WIDGET = builtIn(findContentWidgetPlacement('live-tv-right-now', 'home-side-hub'), 'live-tv-right-now on home-side-hub')
export const HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET = builtIn(
  findContentWidgetPlacement('current-activity', 'home-side-hub-activity'), 'current-activity on home-side-hub-activity',
)
