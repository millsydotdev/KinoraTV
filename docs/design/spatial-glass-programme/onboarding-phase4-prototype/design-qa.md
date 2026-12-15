# Restored onboarding direction: design QA

**Disposition: review build, owner approval pending.** The selected welcome, original Studio, and television references are preserved beside fresh screenshots in [the comparison gallery](review-evidence/README.md). The prototype is not production onboarding.

## Visual review

| Surface | Result |
|---|---|
| Desktop welcome, 1440 by 900 and 1920 by 1080 | Full-window room artwork, left-aligned copy, five grouped interest tiles, teal glass treatment, prominent Easy Setup, and quieter alternatives fit. The earlier prototype cropped the television; the corrected desktop-only framing keeps the television visible at both widths using the same artwork. |
| Compact mobile, 320 by 640; mobile, 390 by 844 | Welcome copy, interests, and their selection fit the narrow width. Interest selection appears before the main setup actions. The page scrolls vertically for secondary actions. |
| Tablet portrait, 834 by 1112; landscape, 1112 by 834 | Desktop composition reflows without horizontal page overflow. |
| TV, 1920 by 1080 and 3840 by 2160 | TV mode uses astronaut artwork, a reading-distance headline, five large vertical actions, then optional interests. The 4K layout scales up and remains inside the viewport. |
| Spatial Configuration Studio, 1440 by 900 | Grouped left navigation, central setup and section content, and a right context panel use teal selection. |
| Studio appearance, 390 by 844 | Navigation and context panel stack; document width remains equal to the viewport. |
| Guided Live TV, invalid address, fixture retry, and review | Each state is captured. Non-reserved hosts are rejected before preview; a reserved `.example` address leads to an explicitly labelled local fixture result. |

The gallery also contains the Studio integrations and backup views. All image links use browser captures from the current prototype source, not synthetic re-creations of the UI.

### Appearance workspace follow-up

Appearance now previews Spatial Glass and Classic on the same scene through the app's existing material resolver. Reverting restores Spatial in the preview without saving Kinora preferences. At 1440 desktop with the keyboard, 390 phone touch, and 1920 TV-layout browser navigation, the previous repeated Accessibility controls were reproduced before the change. The revised view measured an 18px Spatial backdrop blur and no Classic filter. There was no horizontal overflow in the eight visited workspaces; no hardware request, provider request or Kinora preference write occurred.

| Rendered viewport | Spatial Glass | Classic |
|---|---|---|
| Desktop 1440 | [Preview](review-evidence/a09-appearance/1440-spatial.webp) | [Preview](review-evidence/a09-appearance/1440-classic.webp) |
| Phone 390 | [Preview](review-evidence/a09-appearance/390-spatial.webp) | [Preview](review-evidence/a09-appearance/390-classic.webp) |
| TV layout 1920 | [Preview](review-evidence/a09-appearance/1920-spatial.webp) | [Preview](review-evidence/a09-appearance/1920-classic.webp) |

The same run also exercised Accessibility, Household, Accounts and Integrations, Audio and Speakers, Video and Displays, Microphone and Voice, and Devices and Input. Prototype build, all 11 package tests and all four Sites worker tests passed. These are isolated review flows and browser rendering, not production configuration, native hardware or owner approval.

### Complete task and isolated recovery review

The previous eight-workspace run is paired with a supplemental test of the other 17 requested tasks in the built prototype. The actual 1440 desktop and 390 phone runs captured 24 states each: Easy/Advanced with interests and completion, local and mounted locations, media-server fixture, Live TV and optional Guide validation, radio fixture, explicit podcast and OPML disclosures, unsupported music and audiobook states, book and OPDS fixtures, privacy cancellation, unavailable storage, and read-only backup plus refusal and recovery. No external request, hardware request or Kinora storage write occurred.

- [Phone server result before](review-evidence/a09-task-matrix/390-server-before.webp) and [after](review-evidence/a09-task-matrix/390-server-fixture.webp): five mobile result states had the Cancel action reach 415px in a 390px viewport. The new message and action groups fit all tested states at 390px; no content or actions were removed.
- [Phone privacy](review-evidence/a09-task-matrix/390-privacy-disclosure.webp), [storage](review-evidence/a09-task-matrix/390-storage-unavailable.webp), [unreadable backup](review-evidence/a09-task-matrix/390-backup-unreadable-example.webp) and [readable retry](review-evidence/a09-task-matrix/390-backup-unreadable-retry-readable.webp): the app identifies the example as a fixture and never enables Apply. A readable sample can follow an unreadable one without applying either.
- [Desktop cold reopen](review-evidence/a09-task-matrix/1440-backup-cold-reload.webp): the prior prototype retained read-only backup results after leaving and re-entering via Studio, branding or reload. The fixed preview discards that temporary result while preserving the regular Setup draft. Explicit Cancel still clears the inspection.

