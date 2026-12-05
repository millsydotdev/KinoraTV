# Information architecture audit

**Audit date:** 2026-12-05
**Scope:** What each captured screen tells the user, what it withholds, and how actions and statuses are grouped. This report records visual/information findings only; no behavior or source was changed.

## Summary

Kinora exposes a large catalogue of routes and settings through a persistent sidebar and page-specific controls. This is discoverable at a high level, but repeated navigation, action rows and status pills create competition within some screens. The dominant information issue is not lack of data: it is provenance and capability clarity. Synthetic watched state, play affordances without a playable source, “LIVE” badges on scheduled content, and a sample storage figure can all be read as real system or playback state.

The Guide has meaningful time and channel context, and the recording empty state explains its limitation. In contrast, resource cards compress source name, type, access state, provider claims and actions into similarly weighted footers. Settings has a long peer list and form rows, making it hard to know where a user should begin. The Library puts many metrics and tabs ahead of contextual explanation. Progressive disclosure should reduce the amount shown at once while preserving useful source, playback, classification, accessibility, progress and capability data.

## Information model concerns

### 1. Sample state is not locally explicit enough

The series detail page displays watched episode count and progress (`src/screens/SeriesDetail.tsx`, progress near lines 327-335). The episode dialog in SG-43 displays both a “Watched” state and “Watch Now”. The sample disclosure says title and episode details are illustrative, but not that watch history is simulated. The Home context menu in SG-42 offers “Watch Now” for the sample card. The older `REPOSITORY-WIDE-DESIGN-AUDIT.md` tracks this family as KUI-AUD-001/002. Keep those IDs and widen their audit references; do not rewrite or silently close them.

**User consequence:** Users can mistake seeded progress for their own history and interpret a demo action as a real playable source.

**Direction:** Label sample progress at the point of display. Distinguish “open sample player” from playable “Watch/Resume”. Derive primary action from actual source availability and current playback state. Show source unavailable separately from unverified source.

### 2. Live, on-air, tuned and playing are close in language

SG-40’s Home companion panel presents “LIVE” on a channel art card and “ON AIR” on the programme row. The channel may be a live service and the programme may be on the published schedule, but neither necessarily means a stream is playing. The screenshot does not prove a logic bug; it does expose a label distinction risk. The Guide similarly uses “Live” within fixture programme titles. The player has a more nuanced status vocabulary in source, but the hierarchy across browse surfaces does not teach the distinction.

**Direction:** Keep channel capability, current scheduled programme, currently tuned channel, actual media playback, and timeshift/delay as separate states. Use one compact label per state. Do not infer playing from a programme being current.

### 3. Storage metric lacks clear provenance in sample mode

SG-40 shows “620 GB Free” under “Local Media”. In browser preview, `src/lib/native.ts:3036` returns a fixed fallback value of 620 GiB for the storage summary. It is not measured host free space. On Home, `src/screens/Home.tsx:1281-1284` formats the value as a free-capacity label. This is a confirmed information-truth problem in the browser preview.

**Direction:** Label the preview value as sample, or display unavailable until a real native capacity result exists. Name the metric’s scope: free device disk, app storage, recording allocation or indexed media are different facts.

### 4. Resource identity and metadata flatten into one card vocabulary

On Radio, Music, Podcasts, Audiobooks, Books, Documentaries, News, Sports, Education, Culture, Gaming, Language, Nature/Science and Archives, the shared resource card creates consistency but has little room to distinguish a playable stream from a catalogue, feed, dataset, directory, book collection or API. Long provider names and descriptive claims wrap into compact card metadata. Labels such as “verified” or “non-partisan” are static catalogue copy and were not verified by this visual audit.

**Direction:** Give resource type and availability a clear first-line identity. Present provider assertions as source-reported unless Kinora has dated verification. Put less frequent provenance, technical details and diagnostics behind a deliberate details view, while keeping immediate capability and accessibility information visible.

### 5. Repeated actions dilute decision hierarchy

The Sources page exposes Add Source in both the page header and empty state. Home exposes quick navigation, hero actions, context actions and page rails. The Guide holds top-level Now, Time, Filters, Tools, Categories and category chips in nearby bands. Some density is justified by advanced TV use, but the visual hierarchy makes several actions appear equally primary.

**Direction:** Maintain one primary action per screen region. Keep contextual tools close to the object they affect, and move secondary actions into disclosure or context menus. Do not remove discoverability for keyboard or remote users.

### 6. Library is metric-heavy before it explains provenance

