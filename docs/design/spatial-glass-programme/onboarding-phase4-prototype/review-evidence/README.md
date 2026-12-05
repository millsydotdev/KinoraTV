# Onboarding visual comparison

The comparison preserves three separate records: the earlier concepts, the Phase 3 high-fidelity compositions, and the current Phase 4 prototype. The restored screenshots are the latest interactive implementation. They are review evidence, not visual approval.

## Earlier direction

The concept board retains the three original routes. The owner’s restored direction combines the cinematic living-room entry with the Spatial Configuration Studio and a television-first layout.

![Earlier Adaptive Hybrid concept](../../onboarding-concepts/adaptive-hybrid.webp)

![Earlier Cinematic Experience concept](../../onboarding-concepts/cinematic-experience.webp)

![Earlier Spatial Configuration Studio concept](../../onboarding-concepts/spatial-configuration-studio.webp)

The Phase 3 gallery documents the intended hierarchy and all screen compositions: [Phase 3 gallery](../../ONBOARDING-PHASE-3-GALLERY.md). Its welcome composition is the closest single-screen comparison:

![Phase 3 cinematic welcome composition](../../onboarding-phase3/previews/01-welcome-1440x900.webp)

## Phase 3 composition and prior Phase 4 prototype

Phase 3 uses the full-bleed room, visible interest selection, a prominent Easy Setup action, and lower-emphasis restore/sample/defer actions. The previous Phase 4 welcome instead placed the room inside a framed panel beneath a dark header and had no interest tiles on its welcome screen.

![Previous Phase 4 welcome at desktop size](01-welcome-desktop.png)

Responsive captures of the published Phase 4 state are numbered [11](11-current-phase4-welcome-desktop.png), [12](12-current-phase4-welcome-mobile.png), and [13](13-current-phase4-welcome-tv.png). Phase 4’s full source is in Git history before the restoration change.

## Restored interactive prototype

### Desktop, 1440 × 900

![Restored welcome on desktop](14-restored-welcome-desktop-1440x900.png)

### Mobile, 390 × 844

![Restored welcome on mobile](15-restored-welcome-mobile-390x844.png)

### Television, 1920 × 1080

![Restored welcome in television mode](16-restored-welcome-tv-1920x1080.png)

### Spatial Configuration Studio, 1440 × 900

![Restored Spatial Configuration Studio](17-restored-studio-desktop-1440x900.png)

## Observed differences

- The previous Phase 4 treated the welcome as a framed content panel. The restored version uses the room as a full-bleed scene and aligns the welcome copy and actions to its left side.
- The previous Phase 4 started interest selection after the welcome. The restored version puts selectable interests on welcome and passes them into the Easy Setup branch selection.
- The restored Studio uses a left section list, grouped central tasks, and a right-hand session summary. The prior Phase 4 showed more placeholder rows without this clear working context.
- Television mode uses larger type, wider targets, and a simpler vertical action group. The 1920 × 1080 screenshot fits the viewport; keyboard arrows are prototype navigation, not hardware remote validation.
- The mobile version reflows interests into two columns and stacks the two setup actions. Restore, sample, and defer links continue below the first viewport.

## Limits

The four original mockup images mentioned in the request were not present in the supplied attachment, so this gallery compares against the preserved concept art and Phase 3 compositions. The Phase 3 high-resolution PNG exports remain separately preserved locally and were not duplicated into Git; the committed WebP previews and SVG source remain available. No physical television, remote, or production service was used for these captures.
