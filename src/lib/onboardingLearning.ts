import type { OnboardingInterest } from './onboarding'

export interface HelpArticle {
  id: string
  title: string
  section: string
  summary: string
  keywords: string
  route?: string
  action?: 'whats-new' | 'tour'
  tourId?: string
}

export interface GuidedTour {
  id: string
  title: string
  steps: Array<{
    id?: string
    interaction: 'information' | 'explore' | 'navigate' | 'activate'
    title: string
    description: string
    route: string
    targets: string[]
    presentation?: 'overview' | 'cinematic'
    demonstration?: 'restore-review'
    nextRoute?: string
    fallbackDescription?: string
  }>
}

export type GuidedTourTerminal = 'completed' | 'skipped' | 'dismissed'
export const isGuidedTourTerminal = (value: unknown): value is GuidedTourTerminal =>
  value === 'completed' || value === 'skipped' || value === 'dismissed'

export interface GuidedTourProgress {
  step: number
  stepId?: string
  status: 'in_progress' | 'paused' | 'deferred' | 'skipped' | 'dismissed' | 'completed'
  context?: string
  replayOf?: GuidedTourTerminal
}

const setupChecklistGuides = [
  { id: 'channels', title: 'Live TV sources', description: 'Add a playlist you are allowed to use. Kinora validates and imports the playlist, but import does not guarantee playback.' },
  { id: 'guide', title: 'TV guide', description: 'Optionally add an XMLTV guide. It is separate from your channel source.' },
  { id: 'artwork', title: 'Artwork and privacy', description: 'Review the artwork preference and the privacy disclosure before choosing.' },
  { id: 'films', title: 'Films and series', description: 'Open the existing source or local library settings for your film and series collection.' },
  { id: 'music', title: 'Music', description: 'Open the Music area and review the sources and playback options available in this build.' },
  { id: 'radio', title: 'Radio', description: 'Open Radio to browse stations or enter a custom stream address.' },
  { id: 'podcasts', title: 'Podcasts', description: 'Open Podcasts to subscribe to an RSS feed or import an OPML file.' },
  { id: 'books', title: 'Books', description: 'Open a supported local book or browse an OPDS catalogue.' },
  { id: 'audiobooks', title: 'Audiobooks', description: 'Review the Audiobooks area and the content supported in this build.' },
  { id: 'appearance', title: 'Appearance and accessibility', description: 'Review theme, text scale, contrast, motion, and transparency settings.' },
  { id: 'household', title: 'Profiles and household', description: 'Review profiles and parental controls. Existing profile data stays in place.' },
  { id: 'devices', title: 'Devices and controls', description: 'Review device and input settings. Discovery only starts when you request it.' },
  { id: 'done', title: 'Review and finish', description: 'Review your setup summary and choose where to go next.' },
] as const

