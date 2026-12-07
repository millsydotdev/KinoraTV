# Design Standard

## Product direction

Kinora's intended direction is premium modern macOS Liquid Glass-inspired craftsmanship, adapted to Kinora's identity and media workflows. It is not an imitation of Apple's window decorations and it is not generic glassmorphism. The present slate/teal dashboard appearance is not the accepted visual destination. Spatial Glass remains the first and default complete appearance. Kinora Classic remains second, retaining its black, graphite and red character. Preserve the customisation system. The exact Spatial Glass palette and environmental styling require owner visual approval; glass quality must work independently of any one accent palette. Preserve the approved mockup as a reference where it remains authoritative, while each stage changes only its assigned surfaces.

The programme should deliver configurable environmental colour, user-selected accents, global and per-surface material controls, sophisticated geometry, elegant typography, thoughtful navigation, integrated control groups, contextual menus and submenus, responsive composition, purpose-designed media interfaces, optional local voice interaction, secure external-agent access, and accessible, performant behaviour. Kinora does not require an embedded chatbot or AI provider. Stage 01 supplies the semantic colour foundation. The full Appearance Studio remains Stage 17; the Stage 01 controls must stay small and serve the current preference model.

## Color ownership

- Use semantic roles from `src/lib/theme.ts`; use compatibility aliases only when migrating a legacy consumer.
- Keep environmental surfaces, interactive accents, semantic status, official classification marks, brand artwork, media artwork, technical visualizations, and cinematic contexts distinct.
- Fixed colors require an explicit purpose. Do not recolor a logo, classification mark, independent broadcast state, or meaningful technical indicator to match the accent.
- Record literal source colors and the reason for retaining exceptions in `COLOUR-USAGE-INVENTORY.json` and `COLOUR-EXCEPTIONS.md`.
- Verify tokens after resolution in computed styles. A preference value alone does not prove that a surface uses it.

## Material and composition

- Build material hierarchy from structural, floating, interactive, dense, modal, menu, player, and cinematic roles. Check actual opacity, backdrop, edge, highlight and shadow over bright and dark media.
- Use material controls only where the surface benefits from them. Preserve fallbacks for reduced transparency and unsupported rendering.
- Design geometry, grouping, typography and navigation for the task and input mode. A blanket CSS refresh or repeated glass effect is not a redesign.
- Prefer a beautiful default environmental background and independent floating control groups integrated into the canvas. Avoid a large enclosing header rectangle and prominent outline where the controls can be grouped independently.
- Require convincing optical glass surfaces with meaningful backdrop response, controlled translucency, directional edge highlights and legibility over bright and dark media. Increasing opacity, blur, gradients, borders or corner rounding alone is not sufficient. A benchmark must improve the production appearance perceptibly, not only change computed CSS values.
- Keep media controls legible over artwork and preserve the intended dark cinematic context in every application theme.

## Evidence before judgment

- Trace each reviewed surface to its route, conditional mount, runtime and state.
- Record source commit, viewport, theme mode, resolved theme, accents, relevant preference values, computed styles, fixture provenance and screenshot hash.
- Label evidence as directly captured, representative, or not captured. Do not upgrade representative evidence into direct verification.
- Do not infer native, Android, physical-device, provider or real-stream behavior from a browser capture.
- Preserve screenshot provenance when the capture predates the source commit; compare build hashes without calling that a post-commit capture.

## Interaction, responsive and accessibility

- Check resting, hover, focus-visible, pressed, selected, disabled, expanded, loading, success and error states where applicable.
- Check keyboard, directional remote/gamepad, touch, focus restoration, dialog behavior, reduced motion, reduced transparency, forced colors, large text, safe areas, clipping, overflow, and persistent-player collisions.
- Test readable text, large text, non-text controls, actual backgrounds, and context-specific focus. Contrast samples alone do not establish WCAG compliance.
- Do not rely on color alone to communicate a functional status.
- Responsive composition, accessibility, visual verification and performance apply throughout the programme.
- Every meaningful action needs truthful, proportionate feedback. Specify applicable pending, loading, connecting, processing, genuine progress, success, failure, warning, retry, cancellation, undo, offline, unavailable capability, permission and recovery states. Do not invent progress or report success before completion; avoid unnecessary notifications.

