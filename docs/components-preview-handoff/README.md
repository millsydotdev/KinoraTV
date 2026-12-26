# Components preview source handoff

This is unfinished development source, not a component acceptance or production
integration. The runnable preview contains the consolidated V6.4.5 implementation
and compatible Switch, Play hold-cancellation and Checkbox rim fixes. All
applicable upstream MIT license and attribution files are retained in source.

The exact remaining source candidates are preserved here for the cloud component
worker to reconcile. They are not compiled or imported by the application. Each
payload is independently Base64-encoded to preserve exact patch bytes and
whitespace; `manifest.json` lists the decoded size, SHA-256 and intended role.
Decode into a disposable directory and verify the manifest before inspecting or
applying any candidate.

- Carousel: apply the V2, V3.1 and V4 source chain only against its verified
  preimages; the current candidate files provide the exact corresponding source.
- Slider: V4.2 is cumulative against the original preview baseline, with V4.3
  incremental. Reconcile the overlapping V6.4.5 files rather than overwriting.
- Menu: the frame trace overlaps Carousel engine work. The readiness operator is
  a comparison tool, not a component.
- Toast and Play: isolated visual trials remain source-only until matched tests.

No screenshots, local paths, reference artwork, private data, build outputs or
dependencies are included. No superiority, runtime or release pass is implied.