Exact paired supplemental evidence JSON SHA-256: baseline `cabfb41ae617c6e2bf4c571659253e7aaddceb2079483b34e83b664337ccad98`, candidate `17af3af041dc5bc19de78515f39c4860321b758cac1172eb1abfb78d84c273af`. Isolated build, 11 package tests and four Sites worker tests passed. Current integration boundaries are in the [restoration handoff](../ONBOARDING-RESTORATION-HANDOVER.md). Native import, hardware, physical remote or media operations, the separate eight-viewport comparison and formal owner approval were not verified here.

## Interaction and isolation review

- Interest tiles expose `aria-pressed` and update the same state used by conditional Easy Setup.
- Live TV and film selections branch into the existing ordered source steps. An empty selection goes to review; users can edit it there.
- Setup progress distinguishes not started, in progress, paused, deferred, completed, and cancelled states. Forms remain available when navigating back and resuming.
- TV arrow keys move focus between visible controls in the browser simulation.
- Invalid address and retry outcomes are local fixtures. Address checks require a reserved `.example` host.
- Restore, profile, source, integration, media-server, permission, device, and sample outcomes remain session-only fixtures.
- No real provider, source, folder, file, device, backup, permission prompt, credential, or network request is used.

### A13 interaction verification

These built-prototype replays use an authored local fixture and real browser input at 1440 desktop, 390 touch width and 1920 TV layout. The baseline reproduced three failures: Back could publish or retain an older source's preparation result; a newer OPML or sample EPUB choice could be overwritten by an in-flight fixture; and TV arrow selection skipped the visible programme-guide checkbox. The fixed build preserves the source drafts, clears retired result ownership, and uses the associated native checkbox focus and Space behavior without taking arrow keys away from text editing.

| Scope | Measured result | Evidence |
|---|---|---|
| Back and in-flight work | Settled results did not leak from Radio into Live TV with keyboard or touch. A pending result was retired by Escape/Back before re-entering. | [Baseline](review-evidence/a13-interaction/baseline-back.json), [paired result](review-evidence/a13-interaction/verified-back.json), [phone capture](review-evidence/a13-interaction/back.webp) |
| Same-screen competition | The latest OPML or EPUB sample kept its own result after an older fixture would have arrived. Unopposed remote-authored preview still worked. | [Baseline](review-evidence/a13-interaction/baseline-local.json), [paired result](review-evidence/a13-interaction/verified-local.json), [book capture](review-evidence/a13-interaction/local.webp) |
| Directional checkbox | Down reached the real checkbox through its visible label geometry, native Space toggled it, Up returned appropriately and the text field kept its caret behavior. | [Baseline](review-evidence/a13-interaction/baseline-tv.json), [paired result](review-evidence/a13-interaction/verified-tv.json), [TV layout capture](review-evidence/a13-interaction/tv.webp) |
| Mode switch and resume | Guided to Advanced and back kept the same URL draft and retired pending work. Save and leave, reload and Resume returned to the correct Studio and original guided field. | [Verified result](review-evidence/a13-interaction/verified-mode.json), [capture](review-evidence/a13-interaction/mode.webp) |
| Permission modal | Initial focus, reverse and forward Tab wrap and directional containment were measured on real controls. Escape returned to the exact trigger without leaving the underlying Privacy workspace. | [Verified result](review-evidence/a13-interaction/verified-modal.json), [capture](review-evidence/a13-interaction/modal.webp) |

Run the [maintained browser verification](scripts/verify-a13.browser.mjs) against the isolated local package's built preview. Check each of `back`, `local`, `tv`, `mode` and `modal` with `KINORA_120_CASE`. The TV environment uses Chromium keyboard navigation, not a physical device. No native configuration, provider or media operation was verified.

## Automated checks

From this folder, build first because the Sites worker assertion reads generated files:

```sh
npm run build
npm test
npm run test:sites
```

The latest run passed the prototype build, 9 prototype tests, and 4 Sites worker tests. Vite reports its existing large JavaScript chunk warning.

## Limits

The desktop welcome is not pixel-identical to the selected mockup; the visibly cropped television was corrected and is shown beside the original framing. Owner approval is still pending; no new artwork was generated. The Studio and TV screenshots differ in content density from their supplied mockups while retaining the requested layout, grouping, preview, and interaction treatment. Browser checks do not verify Tauri commands, filesystem pickers, network services, native permissions, hardware, physical TV remotes, screen readers, localization, or theme variants. Production dependencies are listed in the [restoration handoff](../ONBOARDING-RESTORATION-HANDOVER.md).
