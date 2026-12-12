# Package 04 design: Sources and Artwork Manager

Design scope: Continue Player Redesign C23 (original #235), lines 1254–1288, source snapshot SHA256 `1313a4f18e4751b085cdf26a8117df6af7b1040dfde643490ab1cb3f04af07fd`. Current behavior inspected against KinoraTV v0.6.2 cloud v266 `375beff7629d615136a4a6788e6c8aee62648f56`. This completes the preparation of a remediation direction, not a production rollout, new integration, automated artwork download, provider verification or release acceptance. C22 covers personal Library composition separately.

## 1. Connected sources first

Keep the existing route and its four jobs:

| Surface | Object and first action | What it does not mean |
| --- | --- | --- |
| Active Sources | A configured instance or attached file/feed, with meaningful **Open details**. The empty state has one **Add source** primary action. | Saved connection details are not proof of present connectivity, active playback, authorization or current indexing. |
| My Sources | Active profile's saved directory/resource shortcuts, with their saved and enabled state. | A bookmark is not an installed connector or a media catalogue. |
| Discovery | Search and inspect provider definitions, declared scope, rights and actual connection path when available. | Static catalogue prose is not a recent Kinora verification or a quality promise. Link-only entries never become Active automatically. |
| Technical & EPG | User-invoked operational and artwork diagnostics, containing run scope, observed counts and safe recent result. | Counts describe what was measured; they do not substitute for a resolved title, a source test or available rights. |

```text
Sources                                     [Add source, when populated]
Active Sources | My Sources | Discovery | Technical & EPG
Connected source             Last successful check       Observed scope
[Living room tuner]          Today, 10:31               Guide · 2 matched channels
[Books feed]                 Not checked                Saved only · Count unavailable
[Music folder]               Earlier scan               Local · 37 entries retained
                                   [Open details]       [More actions]
```

These are illustrative fake labels and counts, not current results. Source details open the exact instance, show its display name, kind, supported operations, last successful check and originating authority, then one appropriate action. At desktop reserve no permanent side strip: put details in a contextual drawer or route that keeps the source list available on close. At phone use one vertical details flow, not a clipped secondary dashboard. Keep 44 px controls where applicable, standard registered material, text labels and visible focus. Return focus to the caller or a nearby surviving row after removal; do not change tabs or reload playback to update status. Setup and Library use the same Add Source/location flow, preserve their calling route and step through cancel/recovery, and never seek credentials before a user selects the appropriate type and explicitly proceeds.

## 2. Treat connection, content and identity as separate

| State | Show | Next action |
| --- | --- | --- |
| Saved, disabled, permission needed | Name and capability; no active/connected badge. Distinguish intentional disable from source refusing access. | Review configuration; enable intentionally; connect/sign in only if the adapter supports it and the user asks. |
| Checking / indexing | The specific operation and target with a quiet pending indication. Keep previous confirmed results identified as earlier. | Cancel only when supported; avoid two overlapping refreshes. |
| Responded / indexed | Source-reported capability vs what Kinora actually checked, when, and measured items for that check. Confirmed zero is a value, not a failure. | Open supported catalogue; inspect the check receipt. |
| Unavailable / partial / stale | Distinguish unavailable from verified empty, fresh incomplete from retained earlier results. Never fill unknown metrics with demo or historical constants. | Retry narrow operation, reconnect, correct mapping, or open existing content if it remains available. |
| Removed / interrupted write | Say whether the connection and reference changed. Don't remove local files or implied unrelated title metadata. Cancel writes nothing. | Undo safe removal if the underlying state supports it, otherwise return the user to exact relevant action. |

Diagnostics display safe host/adapter label, operation, observed result, time and count provenance. User-configured URLs with tokens, full file paths, auth headers, secrets and private export records stay outside diagnostics and discovery. Attribute provider-reported facts without assigning rights; a work's declared availability and its current accessibility are separate. This respects KUI-AUD-007 without broadening probes. Empty Active shows the contextual action only; populated header action stays discoverable, addressing KUI-AUD-012 without removing Add Source from the app.

## 3. Resolve artwork against a known target and role

Keep durable overrides in **Library → Artwork**, and reach per-source artwork coverage via a link in Source Details/Technical. A configurable provider belongs in **Settings → Metadata**; Settings changes are explicit, not automatic when someone opens Library. Don't create a second override store, provider form or implicit enrichment job in diagnostics.

```text
Artwork                [Target type] [Find by title or exact ID]
Needs attention        Missing | Failed | Ambiguous
Title + year           Source and scope        Missing · Movie poster
                       [Inspect target]       [Assign image]
Your overrides         Target and role         [Replace] [Restore Auto]
```

- Clear job-specific states: **Missing** (no eligible candidate), **Unavailable** (no authoritative target/current result), **Retry available** (attempt failed), **Match required** (multiple credible target candidates), **Custom** (an exact saved override) and **Resolved** (role-correct actual candidate with provenance; don't equate URL receipt with visual decode). A failed retry retains the last valid image if exact identity and provenance remain valid.
- Per-target inspection shows title, release year/season/episode where relevant, media kind, identity/source label, role and expected shape. Compare 2:3 title posters, 16:9 episode stills and proportional channel marks. Show where a particular candidate came from and why rejected. Use approved fallback for a missing image rather than assigning series art as an episode still or inventing output. If a matching provider is disabled, keep that constraint visible.
- A manual match or image assignment requires the actual existing target and desired role, file validation, confirmation and preview. Two similarly titled editions are independently selectable. Replace keeps the exact target/role; failed storage must keep previous saved image. Restore Auto only removes the override and exposes what automatic selection can actually show. Keep focus in the action result, or return it to the originating card after cancel; don't count an image selected in a file chooser as saved or verified.
- The current override store uses local device/origin storage keyed by content ID. Do not claim new per-profile ownership; the production implementation must establish actual scope before promising privacy or export behavior. Views should not send credentials or anonymous viewing history to metadata services or export private URL details.

## 4. Implementation boundary and acceptance handoff

[Sources](../../../src/screens/Sources.tsx) already owns Active/My Sources/Discovery/Technical and the toolbar. [Technical & EPG](../../../src/screens/SourcesTechnicalTab.tsx) already has diagnostics and overview/failed/ambiguous states, but navigation is not evidence that counts, checks or matches are correct. [Artwork Library](../../../src/screens/ArtworkLibraryScreen.tsx) already lists and targets custom artwork, Replace and Restore Auto; the exact [resolver](../../../src/lib/artworkResolver.ts) has provenance and role contracts, but these are not proof that every consuming route uses them. [Artwork history proof](../../release/v0.6.2-artwork-identity.md) is a narrow demo fixture, not installed/live coverage. [Media acquisition](MEDIA-ACQUISITION-DESIGN.md) defines reusable Setup checkpoints, not real provider permissions.

| Finding | Direction to hand off | Later product verification |
| --- | --- | --- |
| KUI-AUD-007 | Separate static directory provenance, user setup and measured capabilities. | Authored failed/pending/confirmed zero/positive sources, unopened deep link, actual operation timestamps and no external activity from display alone. |
| KUI-AUD-012 | Keep one prominent empty action with complete route, then use header affordance when populated. | Real empty/populated and restore-focus/back across Setup, Settings and Sources. |
| KUI-AUD-014 | Keep aggregate artwork diagnostics subordinate to ownership; don't push charts into Overview above personal content. KUI-AUD-014 Library semantics are covered by C22. | Use symptoms and recorded counts with a visible denominator; verify after connecting/disconnecting, on phone and forced colours, and with unresolved counts. |
| Artwork lifecycle | Reuse the current resolver and override pipeline. Distinguish target matching from image decoding. | Authored same-title pair, uploaded real fixture art, role mismatch, failed decode, retry, and Restore Auto. Prove native installed and licensed provider routes only with separately authorized access. |

This handoff does not change the approved shell, bypass source guards, assert provider rights or replace product requirements in S05, S12 or the cross-app artwork matrix.