## Asset and information truth

- Use suitable artwork, metadata and accessible text fallbacks. Trace source priority, matching, caching, refresh, failure and manual override behaviour. Never use a UI mockup as clean production media artwork.
- Use authentic official rating and brand assets only where permitted. Preserve regional classification authority and accessible text fallback. Rating asset rights remain an explicit distribution-readiness requirement.
- Identify the source and meaning of technical badges. Distinguish advertised stream format, detected media format and actual device output; unknown values stay unknown.
- Apply asset and information-truth review across Stages 04, 07, 08, 10 and 13-16. Stage 10 owns film and series artwork; Stage 16 owns shared personal artwork workflows.

## Product and repository constraints

- Keep illustrative catalogue content labelled as demonstration data.
- Do not fetch real stream URLs or guide links to create visual evidence. Use sanitized fictional fixtures and exclude private data and credentials.
- Do not enable microphone capture without an explicit user action.
- Preserve the Tauri security boundary, strict CSP, native access policy, profile isolation, playback continuity, and current-version release controls.
- Stage 01 does not authorize Stage 02 or independent acceptance.
- Do not display future voice, assistant, agent or device controls as working until the supported capability exists. Preserve explicit permission, action preview and approval boundaries.

## Stage gates

- Stage 04A establishes an owner and independently reviewed premium Liquid Glass production benchmark for the default environment, floating header groups, sidebar, buttons, selection controls, sliders, menus, badges and representative media controls. Stage 04B rolls the approved design through shared components and remains blocked until both approvals are recorded. This closeout does not authorize Stage 04A.
- Stage 05 covers every mounted context menu and nested submenu, dropdown, popover, standard and rich tooltip, dialog, drawer, bottom sheet, command palette, notification/task panel, player/voice/assistant overlay and device selector. Require anchoring, viewport collision handling, stacking ownership, keyboard/remote navigation, dismissal and focus restoration.
- Stage 06 preserves and refines the floating sidebar, and groups back/forward, search, mode, microphone, assistant, notifications, casting, device, Control Centre, profile and clock controls without crowding the header. Stage 06B owns first-run and contextual learning, including appearance, viewing mode, sources/EPG, artwork/privacy, optional remote/voice setup, feature introductions, shortcuts, progress, skip/resume and revisitable help.
- Stage 08 owns adaptive remaining-viewport guide layout, including investigation of the current fixed 144px subtraction. Account for headers, toolbars, safe areas, persistent media and remote hints. Preserve duration mapping and virtualisation, and coordinate transitions with Stages 11 and 12.
- Stages 11 and 12 cover the entire cinematic viewing experience, including playback, broadcast banner, Mini Guide, programme/channel information, Control Hub and advanced controls. Preserve playback continuity, focus and navigation through panel transitions; design each advanced interface for its purpose.
- Stage 18 owns discoverable voice; Stage 19 owns assistant/agent entry, command feedback, previews, permission, approval and activity; Stage 20 owns the global Control Centre, devices, casting, notifications, tasks and connection feedback. Stage 21 covers both the Android app and Kinora Remote; Stage 22 covers Smart TV and TV Box Mode. Device-specific interaction and physical-device verification are distinct from browser emulation.

## Material foundation (Stage 02)

Use `src/lib/material.ts` and `.material-surface` for integrated structural and floating surfaces, including the guided-tour `tourGuidance` role. Theme tokens provide tint; material settings provide composition and alpha. Keep foregrounds independent from surface alpha. Reduced transparency and forced colours use opaque/system fills. The active integration list is in `MATERIAL-ROLE-REGISTER.json`; registered future roles are not evidence of migration.

## Geometry, type, spacing and motion (Stage 03)

