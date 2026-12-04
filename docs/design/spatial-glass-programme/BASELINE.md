# Stage 00B baseline

- Initial branch: `codex/audit-10-10`
- Initial local and `origin/v0.6.2` commit: `8db6463d629bb1daf848bfcc224dad1395dba773`
- Application version: `0.6.2`
- Checkout was dirty with existing application, Rust, Android, test, config, and documentation work. The owner authorized consolidating it.
- The real-user archive `.local/evidence/Kinora_COMPLETE_UI_Evidence.zip` was excluded because it contains personal sources/profile data; it was left untouched.
- Large evidence archives and 72 historical gallery PNGs are kept outside normal Git history.

The captured frontend was a Chromium Vite production preview, not Tauri. Its latest capture build hash is recorded in the manifest. After publication, a production build must be compared against that hash to establish content equivalence; this does not make the screenshots post-commit captures.
