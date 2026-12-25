# Accessibility

Kinora aims to be usable with a keyboard, mouse, touch, TV remote or gamepad, and assistive technology across its supported platforms. This is a development commitment, not a claim of complete WCAG conformance or certification.

## Design and implementation expectations

- Make every actionable control discoverable with an accessible name, logical focus order and visible focus indication.
- Support keyboard and remote navigation, Enter/OK activation, Escape/Back dismissal and focus restoration.
- Preserve readable contrast in each appearance preset; never rely on colour alone for status, selection, recording or errors.
- Respect reduced-motion preferences, enlarged text, browser zoom and responsive layouts without hiding essential controls.
- Announce meaningful loading, completion and failure states; avoid unexpected focus changes.
- Provide accessible names and text alternatives for meaningful artwork, playback controls and icons.

## Verification

For changes affecting navigation or visible controls, verify the actual flow on desktop, compact phone and TV-style layouts. Include keyboard-only and remote-style interaction, focus restoration, disabled and empty/error states, and increased text/zoom. Check readable contrast across appearance presets and both motion settings. Report screen-reader/physical-device testing separately when performed; automated accessibility checks and a browser screenshot do not prove platform-wide accessibility.

Record the exact build/version, platform, viewport, input method, assistive technology/version where applicable, observed result and reproduction steps. A blocked or untested condition remains open, not passed. The [release readiness record](docs/RELEASE-READINESS.md) contains historical and current acceptance evidence and limitations.

## Reporting a barrier

Use the [bug report template](.github/ISSUE_TEMPLATE/bug_report.yml) for non-sensitive accessibility issues. Include what you expected, what happened, and the relevant input method or assistive technology. Remove credentials, private source URLs and personal information from screenshots or logs. For security-sensitive issues use [private vulnerability reporting](SECURITY.md).
