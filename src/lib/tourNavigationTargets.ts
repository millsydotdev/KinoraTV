// Each shell uses the same identity for the same destination.
const destinations: Readonly<Record<string, string>> = {
  '/': 'nav-home',
  '/live': 'nav-live',
  '/movies': 'nav-films',
  '/music': 'nav-music',
  '/radio': 'nav-radio',
  '/podcasts': 'nav-podcasts',
  '/books': 'nav-books',
  '/audiobooks': 'nav-audiobooks',
  '/sources': 'nav-sources',
  '/help': 'nav-help',
}

export const navigationTourTarget = (route: string | undefined) => route ? destinations[route] : undefined
