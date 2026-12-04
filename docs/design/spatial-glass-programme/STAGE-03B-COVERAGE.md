# Stage 03B Visual Coverage Register

Archive screenshot paths are relative to the ZIP root and begin with `visual/`.

Capture set: local production previews built from the Stage 03B worktree at `2351ef08dffecc8b264cec9e2be222a4116ec732` and detached baseline worktree at `a8b7985a628a1c5e8f94e0172deaddc9576f3d31` on 2026-12-04. Both were captured at 1440x900 against the same isolated fictional demo library. The before build retained original dark/red defaults; the after build used the new Spatial Glass defaults. Every screen-file family has a matched direct route screenshot, and both route contact sheets were reviewed for empty, loading, broken or obviously misrouted renders. A direct route capture does not mean the component's interaction states were exhaustively audited. Previous-stage captures are not counted here.

## Screen files

| Screen file | Primary production route or state | Stage 03B coverage |
|---|---|---|
| `ArchivesScreen.tsx` | `/archives` | Direct route capture: `visual/after/route-sweep/01-archives.png` |
| `ArtworkLibraryScreen.tsx` | `/artwork`, `/manage/artwork` | Direct `/artwork`: `visual/after/route-sweep/02-artwork.png`; alias not captured |
| `AudiobooksScreen.tsx` | `/audiobooks` | Direct route capture: `visual/after/route-sweep/03-audiobooks.png` |
| `BooksScreen.tsx` | `/books` | Direct route capture: `visual/after/route-sweep/04-books.png` |
| `CultureScreen.tsx` | `/culture` | Direct route capture: `visual/after/route-sweep/05-culture.png` |
| `DiscoverScreen.tsx` | `/discover`, `/genres` | Direct `/discover`: `visual/after/route-sweep/06-discover.png`; genre index alias not captured |
| `DocumentariesScreen.tsx` | `/documentaries` | Direct route capture: `visual/after/route-sweep/07-documentaries.png` |
| `EducationScreen.tsx` | `/education` | Direct route capture: `visual/after/route-sweep/08-education.png` |
| `GamingScreen.tsx` | `/gaming` | Direct route capture: `visual/after/route-sweep/09-gaming.png` |
| `GenreBrowseScreen.tsx` | `/genres/:genreId`, `/genres/:genreId/:subgenreId` | Direct `/genres`: `visual/after/route-sweep/10-genres.png`; subgenre not captured |
| `Home.tsx` | `/` | Direct route capture `visual/after/route-sweep/11-home.png`; focused Spatial and Classic at 1440x900, Spatial at 375x812, expanded and collapsed sidebar states |
| `LanguageScreen.tsx` | `/language` | Direct route capture: `visual/after/route-sweep/12-language.png` |
| `Library.tsx` | `/library` | Direct route capture: `visual/after/route-sweep/13-library.png` |
| `LiveTV.tsx` | `/live`, `/live?view=channels`, `/live?tab=catchup` | Direct `/live` guide: `visual/after/route-sweep/14-live-tv.png`; focused guide at `visual/focused/coverage/08-live-tv-guide-spatial.png`; channels and catch-up not captured |
| `LocalMediaTab.tsx` | Settings local media category | Direct `/settings/storage`: `visual/after/route-sweep/15-local-media.png` |
| `MovieDetail.tsx` | `/movies/:id` | Direct `/movies/harbour-lights`: `visual/after/route-sweep/16-movie-detail.png`; focused Low Orbit at `visual/focused/coverage/10-movie-detail-low-orbit-spatial.png` |
| `Movies.tsx` | `/movies` | Direct `/movies`: `visual/after/route-sweep/17-movies.png`; focused browse at `visual/focused/coverage/10-movies-browse-spatial.png` |
| `MusicScreen.tsx` | `/music` | Direct route capture: `visual/after/route-sweep/18-music.png` |
| `NatureScienceScreen.tsx` | `/nature-science` | Direct route capture: `visual/after/route-sweep/19-nature-science.png` |
| `NewsScreen.tsx` | `/news` | Direct route capture `visual/after/route-sweep/20-news.png`; focused TV Box Mode with remote-hint measurement at `visual/focused/after/05-news-tv-remote-hint.png` |
| `Player.tsx` | `/watch/:ref` | Direct request route: `visual/after/route-sweep/21-player-request.png`; no stream or active playback was started |
| `PodcastsScreen.tsx` | `/podcasts` | Direct route capture: `visual/after/route-sweep/22-podcasts.png` |
| `RadioScreen.tsx` | `/radio` | Direct route capture: `visual/after/route-sweep/23-radio.png` |
| `Recordings.tsx` | `/recordings` | Direct route capture: `visual/after/route-sweep/24-recordings.png` |
| `Search.tsx` | `/search` | Direct route capture: `visual/after/route-sweep/25-search.png` |
| `SeriesBrowse.tsx` | `/series`, `/tv-shows` | Direct `/series`: `visual/after/route-sweep/26-series-browse.png`; focused browse at `visual/focused/coverage/10-series-browse-spatial.png`; alias not captured |
| `SeriesDetail.tsx` | `/series/:id`, `/tv-shows/:id` and episode paths | Direct `/series/fathom`: `visual/after/route-sweep/27-series-detail.png`; focused The Ninth Ward at `visual/focused/coverage/11-series-detail-ninth-ward-spatial.png`; playback not started |
| `Settings.tsx` | `/settings/appearance` | Direct route capture `visual/after/route-sweep/28-settings.png`; focused Spatial and Classic at 1440x900; preset application and preferences checked |
| `Setup.tsx` | `/setup` | Direct route capture: `visual/after/route-sweep/29-setup.png` |
| `Sources.tsx` | `/sources`, `/sources/add` | Direct `/sources`: `visual/after/route-sweep/30-sources.png`; add-source route not captured |
| `SourcesMasterDiscovery.tsx` | Sources discovery tab | Direct `/sources?tab=discovery`: `visual/after/route-sweep/31-source-discovery.png` |
| `SourcesPersonalTab.tsx` | Sources personal tab | Direct `/sources?tab=personal`: `visual/after/route-sweep/32-source-personal.png` |
| `SourcesTechnicalTab.tsx` | Sources technical tab | Direct `/sources?tab=technical`: `visual/after/route-sweep/33-source-technical.png` |
| `SportsScreen.tsx` | `/sports` | Direct route capture: `visual/after/route-sweep/34-sports.png` |
| `ViewingHabitsTab.tsx` | Settings or Library conditional tab | Direct `/settings/library`: `visual/after/route-sweep/35-viewing-habits.png` |

