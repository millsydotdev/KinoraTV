# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

KinoraTV serves individuals and households who want a simple entertainment experience, as well as IPTV users, cord-cutters, home-cinema and self-hosting enthusiasts, home-automation users, and people who connect multiple media devices. Advanced users want control over a broad media environment; casual users want to start watching without dealing with technical setup.

## Product Purpose

KinoraTV brings user-authorised entertainment sources and personal media into one place to discover, organise, access, and enjoy. Its scope includes live television and programme guides, films, series, recordings, music, radio, podcasts, books, local media, and connected media servers. People bring their own content, sources, and services. KinoraTV does not provide its own catalogue or channels.

The product should remain useful as a standalone application. Its long-term direction is a connected household entertainment environment spanning applications, devices, media services, and optional home integrations.

## Positioning

KinoraTV is source-independent: it combines user-selected services and personal media without requiring one catalogue or provider. Today it is a desktop application with a React and TypeScript interface in a Rust and Tauri shell, plus an optional server mode. A broader client, device, and agent ecosystem is a future direction, not a claim about current support.

## Operating Context

People can run KinoraTV on a desktop by itself, add sources and local media, and browse or play the media available to them. The project also documents an optional server for shared sources and local media, including desktop clients and phone browsers. Input needs vary across mouse, keyboard, touch, remote, D-pad, and gamepad use, especially at television viewing distances.

## Capabilities and Constraints

- Current documented integrations include M3U playlists, XMLTV guides, Xtream and Stalker/MAG portals, Jellyfin, Emby, and Plex servers, local media, internet radio, podcasts, and books. Verify details against the repository before describing a specific workflow as supported.
- Rust owns native fetching and playback boundaries. Remote access is guarded; stream probing and other playback formats remain subject to owner approval.
- Personal media, ratings, preferences, and saved searches are isolated by profile. Preserve the local-first storage and privacy model.
- Cross-device pairing, shared progress, mobile remote control, multi-room playback, casting handoff, connected audio, smart-home automation, and user-authorised AI integrations are long-term goals. Do not imply they are implemented unless current code and docs verify them.
- Future AI access should be optional, permission-based, transparent, and revocable. KinoraTV must remain fully usable without an AI assistant.
- Intended future environments include Windows, Linux, macOS, Android phones and TV devices, compatible smart TVs, web clients, home servers, NAS, Docker, Raspberry Pi, and compatible embedded systems. These are product goals, not a support matrix.
- Keep sample content labelled as demonstration data. Do not fabricate catalogue availability, licensing, customer claims, or platform support.

## Brand Commitments

- The product vision uses the name KinoraTV; the current repository and interface also use Kinora.
- Preserve the existing sidebar and the owner's approved VOLT TV composite as the current visual reference. See `DESIGN.md` for the established design system.
- Keep the product source-independent and user-controlled. Users bring authorised sources and services.

## Evidence on Hand

- Current features and deployment options: `README.md` and `docs/release/release-notes-v0.6.1.md`.
- Current UI reference: `DESIGN.md`, `src/styles/global.css`, and `src-tauri/app-icon.svg`.
- `public/art/` contains fictional demonstration artwork, not licensed production catalogue art.
- Real media availability depends on sources users add. Do not present planned device or AI integrations as shipped features.

## Product Principles

- Make entertainment easy to access while keeping technical setup out of the casual user's way.
- Respect user ownership and choice of sources.
- Keep standalone use first-class; make connected services and AI optional.
- Protect personal data and let users control integrations.
- Match the interface to the device, screen size, viewing distance, and input method.

## Accessibility & Inclusion

Preserve keyboard navigation, visible focus, readable contrast, reduced-motion support, touch-sized controls, and responsive layouts. Support the distinct needs of remote and gamepad input at television viewing distances.
