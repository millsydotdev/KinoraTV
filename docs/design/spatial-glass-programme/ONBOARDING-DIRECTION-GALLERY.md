# Kinora onboarding: Visual direction gallery

**Status:** Three owner-review concepts for Stage 06B / Package 01. Not production screens and not owner-approved.

**Current owner direction (2026-12-05):** Restore the premium cinematic direction. The desktop welcome follows the full-window living-room composition in the [Phase 3 welcome study](onboarding-phase3/previews/01-welcome-1440x900.webp). Use the Adaptive Hybrid reference selectively for cinematic imagery treatment and hierarchy, the Spatial Configuration Studio as the Advanced Setup workspace reference, and Cinematic Experience as the television and remote reference. The four mockup image attachments named in the latest brief were not present in the available files for this task; these preserved visual sources are the closest inspectable evidence. This is the chosen direction, not approval of the current Phase 4 prototype or production implementation.

All concepts use the current Kinora identity and the existing dark/warm-neutral Spatial Glass appearance family with its muted teal accent. The concepts do not change global color tokens. The references are generated with the current Setup and Home screenshots attached. Sample artwork and interface copy are illustrative. Keep generated imagery in design evidence only, never copy it into production UI as catalogue content.

## Direction A: Cinematic Experience

![Cinematic Experience direction: immersive welcome with setup paths](onboarding-concepts/cinematic-experience.webp)

The scene carries the first impression. The setup choices sit in an integrated column over a darkened area, with interest choices below. This direction gives Kinora the clearest immediate entertainment identity and the largest sense of welcome.

**Strengths:** memorable, atmospheric, makes the product's media purpose clear, gives Easy Setup a natural primary position.

**Risks:** image brightness and crop can compromise text contrast; repeated cinematic imagery would burden configuration screens; at compact widths the overlaid choice list needs a different composition. The generated preview contains approximate interface text and should not be used as final copy.

## Direction B: Spatial Configuration Studio

![Spatial Configuration Studio direction: organized setup workspace](onboarding-concepts/spatial-configuration-studio.webp)

A stable task workspace uses persistent setup navigation, a central entry choice, and a side preview. This makes the consequences and order of setup visible before the user proceeds.

**Strengths:** explicit, predictable, supports advanced configuration, provides room for status and task dependencies.

**Risks:** the current concept is too dense for the welcome screen, resembles an administration dashboard, and competes with a beginner's first decision. The persistent rails and sample preview do not fit small displays or television viewing distance without substantial reflow. Reduce content before carrying this direction forward.

## Direction C: Adaptive Hybrid

![Adaptive Hybrid direction: cinematic welcome followed by practical choices](onboarding-concepts/adaptive-hybrid.webp)

The upper field introduces Kinora with a cinematic image and concise promise. A separate lower region presents the setup paths as practical choices. The welcome is atmospheric while the interaction surface stays stable.

**Strengths:** separates brand introduction from task selection, keeps a clear Easy Setup action, and can reduce the image area on mobile or TV without changing the underlying navigation model.

**Risks:** less singular than a fully cinematic screen; requires a deliberate transition from welcome composition to configuration work. Keep the lower choices visually lighter than the generated card-heavy draft.

## Comparative review

| Criterion | Cinematic Experience | Spatial Configuration Studio | Adaptive Hybrid |
|---|---|---|---|
| Brand identity | Strongest emotional entry | Most operational and controlled | Strong, with practical follow-through |
| Composition | Immersive scene plus overlaid actions | Persistent navigation, workspace, preview rail | Introductory hero plus separate choice region |
| Information hierarchy | Clear if copy is short and image is subdued | Comprehensive but overloaded in this concept | Clear separation of promise and decision |
| Typography and spacing | High impact; image edges constrain text measure | Strong alignment; current density is too high | Strong headline and calmer lower action area |
| Geometry and materials | Floating controls over image need contrast checks | Clear task surfaces; risks generic card stacking | Material changes with task context, not every element |
| Accessibility | Highest image-contrast and crop risk | Predictable navigation; smallest-type risk | Good fallback potential; preserve stable actions |
| Device suitability | Desktop first; needs alternate mobile/TV composition | Desktop-heavy; side rails consume compact space | Easiest to recompose across desktop, mobile and TV |
| Functional complexity | Image fallback, scrim and content-over-image states | Preview/status data plus persistent navigation | Two layout modes over one flow and state model |
| Scalability | Best at welcome, not every configuration step | Best for Advanced Setup hub | Appropriate across welcome and task flows |

**Working recommendation:** Adaptive Hybrid. Use the Cinematic direction's image scale at welcome only. Use Studio principles for status and task grouping inside configuration, without its current dashboard density. This recommendation awaits owner review.

## Review boundary

These are three direction comps for the welcome surface, not the complete nine-screen high-fidelity gallery or responsive evidence set. The detailed Phase 2 architecture and screen inventory are in [ONBOARDING-PHASE-2-ARCHITECTURE.md](ONBOARDING-PHASE-2-ARCHITECTURE.md). After the owner chooses or revises a direction, the next visual pass can expand it across Welcome, mode choice, interests, Add Media, classification, integrations, Advanced Setup, hardware capability states, and review/completion. The image outputs do not establish support for any provider or hardware feature shown or named in the concepts.

## Asset provenance

Generated on 2026-12-05 for this Phase 2 design exploration. Grounding references: `.local/spatial-glass-audit/screenshots/00-setup-1440-spatial.png` and `01-home-1440-spatial.png`. Captured dimensions: 1496 x 1058 pixels each. No app code was changed to produce these concepts.