## Shared and conditional surfaces

| Surface | Stage 03B coverage |
|---|---|
| Expanded sidebar and header | Direct in Home at 1440x900 in Spatial and Classic |
| Collapsed sidebar | Direct in Home at 1440x900 in Spatial |
| Card context menu | Direct in Spatial and Kinora Classic; opened from a production media card and inspected after the placement correction |
| Command palette | Direct in Kinora Classic at 1440x900 |
| News remote hint | Direct in TV Box Mode at 1440x900; measured search bottom at y=843.61 and remote hint top at y=852 |
| Dialog, dropdown, popover, drawer, sheet, notification and player overlays | Not captured as a complete set |
| Video and active audio playback | Not exercised |
| Native Tauri and Android UI | Not captured |
| Forced colours, increased contrast, reduced transparency, large text and assistive technology | Not audited in this run |
| Physical TV remote, gamepad and touch hardware | Not available for this run |

## Limits

All 35 screen-file families have matched before-and-after route screenshots in the production previews; the contact sheets were visually triaged. Eight high-priority families and shared surfaces also have larger focused captures. This is a route capture sweep, not an exhaustive interaction-state audit. Aliases, deep routes, dialogs, dropdowns, popovers, playback continuity, TV hardware and accessibility states remain explicitly limited or not captured. The original independent reviewer's unavailable 66 finding files remain unclassified. See `UI-INVENTORY.md`, `UI-STATE-CHECKLIST.json` and the Stage 00-03 reports for historical inventories and their own evidence scope.
