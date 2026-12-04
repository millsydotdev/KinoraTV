# Motion Standard

`src/lib/motion.ts` resolves profile-scoped version 1 motion preferences to immediate, fast, standard, panel, navigation, selection and loading durations, easing, and movement distances. Full, Refined, Minimal, and Reduced choices are available. Existing `animatedTransitions` and `reduceMotion` settings remain compatible.

Precedence is operating-system `prefers-reduced-motion`, existing application reduce-motion preferences, explicit Reduced, then the selected intensity. When reduced, the document uses `data-motion="reduce"`; CSS removes transition and animation duration and disables smooth scrolling. Minimal shortens duration and suppresses spatial movement. No animation dependency or JavaScript animation is introduced by this stage.

State transitions keep their original functional transforms under reduced motion; the global rule changes timing, not open/closed state. A known limitation is that individual feature styles still contain static durations and custom animations, so source census and representative browser checks do not prove every animation is governed by the new tokens.
