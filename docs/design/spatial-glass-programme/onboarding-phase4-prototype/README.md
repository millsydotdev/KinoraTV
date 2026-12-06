# Kinora onboarding prototype

**Owner disposition: visual review pending.** This isolated prototype implements the selected cinematic welcome, Spatial Configuration Studio, and distinct TV composition. It is review evidence, not production onboarding. Keep it separate from Kinora routes and services until the owner accepts the screenshots and Chat 1 closes the production dependencies.

The selected desktop welcome and recovered Studio and TV references are in the [side-by-side gallery](review-evidence/README.md). They remain references only; the prototype uses live controls over clean environment artwork.

## Review evidence

- [Reference comparison and fresh viewport gallery](review-evidence/README.md)
- [Placeholder and fixture inventory](../ONBOARDING-RESTORATION-HANDOVER.md#prototype-placeholders-and-fixtures)
- [Production service dependencies for Chat 1](../ONBOARDING-RESTORATION-HANDOVER.md#production-service-dependencies-for-chat-1)
- [Earlier preferred design concepts](../onboarding-concepts/)
- [Phase 3 compositions and editable designs](../ONBOARDING-PHASE-3-GALLERY.md)

## Source

- App shell and conditional journeys: [`src/Prototype.jsx`](src/Prototype.jsx)
- Flow rules and reserved example-address checks: [`src/flow.mjs`](src/flow.mjs)
- Responsive and TV styles: [`src/styles.css`](src/styles.css)
- Interaction and worker checks: [`tests/`](tests/)
- Clean environment artwork: [`public/welcome-room.webp`](public/welcome-room.webp)
- TV astronaut artwork: [`public/low-orbit.jpg`](public/low-orbit.jpg)
- Kinora mark: [`public/kinora-mark.svg`](public/kinora-mark.svg)

The previous Phase 4 Adaptive Hybrid implementation remains in Git history at commit `a7b1b54`. Its responsive screenshots are retained in this folder under `review-evidence/11` to `13`. The restore work begins after that published checkpoint and does not rewrite the original commits.

## Isolation

- All drafts use `sessionStorage` under `kinora.onboardingPrototype.v1` in this isolated page.
- No Kinora production store, Rust command, provider, network request, file picker, media scan, device discovery, playback, credential prompt, or backup file access is used.
- Example addresses must use a reserved `.example` host. Preview, success, failure, retry, and add actions are local fixtures.
- Profile, location, integration, sample content, backup, and permission states are simulated in this page only.
- The prototype imports Kinora's existing global styles and shared controls. It adds no provider, source, credential, profile, artwork, or hardware service.

## Verification

Run from this folder. The build creates the fixture files used by the Sites worker test, so run it before the tests.

```sh
npm ci
npm run build
npm test
npm run test:sites
```

Latest source checks passed on the prototype lockfile with Vite 6.4.6: build, 9 prototype tests, 4 Sites worker tests, and `npm audit --package-lock-only` (0 advisories). Vite reports the existing large JavaScript chunk warning. Latest browser review covered welcome at 1440×900, 1920×1080, 320×640, 390×844, tablet portrait at 834×1112, tablet landscape at 1112×834, TV at 1920×1080 and 3840×2160, guided setup, the Studio and representative section views, invalid source validation, fixture retry, and review. No horizontal overflow appeared at those viewport widths. `design-qa.md` records the known desktop artwork composition difference. Browser checks are not native TV or remote verification.

## Owner decisions before production work

1. Approve the final visual direction after reviewing the actual source and screenshots.
2. Choose which first-run entry and restore paths belong in production.
3. Agree the supported feature set and failure states with Chat 1 from the dependency handoff.
4. Reuse existing Kinora source, guide, metadata, artwork, media-server, profile, device, subtitle, and backup services.
5. Verify native permission, folder picker, scanner, account, TV remote, and restore behavior before wiring controls.

Do not start production integration from this prototype. No product or service acceptance is claimed.
