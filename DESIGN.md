# Kinora design direction

Source of truth: the owner's v0.6.2 Kinora Spatial Glass brief. Keep the established Kinora identity,
routes and purpose-built screen layouts. Use translucent, theme-derived materials on navigation,
floating controls and overlays; keep dense content surfaces calm and readable.

Dial: ENERGY 2 / RHYTHM 1 / MOTION 1

## Shell

- Fixed left sidebar (232px): logo, icon + label items, active item as a red wash strongest at the
  leading edge, status line at the bottom. Collapses to a 76px icon rail at 1100px and to a slide-out
  drawer (menu button in the page header) at 760px.
- Each screen has its own header: title and sub-tabs on the left; search pill, reminders bell and clock
  on the right. On Home and detail pages the header floats over the hero image.
- The mockup's "Guide (EPG)" sidebar item is deliberately omitted: the guide lives inside Live TV as
  its "TV Guide" tab, per the owner's brief.

## Colour, themes and type

- Six concrete themes on layered tokens (`src/styles/global.css`): Dark, Midnight, Dim, Slate, OLED
  and Light. System is a requested mode that resolves to Dark or Light from the current OS scheme.
  The central `src/lib/theme.ts` resolver derives environment, interactive, status and cinema roles;
  reduced-transparency preferences and runtimes without backdrop blur use solid surfaces.
- Accent is user-chosen (Red, Orange, Amber, Green, Teal, Cyan, Blue, Violet, Pink or Custom).
  `src/lib/theme.ts` uses OKLCH to derive a companion accent and supporting palette, and adjusts
  accent text for 4.5:1 contrast against the resolved secondary surface. The resolver tests cover
  every theme and curated accent, plus extreme custom values; this is not a full WCAG claim.
- Appearance controls include Minimal, Balanced, Immersive and Custom accent distribution, intensity,
  an optional secondary accent and environmental tint. These preferences use the existing profile-
  scoped settings record. Curated presets set a concrete mode and coherent accent configuration.
- Broadcast and semantic status colors remain independent of the accent. Artwork overlays, the player
  and live preview keep dark contextual tokens (`.force-dark`, `.card-media`) in every theme so text
  over imagery stays readable. Player portals receive explicit cinema context where needed.
- Density (Compact, Comfortable, Spacious) drives gutters, card gaps, section spacing and guide row
  height. Appearance settings live in Settings > Appearance and persist per profile in localStorage.
- One typeface, Hanken Grotesk, bold for titles; small uppercase only for the hero kicker and badges.

## Components

- Glass material roles resolve through existing theme surfaces: `--glass-ambient` for the canvas,
  `--glass-structural` for the sidebar, `--glass-floating` for menus and tooltips,
  `--glass-interactive` for controls, `--glass-modal` for dialogs, `--glass-dense` for information
  surfaces, and `--glass-cinema` for artwork scrims. `--glass-optical` shares the raised material;
  `--glass-fallback` and reduced-transparency rules use solid theme surfaces. Content cards and
  artwork stay unblurred to protect legibility and scrolling performance.
- Blur strengths are assigned by role in `src/styles/global.css`: structural, floating, interactive,
  modal, scrim and cinema variants. Reduced transparency, forced colors and browsers without backdrop
  filters resolve them to zero blur.

- Cards: 8px corners, hairline border. Hover lifts with a neutral edge; keyboard focus is an offset
  accent ring; selected (e.g. the channel you are watching) is an accent border plus a "Watching" badge.
- Home rows differ by content: Continue Watching (4 wide cards, progress, play affordance), On Now
  (6 live cards, LIVE badge, programme progress, next slot), New Movies (7 posters), Series (4 wide
  cards, caption below), Your Channels (chips) and Your Library (shortcuts).
- Posters are clean 2:3 art with a caption block. Certificates replace star ratings (no rating data).
- Sources: card rows with icon tile, name, "Last checked", status pill. Add Source is a full page with
  the Discover, Validate, Add stepper and a full-width "Scan & Validate" button.
- Settings: list of category cards with chevrons on roomy screens; compact layouts keep category search and use a single touch-size section picker. Each category opens its own page of grouped rows.
- Player Control Centre: the 11 root areas use compact status tiles so they scan as a set; narrower drawers keep overflow inside the control panel.
- Player touch and short-landscape layouts keep transport, header and dock controls at a 44px minimum target while preserving the single dock and its compact grouping.
- Live TV: full-width guide; date, Now and hours-visible controls in the header as plain text; channel
  category filter in the guide's "Channels" corner; the player docks from the "Now Playing" pill;
  programme details open in a side sheet.
- Anything that is sample data or waits on a future service carries a `demo-note` or `pending-tag`.

## Motion

Hover and focus transitions (150ms), artwork fade-in on load, dialog and sheet entrances, and the
loading shimmer that stops once an image arrives. No autoplay or decorative looping animation. The
guided tour target may use a restrained pulse until the user advances, pauses or ends the tour.
"Reduce motion" and the OS setting both switch transitions off.
