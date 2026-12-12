# Media acquisition: one guided design from location to usable library

Design scope: Continue Player Redesign C05 (original #270), source lines 134–166 and 740–769. Source snapshot SHA256 `1313a4f18e4751b085cdf26a8117df6af7b1040dfde643490ab1cb3f04af07fd`. Existing behavior classified against v0.6.2 cloud v261 `2635462c4dfb4023a7a927ceba4560ab7c08f567`. This is the acquisition design and handoff, not evidence that its proposed adapters, permissions, unified review, or native behaviors shipped.

## 1. Start with where it lives

The primary action is **Add media**. In Setup, keep a visible **Back to setup** checkpoint. In Library or Sources, the same entry returns to the exact invoking route/tab and control. Keep the current Kinora shell; open a task page or narrow top-layer step at mobile, not a permanent sidebar extension. Desktop design uses a single content rail with existing Heading and Button roles, aligned under the page title, and an optional disclosure inside the rail. No launch asks for a hardware scan, external account or credentials before the user chooses a location.

```text
Add media                                      1 of 4 · Location
Where is it stored?
[ On this device ]  [ A shared drive or server ]  [ A feed or catalogue ]
  Files or folders    Mounted storage / existing       TV channels/guide, podcasts,
                      media server                     books, or other publisher feeds
Previous libraries or an existing Kinora backup ›
                         [Cancel / Back to setup] [Continue]
```

Use visible task labels and familiar icons, with protocols introduced contextually only after choosing location. At 1440 the three choices can sit in one equal-width group; on phone stack them with text, preserve focus/order, make touch actions 44px, and put Continue after the chosen content instead of obscuring it over the existing persistent player. At TV keep the same left-to-right or top-to-bottom reading order, native focus ring and real Back; do not claim physical D-pad. Only the currently available location actions appear as operational. A modern share card is never itself evidence of a native location.

## 2. Choose media, locations and safe scan settings

```text
Add videos from your device                   2 of 4 · Select
Library name  [ Family videos                               ]
Media         [ Auto, where supported › | Choose type ›      ]
Locations     [ Home / Videos            Available  Remove  ]
              [ USB drive / Family       Not mounted  Remove ]
              [+ Choose files or a folder]   [Check again]
Scan settings [ Read sidecar art ›] [Metadata: Local only ›]
                                               [Back] [Review selection]
```

Render a readable path inside the owner's own form, not in an analytics label, export for unrelated prompts, or shared diagnostics. Browser cannot grant arbitrary paths: show **Use the desktop app to connect this folder** with Back; actual individual Book file chooser is a separate supported route. Canceling the real OS picker is a normal return, not failure; an inaccessible/missing mount stays in draft with **Check again** and a manual path option where the desktop supports it. Choose one or more already readable OS-mounted locations where applicable without suggesting built-in network discovery. Use editable unique display name but not as data identity. Never move, rename, erase or migrate original files here. Shared mount access requires user-approved OS credentials; a browse result is never permission to traverse additional shares.

Proposed unified multi-location grouping should display each selected folder as a separate chip/row and revalidate each safely, then retain valid rows after one denied mount. Land one library after explicit Save. Existing native UI connects one named folder at a time; it is valid to connect several separately, but that is not evidence of this grouped control. Media type choices backed by native folder scanner are Films, TV Series and Music (explicit PCM WAV/FLAC where listed). The wider design classification lists movie, TV episode, music, book, audiobook, podcast, photo, personal video and documentary only where a particular source supports it, disables or calmly explains unsupported combinations, and exposes Manual Review when Auto is not exact. One source instance may contribute multiple supported media; a library category is a view, not another copied provider instance.

Metadata defaults are **Prefer information in my files**, art/sidecar scoped to the owner-selected location. Optional enabled metadata opens a compact disclosure with what fields are sent, provider permissions, and an existing Settings link; no calls on entering/previewing this design. Private path and tokens stay in existing approved stores; publishing links, unavailable external catalogues, rights and terms are not inferred. With feeds/server use adapter-supported fields only; credentials only after the user picked a known adapter, never echoed in summaries or logs.

## 3. Review matches and conflicts before committing

```text
Review identified items                       3 of 4 · Review
62 ready  ·  2 exact duplicates  ·  3 need review  ·  1 inaccessible
Selected item                  Source / type        Why                  Action
The Crossing (1968)            Film / Local         Exact same file       Keep existing
The Crossing (2015)            Film / Server        Same title only       Keep distinct
S2 / E1 : exact source         TV / Local           Unmatched series      Match manually
Untitled family video          Local video          Cannot infer title    Keep as local
Details for one conflict › · no files get moved or deleted
                   [Back: keep draft] [Save reviewed items] [Leave unresolved]
```

Row order stable per disposable scan; use semantic heading/status, buttons not color-only, compact row action menu (without secondary-action wrapping into a different item), actual item/type plus secondary source and reason. At 390 collapse to stacked label/value rows with reason next to the action. At desktop keep an inline auxiliary detail disclosure inside the scroll container; closed state has no reserved ghost column. Preview and preparation totals specify what is counted: exact source-qualified identity or known byte hash can be an automatic skip, same display name is only a suggestion, and two different editions/years, overlapping locations or same remote bare IDs never silently merge. Keep both or review an existing duplicate using actual evidence, not inferred rights. Apply only chosen non-destructive catalogue changes. Unmatched retains safe local title+kind if known; queue manual item/series/episode association with one confirmed selection, leave unresolved without ingesting protected metadata or silently replaying a failed import. List denied/unsupported/offline separately; permit retry targeted at the eligible row. Only EPG channel mapping currently provides existing manual association for that input, not general media matching; the unified duplicate/unmatched experience above is **proposed**, not on by default.

## 4. Save, show truthful results, and resume

```text
My living-room library                        4 of 4 · Results
58 titles added · 4 already present · 2 need review · 1 folder offline
No video playback was tested. Source last checked: <actual operation time>
[Open Library] [Review remaining]     [Return to setup]
Change or disconnect later from the connected source in Sources.
```

The result follows the real operation: a saved connection alone is not a catalogue scan; a completed empty scan differs from never tried, failed and partial; a configured provider is not playback; a guide is programme data; and a discovered book does not become owned until eligible acquisition and persistence. Distinguish Cancel, Pause/defer optional work, retry after failure and finish on this profile. A Save acknowledgement remains pending until the existing authority accepts it, stale results from an earlier session/profile do not mark a newer operation complete, and an error preserves previous index and user selections. Setup uses its already owned readiness record, not a status invented by this flow. Use links to the appropriate content view and return to exact named step with focus restored; don't silently switch profiles or open a stream. Show connected source health with last successful check only when known, limited diagnostics with hidden secrets; management/disconnect belongs to existing Sources or explicitly linked owning view.

## Entry-to-capability handoff

“Exists” below means code/previous bounded receipts, not certification. Entry returns to the same production flow wherever possible. “Native” means an installed desktop path is required and must receive its own fixture; it is not browser-reachable by pretending to have OS permissions.

| User input | Reuse current supported path and honest scope | Proposed only / unavailable / next actual proof |
|---|---|---|
| Individual file | Books / Open a local book reads actual EPUB/PDF/TXT/Markdown/HTML and supported image-only CBZ with stable profile-aware shelf and existing parser. Existing playlist or guide file imports reuse Sources. | Unified video/music/audiobook/photo file chooser, inherited thumbnails and unified review only where the existing consumer can expose them; not a general arbitrary-file ingestion promise. |
| Local folder, external drive, several locations | Library / Local Media uses existing native picker/manual accessible path, named single folder per connection, actual scan for Films/Series/PCM WAV and FLAC Music. Setup Films links to this flow; multiple separate connecting actions are not one group. | Combined one-library group of folders, native volume discovery/permission, selected multi-type mixed scanner, and lossless review require explicit adapter/model changes. External drive only through authorized mounted path today. |
| NAS or network share | Where user mounts the share into an accessible OS path, the ordinary Local Media folder interaction can be the task path; no signed proof of each filesystem/mount platform. Media server route is a separate choice. | SMB/NFS/network share discovery, saved remote share credentials and offline queue of mounts are proposed/require real native permit. Header cast capability is a different action, not a NAS library source. |
| Media server | Sources / Add server owns existing Jellyfin/Plex/Emby paths; enabled movies/series libraries eligible. Distinguish unsupported/music-only, disabled, none, two-library partial and valid zero. Keep prior indexed results on failure and indicate what was not fetched. | No universal music/podcast, photo, or NAS filesystem acquisition from a video-server label. Need owned native mixed libraries fixture and real retention/retry tests; no live provider or authenticated claim from this design. |
| TV provider / channel playlist / guide | Sources / Add Source accepts supported M3U/M3U8 or XMLTV input/file and configured supported provider forms (Xtream/Stalker as applicable). Check validated catalogue vs eligible channel action; guide alignment lists missing/unknown, user can map an exact channel. | A network request deemed reachable does not prove decoding; no provider account, unpaid access, or official data use claimed. Unmatched film/book review is not covered by EPG manual mapping. |
| Direct media URL | Existing Sources configured direct resource review separates connection configuration from validated lesson or playable specific record; current adapter capabilities vary and route verifies the actual selection. | Universal URL-to-library type discovery, automatic rights inference, playback preflight and mixed crawling are not implied by a reachable string. Never fetch arbitrary routes in a background design flow. |
| Podcast feed / other publisher feed | Podcasts or existing connected feed handoff adopts current RSS/Atom, profile-owned show/episodes and supported news/sports publisher content. Valid empty/failed/source directory are distinct from episodes/articles. | Universal feed classification by provider name, third-party private feeds and offline ownership/retention require separate authorizations and tests. Podcast/show directories do not go into current library. |
| Book catalogue | Books / OPDS guarded browse; exact profile acquisition only when suitable public full-book links and supported formats, native catalogue fetch; Books cache/progress profile-owned, OPDS configuration currently device-wide. | Authenticated OPDS, paid/borrowed/sample as full books, unified OPDS configuration ownership change and every format/device are not claimed. Separate catalogue addition from per-profile reading. |
| Existing library/backup & other media | A real Kinora backup uses existing explicit review/restore, distinct from media import; current actual plain-backup tests preserve source-private data. For any currently supported individual speciality item, present entry only after exact item capability succeeds. | Bookshelf import is not general library migration. Cross-app library/cross-profile import, artist/author reconciliation, generic photos/home video/documentary/audio-work classification and outputs require dedicated product/backend scope; this design shows how unsupported is described until then. |

## Implementation dependencies and case gate

Use the existing unique source instance, canonical media ref and active profile roles; don't fork original source configuration, duplicate active credentials, bypass safety gates or let a newer session inherit an old task. Reuse Library Local Media, Sources, Books, Podcasts and Setup continuation contracts. Kept explicit at exact source: `src/screens/LocalMediaTab.tsx` `f3b852160e8e1c5fc5ddb870c485dbe6570ac8c7`; `Sources.tsx` `30f3f523688e772a9b9f9edcce2919dfe9610f27`; `BooksScreen.tsx` `55c3b450e98b90a8b852e2022ff6ff515c727f51`; `mediaServer/manager.ts` `f467fe97155a258bbd985356b3d8d1d7bb454a7d`; `opdsCatalogs.ts` `c0f7a6b54d720ae1ba0f2b0d3213c8f6e99a60c0`. See existing Onboarding Restoration Handover and literal #239/#240/#242/#245/#255 for separate adapters/device work.

Minimum later implementation proof: fresh disposable profile at narrow and desktop with real authorised fixture app; Add media → actual chooser or supported source → valid ready + duplicate same bytes + same title distinct identity + unmatched + unsupported format + temporarily denied location → explicit commit → visible correct per-family results and owner ability to retry. Independently verify current affected index/bytes survive Cancel, Save refusal, retry/late result, a sibling profile and restart. In TV proof verify correct focus and capability authority; in desktop verify actual folder/media permissions. This case gate is not an assertion that a single combined workflow exists.

**Completion being requested by C05:** an owner-reviewable acquisition design, visual hierarchy with desktop/phone/TV behavior, supported/proposed map, separate dependencies and duplicate/unmatched/result flow. That deliverable is supplied here. Implemented acquisition branches and native/provider verification remain in their explicit original rows and cannot be marked complete from this design.