- `src/lib/geometry.ts`, `src/lib/typography.ts`, and `src/lib/motion.ts` own independent versioned profile preferences. Geometry does not change the color or material schema.
- Use the semantic roles and compatibility aliases in `GEOMETRY-TOKEN-REGISTER.json`. Preserve intentional full-pill status, slider and progress geometry. Functional EPG, media, player and scroll dimensions remain owned by their feature.
- Density controls internal spacing and guide row height. Layout controls page width, TV overscan and view mode. Do not couple density to layout geometry.
- Keep bundled Hanken Grotesk and Outfit. Use role tokens for display, page, section, panel, body, supporting, metadata, caption and control text. Numeric values align with tabular figures.
- System reduced motion has highest precedence. Focus has its own outline and cannot be represented by selected state or color alone. TV focus must not scale cards.
- Coarse pointer and TV minimum target rules are accessibility constraints above visual geometry. Check high text scale for reflow and clipping.

## Stage 04A benchmark findings and carry-forward

The Stage 04A benchmark uses existing production routes. It recommends Mineral Smoke provisionally from same-layout environmental comparisons; this is not owner palette approval. Kinora Classic remains independently styled. Shared header sizing now gives page titles bounded space and permits controls to wrap; Spatial Glass no longer paints the entire header as a single slab. This is a benchmark correction, not Stage 06 rollout.

The programme adds Stages 16A (provider integration, media identity, metadata and artwork resolution), 16B (cache lifecycle, image processing, freshness, prefetching and performance), 16C (Library, Sources, Artwork Manager and diagnostics), 17A (Appearance Studio and general Settings), 17B (Audio, Speaker, Video and Display studios), 20A (Control Centre, devices, casting, notifications, downloads and tasks), and 20B (interface sound, branded startup identity, ambient experiences and system feedback). Stage 06B retains onboarding and contextual learning.

Register the full suite of verified audio output/device selection, speakers/headphones/USB/Bluetooth/HDMI, supported AVR/home cinema, layout/multichannel, equaliser/DSP/normalisation/balance/dialogue enhancement/audio delay/calibration and actual output diagnostics; display selection/capability, picture calibration/preview, aspect/scaling/crop/zoom, HDR/output reporting, hardware decode/frame-rate and subtitle preview. Expose only platform-supported capability and label advertised, detected and actual output separately.

Stage 18 is the complete Microphone and Voice Studio: explicit permission and capture, device/gain/test/monitoring, language, supported noise/echo processing, push-to-talk, spoken response, cancellation and disconnected recovery, with listening/interpreting/executing/success/failure HUD states. Stage 19 covers supported assistant workspace, external-agent configuration, permissions, previews, approvals, history and genuine execution feedback. Never fabricate capability.

Stages 13-16 assess proposed media families (music videos, playlists, trailers, extras, podcasts, audiobooks, documents, magazines, comics, photos, personal video, slideshows, sports, education and karaoke) against source, format, playback/reader, identity, metadata, artwork, navigation, controls, permissions and device support. Do not add empty destinations.

Interaction carry-forward observations from the independent review are listed in `DEFECT-REGISTER.json` under `stage04aSourceObservations`. These are source-reported, pending trace/reproduction, and deliberately not counted among the existing 30 open findings. The original historical 66 remain unavailable and unreconciled.

## Package 01 appearance and shell decisions

- Spatial Glass defaults to Mineral Smoke for new profiles. Graphite Silver and Deep Petrol are selectable environment settings on the same production canvas. Owner acceptance of the palette is pending. Existing custom preferences remain in place.
- Select optical composition by material configuration. Accent, environment colour, blur capability and accessibility preferences resolve independently. Reuse the role material on the actual painted surface and keep dense reading surfaces comparatively solid. No compositor or refraction claim is made.
- The header reserves the primary row for navigation, title and system controls. Group page actions directly below it. At compact widths the title and search have independent space, and contextual actions wrap in their toolbar. Keep a visible keyboard focus indicator.
- Place remote hints in content flow. Every contextual overlay needs a clear owner for focus and dismissal, especially when an action opens a second surface. Startup and route skeletons correspond to real loading work and have no artificial minimum duration.
- Use true artwork where suitable and available. Remove artwork carrying baked UI from the catalogue. Keep sample content disclosed in the hero without interrupting title and action hierarchy.