export const GUIDED_TOURS: GuidedTour[] = [
  { id: 'getting-started', title: 'Getting started with Kinora', steps: [
    { id: 'open-sources', interaction: 'navigate', title: 'Open Sources', description: 'Click the highlighted navigation control. On a small screen, open the menu, then select Sources.', route: '/', targets: ['[data-tour="nav-sources"]', '[data-tour="nav-toggle"]'], nextRoute: '/sources' },
    { id: 'add-source', interaction: 'navigate', title: 'Add a source', description: 'Click Add Source to open Kinora’s real, validated source flow. Nothing connects until you choose a type and submit it.', route: '/sources', targets: ['[data-tour="source-add"]'], nextRoute: '/sources/add' },
    { id: 'choose-source-type', interaction: 'explore', title: 'Choose a source type', description: 'Choose a type to look at its fields. This does not validate or add a source. Use Next to keep exploring without adding anything.', route: '/sources/add', targets: ['[data-tour="source-type"] .type-picker button[aria-checked="true"]', '[data-tour="source-type"] .type-picker button'] },
    { id: 'choose-look', interaction: 'explore', title: 'Choose your look', description: 'Spatial Glass and Classic apply coordinated appearance settings. You can change your look later in Appearance.', route: '/settings/appearance', targets: ['[data-tour="appearance-product-preset"]'], fallbackDescription: 'The appearance presets could not be found in the current settings layout. You can open Appearance from Settings later.' },
  ] },
  { id: 'appearance', title: 'Appearance and accessibility', steps: [
    { id: 'appearance-preset', interaction: 'explore', title: 'Choose a coordinated look', description: 'Spatial Glass and Classic apply coordinated appearance settings. Applying one does not change your accessibility choices.', route: '/settings/appearance', targets: ['[data-tour="appearance-product-preset"]'] },
    { id: 'appearance-environment', interaction: 'explore', title: 'Set the environment', description: 'Choose a Spatial Glass environment. It changes material tint without changing your accent colour.', route: '/settings/appearance', targets: ['[data-tour="appearance-environment"]'] },
    { id: 'appearance-fine-tune', interaction: 'explore', title: 'Open detailed controls', description: 'Open this section to see individual theme, text, geometry and motion controls. The tour does not change a setting for you.', route: '/settings/appearance', targets: ['[data-tour="appearance-fine-tune"]'] },
    { id: 'appearance-text-scale', interaction: 'explore', title: 'Adjust text size', description: 'Use the text scale control to enlarge or reduce interface text. You can change it later.', route: '/settings/appearance', targets: ['[data-tour="appearance-text-scale"]'] },
    { id: 'appearance-motion', interaction: 'explore', title: 'Set motion', description: 'Reduce or refine interface motion here. Your operating system reduced-motion setting still takes priority.', route: '/settings/appearance', targets: ['[data-tour="appearance-motion"]'] },
  ] },
  { id: 'live-tv', title: 'Live TV basics', steps: [
    { id: 'find-channel', interaction: 'explore', title: 'Find a channel', description: 'Click the highlighted field and type part of a channel or programme name. You can also use Next without changing the list.', route: '/live', targets: ['[data-tour="live-filter"]'] },
    { id: 'try-channel', interaction: 'activate', title: 'Try a channel', description: 'Click the highlighted channel to open its playback surface. An imported source does not guarantee that its stream plays.', route: '/live', targets: ['[data-tour="live-channel"]'], fallbackDescription: 'No channels are visible. Clear the search or try another category. If the list is still empty, check your sources.' },
  ] },
  { id: 'library-basics', title: 'Library basics', steps: [
    { id: 'library-watchlist', interaction: 'explore', title: 'Find your Watchlist', description: 'Open Watchlist to see titles you chose to save for later. The tour does not add anything to your list.', route: '/library', targets: ['[data-tour="library-watchlist"]'] },
    { id: 'library-favourites', interaction: 'explore', title: 'Find your Favourites', description: 'Open Favourites to see titles you marked as favourites. If your list is empty, you can finish and browse without saving anything.', route: '/library', targets: ['[data-tour="library-favourites"]'] },
  ] },
  { id: 'books-basics', title: 'Books and reading', steps: [
    { id: 'open-local-book', interaction: 'explore', title: 'Open a local book', description: 'Choose a supported local book to open it in the reader. Next continues the tour without opening a file picker or importing a book.', route: '/books', targets: ['[data-tour="book-open"]'] },
    { id: 'find-saved-book', interaction: 'explore', title: 'Find a saved book', description: 'Filter My Bookshelf by title, author or series. Select a saved edition yourself to return to it; finishing this tour does not open a book.', route: '/books', targets: ['[data-tour="book-shelf-search"]'], fallbackDescription: 'My Bookshelf appears after this profile saves a book. You can finish the tour without adding one.' },
  ] },
  { id: 'restore-guidance', title: 'Restore guidance', steps: [
    { id: 'prepare-restore', interaction: 'information', title: 'Choose a backup format', description: 'A JSON backup contains preferences and saved library data. A password-protected vault uses a .kinorabackup file. The tour does not select a file or restore anything.', route: '/settings/data', targets: ['#set-restore-from-backup'], fallbackDescription: 'Open Your data in Settings to find Restore from backup. The tour will not choose a file.' },
    { id: 'review-restore', interaction: 'information', demonstration: 'restore-review', title: 'Review before restoring', description: 'If you choose Restore Encrypted yourself, inspect the backup and choose the data you want before applying it. Cancel if you only want to look around. Finish tour does not restore anything.', route: '/settings/data', targets: ['#set-restore-encrypted-vault'], fallbackDescription: 'Open Your data in Settings to find Restore Encrypted Vault. The tour will not open the vault or restore anything.' },
  ] },
  { id: 'first-run-quick', title: 'Quick orientation', steps: [
    { id: 'quick-home', interaction: 'information', presentation: 'overview', title: 'Find your way around Home', description: 'Use the sidebar or menu to find your media. This quick orientation does not open or play anything.', route: '/', targets: [] },
    { id: 'quick-help', interaction: 'information', presentation: 'overview', title: 'Find Help and learning', description: 'Use Help and learning to replay this orientation or take the detailed tour later.', route: '/help', targets: [] },
  ] },
  { id: 'first-run', title: 'Your Kinora tour', steps: [] },
  ...setupChecklistGuides.map((guide) => ({
    id: `setup-step-${guide.id}`,
    title: `Setup checklist: ${guide.title}`,
    steps: [{
      title: guide.title,
      id: `setup-${guide.id}`,
      interaction: 'activate' as const,
      description: guide.description,
      route: '/setup',
      targets: ['[data-tour="setup-current-action"]'],
      fallbackDescription: 'This step has no visible action in the current layout. Read its instructions and use the checklist to continue.',
    }],
  })),
]

