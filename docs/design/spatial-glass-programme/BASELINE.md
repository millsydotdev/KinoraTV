# Stage 00B baseline

- Initial branch: `codex/audit-10-10`
- Initial local and `origin/v0.6.2` commit: `8db6463d629bb1daf848bfcc224dad1395dba773`
- Application version: `0.6.2`
- Checkout was dirty with existing application, Rust, Android, test, config, and documentation work. The owner authorized consolidating it.
- The real-user archive `.local/evidence/Kinora_COMPLETE_UI_Evidence.zip` was excluded because it contains personal sources/profile data; it was left untouched.
- Large evidence archives and 72 historical gallery PNGs are kept outside normal Git history.

The captured frontend was a Chromium Vite production preview, not Tauri. Its latest capture build hash is recorded in the manifest. After publication, a production build must be compared against that hash to establish content equivalence; this does not make the screenshots post-commit captures.

## Stage 01 starting point

- Inspection date: 2026-12-04.
- Branch: `v0.6.2`.
- Local `HEAD` and fetched `origin/v0.6.2`: `93f3d00cd0ffe6159b987fcdd3d55983ca98cf88`.
- Working tree was clean before Stage 01 edits.
- Application version remains `0.6.2`.
- The Stage 00B accepted baseline does not close the exhaustive visual audit. Its current open UI-state checklist is reconciled in `UI-STATE-CHECKLIST.json`; the archived capture manifest remains unchanged as historical provenance.
- Stage 01 uses sanitized catalog fixtures in the Chromium Vite production preview. It does not load the owner's real profiles, sources, playback sessions or private evidence archive.
