# Package 05 Settings experience architecture

Original #136/C24 and KUI-AUD-013, source lines 1290–1331 of Continue Player Redesign. This is the requested Settings architecture, not a production rollout or acceptance of any device capability. The route and evidence review uses KinoraTV v0.6.2 `abfafc6a`.

## One Settings system

Keep the existing 19 destinations and four groups: Experience & Controls (8), Content & Libraries (5), Recording & Household (3), System (3). Desktop uses the grouped category navigator; phone uses the same categories in the grouped selector. Preserve the active group, label and destination on both. Search indexes the same routes and real row IDs; a deep link opens and focuses the destination but never saves a preference, starts a scan or grants access. Navigation customisation stays within Settings. No duplicate Setup store or permanent alternative Settings shell.

A configuration workspace starts with the action the user came to do, then a preview or status panel where it can show something real, and then advanced details. A disabled control says why. Draft controls must expose Apply and Cancel, and a refusal keeps the previous confirmed state, with an explicit retry. A link for a currently unsupported capability may explain the gap, but must not pretend to configure it.

| User goal | Permanent destination and decision |
| --- | --- |
| Change the look, text or motion | Appearance Studio owns shared presets, personalised Looks and accessible effects. Preview real components; Cancel restores the saved presentation. Expose Accessibility as a named route into the existing text, motion, contrast, transparency and caption controls, not a second store. |
| Set sound and speakers | Audio & Sound owns language and app audio preferences. Native output, speaker configuration, test signal and actual output status form one workspace where the engine supports it. |
| Set display and video | Playback & Video owns playback, quality and video presets. Casting & Displays owns receiver picking. Keep receiver selection distinct from native display output, picture calibration and decoder capabilities. |
| Change playback | Playback & Video, Audio & Sound and Subtitles & Captions own their stable defaults. The Player shows the actual session-specific state; do not silently turn a session change into a new global preference. |
| Connect accounts or sources | Sources & Providers owns connections and refresh. Accounts and Integrations list only authorised connections and their scopes. Separate explicit sign-in, connected catalogue, metadata-only service and confirmed playback; never use a provider directory as a preview of media. |
| Manage artwork and metadata | Metadata & Art and Genres & Discovery Art own provider preference, matching and artwork roles. Keep source credentials with Sources and distinguish imported defaults from overrides. |
| Manage media and storage | Local Media Library owns folder selection, permission, indexing and storage capacity. Library & History owns listening and viewing state; DVR owns recording paths, quota and status. A saved folder is not proof of a completed scan. |
| Manage access | User Profile owns profile, Kids mode and parental lock. Show the current profile and which protected action is being confirmed. Native refusal or unreadable state is not success; do not silently switch profiles. |
| Connect devices or controllers | Casting & Displays and Advanced device management serve connected devices. Remotes, Gamepads & Shortcuts owns input mode and bindings. Distinguish configured input profile, observed active device and paired device; route browsing does not request permission or start discovery. |
| Review privacy | Privacy & Security owns telemetry and permission information; keep explicit local export and backup separate. Route highlighting is informational and does not change a policy. |
| Diagnose a problem | Advanced owns diagnostics. Show a readable summary, redact private addresses and identifiers, and offer a deliberate local export after review. A diagnostic route does not automatically upload or contact a service. |

## Capability and backend dependencies

| Capability | Current shape and dependency before adding active selectors |
| --- | --- |
| Native audio output and layout | Preferred stream language, player EQ and decoding preferences are not an operating-system output receipt. Enumerate devices and layouts through the owned native adapter and read back the active result. Treat mono, stereo, 5.1, 7.1 and immersive output independently; hide unsupported choices. Driver or device claims require installed runtime evidence. |
| Codecs, passthrough and calibration | Separate reported codec capabilities from actual selected stream, native passthrough and heard output. Speaker assignment, gain, channel testing and calibration require actual channel/device readback, cancellation and safe test levels. Player EQ settings alone do not establish support. |
| Display selection, mode and HDR | Receiver discovery is not monitor selection. A native display adapter must enumerate the intended screen and modes, establish HDR support and actual output, apply resolution/refresh with confirm/revert, and report unsupported platforms. A CSS preview has no authority over the OS. |
| Video decoding and picture | Keep actual decoder/transport/capability distinct from requested quality, app rendering filters and native display processing. Where the decoder accepts a supported choice, confirm or reject from actual engine state. A selector with no validated engine effect stays out of the production controls. |
| Source, device and storage actions | Preserve the existing source, native-device and filesystem entry points. Distinguish permission, connected/present status and saved config. Checking one does not prove the others. Never ask for broader permissions to complete a Settings preview. |

## Setup handoff and acceptance

[Onboarding Phase 01](ONBOARDING-PHASE-01-LEDGER.md) links to these permanent owners and resumes the correct same-profile checkpoint. Easy Setup exposes optional routing and straightforward defaults; Advanced Setup mirrors applicability and explains unsupported features. Neither builds a second hardware workflow. Establish shared preference/model, declared capability, checked native action and readback first. Only then expose the corresponding Setup or Settings UI.

For each goal, verify opening by navigation and search, focus on the real row, normal Back and reload, unsupported and failed-save copy, and dual-profile permission boundaries. Test Settings at 200%, phone touch, desktop keyboard and TV-shaped focus. Installed-device, physical controller and native audio/display acceptance are separate. Existing grouped Settings evidence in the [Shell and Settings report](../../release/v0.6.2-shell-settings.md) supports category layout and keyboard navigation, not a mounted deep link or native output. In particular, the advertised Privacy and Input Profile anchors need exact focus checks as production work. Follow the [capability matrix](../../INTEGRATION-CAPABILITY-MATRIX.md) for existing support boundaries and the [remediation plan](VISUAL-REMEDIATION-PLAN.md) for KUI-AUD-013. No functionality or permissions changed in this design handoff.