const firstRunAreas: Record<OnboardingInterest, { label: string; route: string; parentTarget: string; linkTarget: string; description: string; exploreTargets: string[] }> = {
  tv: { label: 'TV Guide', route: '/live', parentTarget: 'nav-group-live', linkTarget: 'nav-live', description: 'Filter channels or programme names here. A saved source does not confirm playback.', exploreTargets: ['[data-tour="live-filter"]'] },
  films: { label: 'Films', route: '/movies', parentTarget: 'nav-group-films', linkTarget: 'nav-films', description: 'Search available films here. Content depends on your connected sources or supported catalogues.', exploreTargets: ['[data-tour="movies-search"]', '[data-tour="global-search"]'] },
  music: { label: 'Music', route: '/music', parentTarget: 'nav-group-audio', linkTarget: 'nav-music', description: 'Search the music catalogue here. Playback depends on sources supported and configured in this build.', exploreTargets: ['[data-tour="media-search"]'] },
  radio: { label: 'Radio', route: '/radio', parentTarget: 'nav-group-audio', linkTarget: 'nav-radio', description: 'Open the custom stream form here. You can leave it empty and use Next; a station listing does not verify playback.', exploreTargets: ['[data-tour="radio-custom"]'] },
  podcasts: { label: 'Podcasts', route: '/podcasts', parentTarget: 'nav-group-audio', linkTarget: 'nav-podcasts', description: 'Enter an RSS or Atom feed here. You can leave it empty and use Next; subscriptions are saved to this profile.', exploreTargets: ['[data-tour="podcast-feed"]'] },
  books: { label: 'Books', route: '/books', parentTarget: 'nav-group-reading', linkTarget: 'nav-books', description: 'Open a supported local book here. The file picker only opens if you choose the button; use Next to continue without selecting a file.', exploreTargets: ['[data-tour="book-open"]'] },
  audiobooks: { label: 'Audiobooks', route: '/audiobooks', parentTarget: 'nav-group-audio', linkTarget: 'nav-audiobooks', description: 'Search the audiobook area here. Sources and playback depend on supported content available in Kinora.', exploreTargets: ['[data-tour="media-search"]'] },
}

