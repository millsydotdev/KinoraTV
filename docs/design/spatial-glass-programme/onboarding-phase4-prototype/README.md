# Kinora onboarding prototype

**Owner disposition: visual direction under review.** This isolated prototype restores the cinematic living-room welcome, Spatial Configuration Studio, and 10-foot TV composition. It is review evidence, not production onboarding. Keep it separate from Kinora routes and services until the owner reviews the screenshots and Chat 1 closes the production dependencies.

The owner-selected desktop welcome reference is [preserved here](review-evidence/approved-welcome-reference.webp). It is a 1487 × 1058 WebP at 116 KB. The original PNG remains in the Codex attachment store. The source image is not used as app artwork.

## Review evidence

- [Matched visual comparison and screenshots](review-evidence/README.md)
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

Latest source result: `npm run build` passed with the existing Vite chunk-size warning; prototype tests passed (9); Sites worker tests passed (4). Browser interaction review covered the no-interest branch, editing interests, and resuming a cancelled source step at the available 1102 × 900 viewport. The responsive CSS was adjusted from the approved desktop reference but 320/375/390px, tablet, 1920/3840 TV, large-text, and reduced-transparency screenshots have not been recaptured for this revision. Browser checks are not native TV or remote verification.

## Owner decisions before production work

1. Approve the final visual direction after reviewing the actual source and screenshots.
2. Choose which first-run entry and restore paths belong in production.
3. Agree the supported feature set and failure states with Chat 1 from the dependency handoff.
4. Reuse existing Kinora source, guide, metadata, artwork, media-server, profile, device, subtitle, and backup services.
5. Verify native permission, folder picker, scanner, account, TV remote, and restore behavior before wiring controls.

Do not start production integration from this prototype. No product or service acceptance is claimed.
