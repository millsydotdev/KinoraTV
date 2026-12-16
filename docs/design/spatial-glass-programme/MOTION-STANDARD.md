# Motion Standard

`src/lib/motion.ts` resolves profile-scoped version 1 motion preferences to immediate, fast, standard, panel, navigation, selection and loading durations, easing, and movement distances. Full, Refined, Minimal, and Reduced choices are available. Existing `animatedTransitions` and `reduceMotion` settings remain compatible.

Precedence is operating-system `prefers-reduced-motion`, existing application reduce-motion preferences, explicit Reduced, then the selected intensity. When reduced, the document uses `data-motion="reduce"`; CSS removes transition and animation duration and disables smooth scrolling. Minimal shortens duration and suppresses spatial movement. Imperative scrolling uses the same policy: Home and media rails, Guide, mapped navigation, tours and timed lyrics jump to the same target under Minimal or Reduced instead of starting smooth movement. Reduced motion from the operating system still wins. No animation dependency or JavaScript animation is introduced by this stage.

State transitions keep their original functional transforms under reduced motion; the global rule changes timing, not open/closed state. A known limitation is that individual feature styles still contain static durations and custom animations, so source census and representative browser checks do not prove every animation is governed by the new tokens.

## State and feedback rules

| Actual UI state | Standard or Refined | Minimal or operating-system/app Reduced | Retained evidence |
| --- | --- | --- | --- |
| Navigation, rail reveal, directional focus | Movement can show the connection to the destination; the real route, rail or selection owns focus. | Reach exactly the same destination immediately; do not trap, hide, or shift focus for the effect. | Built Home rail timing and real keyboard/touch Setup and Sidebar ownership. |
| Request pending, empty, ready, or refused | Display the current state; animation does not make a request look complete. A real successful write or operational receipt must precede success. | The same labels and controls remain, without requiring animation to convey status. | Actual Guide and Genre pause/refusal/retry, preserved storage on failure, and exact confirmed-empty handling. |
| Open/dismiss or interrupted action | A concise reveal can explain the surface. Focus belongs to the active surface and returns on dismiss; don't restart the music or video to play a transition. | Render the final functional surface immediately. Keep playback and input ownership unchanged. | Actual Player inactivity decisions, control focus and same decoder; synchronized Lyrics navigation and focus. |
| Rapid input or completion feedback | Consolidate short cue bursts and preserve audio/video volume and stream ownership. | Keep the opt-out and textual/semantic outcome independent of animation. | Actual one-decoder Guide burst and trusted Favourite cue, and independent interface sound opt-out. |

Browser timing records edge-to-edge native scroll positions, nonfinal intermediate positions, first sampled frame, and p95 frame gaps. Repeat the same real action with the selected motion setting and with reduced motion forced by the OS. The final target and active control must match. Treat elapsed times as scoped browser observations; a native/low-powered GPU budget requires the correct installed target, not a browser timing number.
