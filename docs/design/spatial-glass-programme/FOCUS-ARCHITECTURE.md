# Focus Architecture

Keyboard `:focus-visible` has a 2px theme focus outline with 2px offset. TV mode increases this to a 4px accent outline with 4px offset for viewing distance. Forced-colors uses the system `Highlight` color. Focus remains separate from `aria-selected`, `aria-pressed`, `.is-active`, and current playback selection.

TV focused cards no longer scale up, avoiding layout surprises and neighboring-card clipping. Their border and card shadow may change; the outline carries the focus signal. Interactive material surfaces resolve hover, selected, pressed, expanded, and focus fills through `--material-state-fill`, while the material resolver continues to own opacity, filter, edge, and elevation. `--material-border-width` and `--material-shadow` allow intentional unframed surfaces.

These changes establish a shared CSS baseline. Remote and gamepad navigation order, all dialogs and portals, and focus restoration still require their own route and input tests. Focus screenshots are not a substitute for those tests.
