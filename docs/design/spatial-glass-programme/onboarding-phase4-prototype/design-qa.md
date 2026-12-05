# Restored onboarding direction: design QA

**Disposition: review build.** The current screenshots record the restored cinematic welcome, configuration studio, and TV treatment. They do not represent owner approval or production readiness.

## Browser review

| View | Result |
|---|---|
| Desktop 1440×900 | Welcome fills the window with a separate environment background. Selected interest tiles feed the same conditional Easy Setup state. No horizontal overflow. |
| Mobile 390×844 | Welcome stacks over the room image with a darker lower scrim and two-column interest tiles. No horizontal overflow. Some low-priority links continue below the first viewport. |
| Narrow mobile 320×640 | No horizontal overflow. Welcome continues vertically and remains scrollable. |
| TV 1920×1080 | TV mode uses larger type, four-column interest tiles, full-width vertical primary action rows, and fits the viewport. Arrow-key focus behavior remains browser-only. |
| Advanced Studio 1440×900 | Complete grouped navigation, central task groups, and a live session summary render without horizontal overflow. The task list continues below the viewport. |
| Advanced Studio mobile 390×844 | Navigation becomes a horizontally scrollable row; the workspace and context summary stack. No horizontal page overflow. |

Desktop, mobile, TV, and studio images are in [the screenshot comparison gallery](review-evidence/README.md). Visual browser checks were performed on the page served from Vite. They did not exercise a native Tauri window or physical remote.

## Interaction and isolation review

- Interest tiles are buttons with `aria-pressed` and update the existing Easy Setup branch state.
- Selecting Live TV and films then starting Easy Setup exposes only those source steps in the existing sorted branch order.
- TV arrow keys move focus between visible controls. This is a browser simulation; it does not establish native gamepad or remote support.
- Address examples reject non-`.example` hosts, user info, query strings, and fragments before the fixture response.
- Restore, profile, source, integration, media-server, permission, device, and sample outcomes remain session-only fixtures.
- No real provider, source, folder, file, device, backup, permission prompt, credential, or network request is used.

## Automated checks

From this folder, after running the build (required by the Sites worker artifact assertion):

- `npm run build`: passed. Emitted `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`. Vite reports the existing large JavaScript chunk warning.
- `npm test`: 7 passed.
- `npm run test:sites`: 4 passed.

## Limits

The four new reference image attachments named in the request were not present in the supplied attachment directory. The comparison uses the preserved Phase 3 welcome composition and concept exports, plus the owner's written visual hierarchy. Ask the owner to provide the four image mockups before claiming a pixel-faithful match.

Browser checks do not verify Tauri commands, filesystem pickers, network services, native permissions, hardware, TV remotes, screen readers, localization, or theme variants. Production services and reported dependencies are listed in [the restoration handoff](../ONBOARDING-RESTORATION-HANDOVER.md).