SG-29 gives tabs, counts, distribution, resume cards, channels and collection groups similar prominence. The data overview does not establish in the first viewport whether metrics are sample, actual local state or imported provider state. Literal chart colors mix with theme-derived colors (`src/screens/Library.tsx:289-291`).

**Direction:** Start with an explicit “your saved items” scope, distinguish local/imported/sample provenance, then reveal analytics and detailed breakdowns. Use semantic chart colors with labels and non-color encoding.

### 7. Settings has too many equally visible destinations

SG-33 to SG-35 show a long vertical Settings navigation beside a dense main form. Categories include device capabilities that may vary by platform. A flat peer list makes simple preference editing and hardware configuration appear equally urgent.

**Direction:** Group by user goal (Appearance, Playback, Devices, Sources, Privacy, Accessibility, About), disclose platform-supported controls, retain search/deep links, and expose the current capability state where device support is not guaranteed.

## Screen information audit

| Area | Useful information present | Gap / overload | Priority |
|---|---|---|---|
| Home | Featured identity, synopsis, categories, channel schedule, library counts | Sample mode is not close enough to all seeded activity/actions; storage scope appears factual | P1 |
| Search | Query affordance, recent searches, media-type groups | Empty viewport balance; provenance and availability are visually secondary | P2 |
| Guide | Date, visible time range, timezone, channels, schedule titles/times | Current scheduled broadcast vs tuned/playing needs a clear shared legend; category overflow | P2 |
| Channels | Channel identity, quality marker, programme information | LIVE label can imply actual playback; source and availability hierarchy is thin | P2 |
| Catch-up / Recordings | Empty/unavailable explanation and next action | Native capability, expiry, schedule conflicts and real storage not captured | Unverified |
| Movie / Series detail | Synopsis, credits/specs, episode structure, age classification | Source availability and sample progress are not kept adjacent to the primary action | P1 |
| Episode dialog | Art, episode metadata, synopsis, watched state, season controls | Watched plus Watch Now in sample fixture; detail hierarchy is one long panel | P1 |
| Resource families | Provider/resource name, categories, status, details/add actions | Different resource types and long provider identity collapse into generic cards | P2 |
| Library | Tabs, counts, watchlist, favorites, resume and channels | Provenance and sample status unclear; metrics compete with content | P1/P2 |
| Sources / Add Source | Input types, explicit add form, empty-state guidance | Add action repeated; validation and recovery states not captured | P2 |
| Artwork | Count/filters and management entry point | No first-screen status map for missing, matched, pending or failed art | P2 |
| Settings | Detailed preference controls and categories | Flat peer nav, dense form rows, platform capability scope not evident in captures | P2 |

## Data states that must remain distinct

Use the following meanings consistently across labels, badges, action availability, accessibility names and persistence:

| Meaning | User-facing state |
|---|---|
| A channel service is configured | Available channel/source |
| A programme is scheduled for current time | On air / scheduled now, with timezone and schedule provenance where relevant |
| User has selected a channel, but no stream is open | Tuned/selected, not playing |
| A stream request is underway | Connecting/buffering/reconnecting with truthful progress or no percentage |
| Media element is actually playing | Playing, optionally with playback time and live/timeshift state |
| A source has not been tested | Unchecked / unknown |
| A source failed validation | Offline / failed, with recovery path |
| A catalogue is illustrative | Sample content / simulated activity, adjacent to action and data |
| A capability is not available in this runtime | Unavailable here, with platform distinction |

## Evidence and source references

- Home hero and status: `src/screens/Home.tsx:178-202, 450-460, 490-515`.
- Browser storage fixture and Home formatting: `src/lib/native.ts:3036`; `src/screens/Home.tsx:1281-1284`.
- Series sample disclosure/progress: `src/screens/SeriesDetail.tsx:327-335`; `src/state/store.tsx:176-213` (seeded sample state, referenced by prior audit).
- Generic tile context actions: `src/components/Tiles.tsx:124-145`; shared menu generation: `src/components/MediaContextMenu.tsx:32-61`.
- Library chart colors: `src/screens/Library.tsx:281-292`.
- Resource card structure: `src/components/ResourceCard.tsx`; category directory captures SG-15 through SG-28.
- Guide: `src/screens/LiveTV.tsx`; screenshots SG-08, SG-44 and SG-45.

This audit does not verify external source claims or provider availability. The 30 prior open findings, 22 stage-04A observations and unreconciled historical original 66 finding count remain unchanged in the programme defect register.