export function getGuidedTour(tourId: string, interests: OnboardingInterest[] = []): GuidedTour | undefined {
  const tour = GUIDED_TOURS.find((item) => item.id === tourId)
  if (!tour || tourId !== 'first-run') return tour
  const selectedAreas = [...new Set(interests)].flatMap((interest) => {
    const area = firstRunAreas[interest]
    if (!area) return []
    return [
      {
        id: `open-${interest}`,
        interaction: 'navigate' as const,
        title: `Open ${area.label}`,
        description: `Use the highlighted navigation to open ${area.label}. On compact screens, open the menu first.`,
        route: '/',
        targets: [`[data-tour="${area.linkTarget}"]`, `[data-tour="${area.parentTarget}"]`, '[data-tour="nav-toggle"]'],
        nextRoute: area.route,
      },
      {
        id: `explore-${interest}`,
        interaction: 'explore' as const,
        title: `Explore ${area.label}`,
        description: area.description,
        route: area.route,
        targets: area.exploreTargets,
        fallbackDescription: 'This action is unavailable in the current layout. Use Next to continue or return to setup later.',
      },
    ]
  })
  return {
    ...tour,
    steps: [
      { id: 'home', interaction: 'information', presentation: 'cinematic', title: 'Home', description: 'Start with Featured, then browse your rails or use navigation to find more. This introduction does not open or play anything.', route: '/', targets: ['[data-tour="home-quick-jump"]', '[data-tour="nav-home"]', '[data-tour="nav-toggle"]', '[data-tour="home-featured"]'] },
      { id: 'search', interaction: 'explore', title: 'Search Kinora', description: 'Search the available catalogue and channels from here. You can leave the field empty and use Next to continue.', route: '/', targets: ['[data-tour="global-search"]'] },
      ...selectedAreas,
      { id: 'help', interaction: 'information', title: 'Help and learning', description: 'Help contains searchable guidance and lets you restart this tour or open a feature walkthrough later.', route: '/help', targets: ['[data-tour="nav-help"]', '[data-tour="nav-toggle"]'] },
    ],
  }
}

const tourStoragePrefix = 'kinora.guided_tour.v1.'
const currentTourStoragePrefix = 'kinora.guided_tour.v2.'

export function guidedTourStorageKey(profileId: string, tourId: string): string {
  const profile = /^[a-zA-Z0-9_-]{1,80}$/.test(profileId) ? profileId : 'default'
  return `${currentTourStoragePrefix}${profile}.${tourId}`
}

export function loadGuidedTourProgress(profileId: string, tourId: string, expectedContext?: string, stepIds: string[] = []): GuidedTourProgress | null {
  if (typeof localStorage === 'undefined' || !GUIDED_TOURS.some((tour) => tour.id === tourId)) return null
  try {
    const current = localStorage.getItem(guidedTourStorageKey(profileId, tourId))
    const legacy = current ? null : localStorage.getItem(`${tourStoragePrefix}${/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) ? profileId : 'default'}.${tourId}`)
    const raw = current ?? legacy
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<GuidedTourProgress>
    if (!Number.isInteger(value.step) || (value.step ?? -1) < 0 || !['in_progress', 'paused', 'deferred', 'skipped', 'dismissed', 'completed'].includes(value.status ?? '')) return null
    if (expectedContext !== undefined && value.context !== expectedContext) return null
    if (current && typeof value.stepId === 'string' && !stepIds.includes(value.stepId)) return null
    const stepId = typeof value.stepId === 'string' && stepIds.includes(value.stepId) ? value.stepId : stepIds[value.step!]
    const step = stepId ? stepIds.indexOf(stepId) : value.step!
    return { step, ...(stepId ? { stepId } : {}), status: value.status as GuidedTourProgress['status'], ...(typeof value.context === 'string' ? { context: value.context } : {}), ...(isGuidedTourTerminal(value.replayOf) ? { replayOf: value.replayOf } : {}) }
  } catch {
    return null
  }
}

export function saveGuidedTourProgress(profileId: string, tourId: string, progress: GuidedTourProgress): void {
  if (!GUIDED_TOURS.some((tour) => tour.id === tourId)) return
  try { localStorage.setItem(guidedTourStorageKey(profileId, tourId), JSON.stringify(progress)) } catch { /* Keep this tour session-only. */ }
}

