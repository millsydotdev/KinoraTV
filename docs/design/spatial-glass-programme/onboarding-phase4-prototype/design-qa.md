# Restored onboarding direction: design QA

**Disposition: review build, owner approval pending.** The selected welcome, original Studio, and television references are preserved beside fresh screenshots in [the comparison gallery](review-evidence/README.md). The prototype is not production onboarding.

## Visual review

| Surface | Result |
|---|---|
| Desktop welcome, 1440 by 900 and 1920 by 1080 | Full-window room artwork, left-aligned copy, five grouped interest tiles, teal glass treatment, prominent Easy Setup, and quieter alternatives fit. The television composition of the room artwork differs from the selected reference: the prototype image puts the TV farther right and crops it at the viewport edge. |
| Compact mobile, 320 by 640; mobile, 390 by 844 | Welcome copy, interests, and their selection fit the narrow width. Interest selection appears before the main setup actions. The page scrolls vertically for secondary actions. |
| Tablet portrait, 834 by 1112; landscape, 1112 by 834 | Desktop composition reflows without horizontal page overflow. |
| TV, 1920 by 1080 and 3840 by 2160 | TV mode uses astronaut artwork, a reading-distance headline, five large vertical actions, then optional interests. The 4K layout scales up and remains inside the viewport. |
| Spatial Configuration Studio, 1440 by 900 | Grouped left navigation, central setup and section content, and a right context panel use teal selection. |
| Studio appearance, 390 by 844 | Navigation and context panel stack; document width remains equal to the viewport. |
| Guided Live TV, invalid address, fixture retry, and review | Each state is captured. Non-reserved hosts are rejected before preview; a reserved `.example` address leads to an explicitly labelled local fixture result. |

The gallery also contains the Studio integrations and backup views. All image links use browser captures from the current prototype source, not synthetic re-creations of the UI.

## Interaction and isolation review

- Interest tiles expose `aria-pressed` and update the same state used by conditional Easy Setup.
- Live TV and film selections branch into the existing ordered source steps. An empty selection goes to review; users can edit it there.
- Setup progress distinguishes not started, in progress, paused, deferred, completed, and cancelled states. Forms remain available when navigating back and resuming.
- TV arrow keys move focus between visible controls in the browser simulation.
- Invalid address and retry outcomes are local fixtures. Address checks require a reserved `.example` host.
- Restore, profile, source, integration, media-server, permission, device, and sample outcomes remain session-only fixtures.
- No real provider, source, folder, file, device, backup, permission prompt, credential, or network request is used.

## Automated checks

From this folder, build first because the Sites worker assertion reads generated files:

```sh
npm run build
npm test
npm run test:sites
```

The latest run passed the prototype build, 9 prototype tests, and 4 Sites worker tests. Vite reports its existing large JavaScript chunk warning.

## Limits

The desktop welcome has a known art-composition difference against the selected mockup. It remains for owner review; no new artwork was generated. The Studio and TV screenshots differ in content density from their supplied mockups while retaining the requested layout, grouping, preview, and interaction treatment. Browser checks do not verify Tauri commands, filesystem pickers, network services, native permissions, hardware, physical TV remotes, screen readers, localization, or theme variants. Production dependencies are listed in the [restoration handoff](../ONBOARDING-RESTORATION-HANDOVER.md).