export function clearGuidedTourProgress(profileId: string, tourId: string): void {
  try {
    localStorage.removeItem(guidedTourStorageKey(profileId, tourId))
    localStorage.removeItem(`${tourStoragePrefix}${/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) ? profileId : 'default'}.${tourId}`)
  } catch { /* Ignore unavailable storage. */ }
}

export const HELP_ARTICLES: HelpArticle[] = [
  { id: 'getting-started', title: 'Getting started', section: 'Basics', summary: 'Choose optional media interests, follow setup, or return to Settings later.', keywords: 'welcome easy advanced setup onboarding', route: '/setup' },
  { id: 'navigation', title: 'Navigate Kinora', section: 'Basics', summary: 'Use the sidebar, search, page history, and view-mode controls to move around. Use arrow keys or a remote or controller’s directional controls to move focus, then press Enter or Select. Press Ctrl+B or Cmd+B to collapse the sidebar.', keywords: 'home menu sidebar search keyboard remote', route: '/' },
  { id: 'sources', title: 'Sources and providers', section: 'Media', summary: 'Add only sources you are allowed to use. A successful import does not prove playback.', keywords: 'playlist m3u xmltv epg provider server', route: '/sources' },
  { id: 'local-library', title: 'Local media libraries', section: 'Media', summary: 'Review available storage volumes and local media indexing options.', keywords: 'folder drive network plex jellyfin emby', route: '/settings/storage' },
  { id: 'live-tv', title: 'Live TV and guides', section: 'Media', summary: 'A channel source and an XMLTV programme guide are separate configuration items.', keywords: 'television channels m3u xmltv schedule', route: '/live' },
  { id: 'films-series', title: 'Films and series', section: 'Media', summary: 'Browse available film and series catalogues. Availability depends on your connected sources.', keywords: 'movies tv shows library', route: '/movies' },
  { id: 'music', title: 'Music', section: 'Media', summary: 'Explore catalogues and archives. Playback support and usage terms depend on each source.', keywords: 'audio music catalogue', route: '/music' },
  { id: 'radio', title: 'Radio', section: 'Media', summary: 'Browse station directories or try a custom stream. Listing a station does not verify its stream.', keywords: 'radio station stream', route: '/radio' },
  { id: 'podcasts', title: 'Podcasts', section: 'Media', summary: 'Subscribe with an RSS or Atom feed, or import feeds from an OPML file.', keywords: 'rss atom opml episodes', route: '/podcasts' },
  { id: 'books', title: 'Books and reading', section: 'Media', summary: 'Open supported local books or browse a configured OPDS catalogue.', keywords: 'epub opds reader', route: '/books' },
  { id: 'tour-books-basics', title: 'Guided tour: Books and reading', section: 'Discover', summary: 'Learn how to open a local book and find a saved edition without changing your bookshelf.', keywords: 'walkthrough ebook bookshelf local epub pdf', action: 'tour', tourId: 'books-basics' },
  { id: 'audiobooks', title: 'Audiobooks', section: 'Media', summary: 'Review the audiobook area. Supported sources and playback depend on content available in this build.', keywords: 'audio book playback', route: '/audiobooks' },
  { id: 'profiles', title: 'Profiles and household', section: 'Personalisation', summary: 'Manage profiles and parental controls. Personal media data is scoped to the active profile where supported.', keywords: 'kids pin household users', route: '/settings/profiles' },
  { id: 'appearance', title: 'Appearance', section: 'Personalisation', summary: 'Choose Spatial Glass or Classic and adjust themes, accents, materials, geometry, and typography.', keywords: 'theme colour color glass classic layout', route: '/settings/appearance' },
  { id: 'tour-appearance', title: 'Guided tour: Appearance and accessibility', section: 'Discover', summary: 'See the current theme, coordinated look, text scale, and motion controls.', keywords: 'walkthrough theme accessibility motion text scale', action: 'tour', tourId: 'appearance' },
  { id: 'accessibility', title: 'Accessibility', section: 'Personalisation', summary: 'Review text scale, contrast, motion, transparency, keyboard access, and input preferences.', keywords: 'large text contrast reduced motion keyboard', route: '/settings/appearance' },
  { id: 'devices', title: 'Remotes and controllers', section: 'Personalisation', summary: 'Choose input profiles and adjust shortcuts for remotes, keyboards and gamepads.', keywords: 'remote gamepad controller input pairing key mapping', route: '/settings/shortcuts' },
  { id: 'casting', title: 'Casting and displays', section: 'Personalisation', summary: 'Set up casting and find supported receivers. Discovery starts only when you request it.', keywords: 'cast display dlna receiver screen tv', route: '/settings/casting' },
  { id: 'backup', title: 'Backup and restoration', section: 'Data and privacy', summary: 'Encrypted backups can be inspected before selected data is restored. Restore uses a rollback path.', keywords: 'export import encrypted vault recovery', route: '/settings/data' },
  { id: 'privacy', title: 'Privacy and credentials', section: 'Data and privacy', summary: 'Optional services connect only when selected. Provider credentials use the encrypted native vault where supported.', keywords: 'security trakt metadata credentials token', route: '/settings/privacy' },
  { id: 'troubleshooting', title: 'Troubleshooting', section: 'Data and privacy', summary: 'Review exactly what the diagnostic report contains before you download it. It excludes source addresses, credentials and viewing history.', keywords: 'error offline recovery diagnostics report', route: '/settings/data?highlight=set-diagnostic-report' },
  { id: 'source-recovery', title: 'Recover a source connection', section: 'Data and privacy', summary: 'Open the failing source to see its latest error. Check that its original address or file is reachable, then use the refresh action for that source. Existing listings are not proof that a refresh succeeded.', keywords: 'playlist connection timed out unavailable retry refresh m3u xmltv source', route: '/sources' },
  { id: 'whats-new', title: 'What’s New and version history', section: 'Discover', summary: 'Review bundled release notes offline and see which features are new to this profile.', keywords: 'release notes updates versions', action: 'whats-new' },
  { id: 'restore-guidance-tour', title: 'Guided tour: Restore guidance', section: 'Data and privacy', summary: 'Find the backup controls and learn what to review before importing. The tour does not open files or make changes.', keywords: 'walkthrough restore inspection data review setup recovery', action: 'tour', tourId: 'restore-guidance' },
  { id: 'first-run-quick-tour', title: 'Guided tour: Quick orientation', section: 'Discover', summary: 'Learn where Home and Help are in two steps, without opening content.', keywords: 'quick orientation brief first run help home', action: 'tour', tourId: 'first-run-quick' },
  { id: 'first-run-tour', title: 'Guided tour: Your Kinora', section: 'Discover', summary: 'See Home and Search, then visit the media areas you selected during setup.', keywords: 'walkthrough home search navigation guided tour', action: 'tour', tourId: 'first-run' },
  { id: 'tours', title: 'Guided tour: getting started', section: 'Discover', summary: 'Follow highlighted controls through Sources, the real add-source flow, and Appearance.', keywords: 'walkthrough learn guided tour', action: 'tour', tourId: 'getting-started' },
  { id: 'tour-library', title: 'Guided tour: Library', section: 'Discover', summary: 'Find your Watchlist and Favourites without adding or removing titles.', keywords: 'walkthrough saved watchlist favourites library', action: 'tour', tourId: 'library-basics' },
  { id: 'tour-live-tv', title: 'Guided tour: Live TV', section: 'Discover', summary: 'Use the highlighted channel filter and open a channel from the guide.', keywords: 'walkthrough learn guided tour channels guide', action: 'tour', tourId: 'live-tv' },
]

const normalizeHelpSearch = (text: string) => text.toLowerCase().replace(/[’']/g, '')

export function searchHelpArticles(query: string, articles: HelpArticle[] = HELP_ARTICLES): HelpArticle[] {
  const terms = normalizeHelpSearch(query).trim().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return articles
  return articles.filter((article) => {
    const haystack = normalizeHelpSearch(`${article.title} ${article.section} ${article.summary} ${article.keywords}`)
    return terms.every((term) => haystack.includes(term))
  })
}
