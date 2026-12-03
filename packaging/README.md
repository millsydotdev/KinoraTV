# Kinora Store & Package Distribution (`packaging/`)

This directory holds the distribution manifests generated and maintained for Linux package stores:

- `packaging/aur/`: Arch User Repository (`kinora-bin`) `PKGBUILD` and `.SRCINFO`.
- `packaging/flathub/`: Flathub (`io.github.millsydotdev.kinora`) Flatpak manifest, desktop entry, AppStream metainfo XML, and `flathub.json`.

Both targets are updated automatically by `.github/workflows/store-publish.yml` after every published GitHub Release (or manually via `workflow_dispatch`), using `scripts/generate-store-manifests.mjs`.

## Regenerating Manifests Locally

```bash
node scripts/generate-store-manifests.mjs \
  --version 0.6.1 \
  --deb-sha256 <sha256-of-Kinora_0.6.1_amd64.deb> \
  --license-sha256 <sha256-of-LICENSE-at-tag>
```

## AUR (`kinora-bin`) Setup & Enablement

Automated AUR pushes are gated by the GitHub Actions repository variable `AUR_PUBLISH_ENABLED=true` (disabled by default while AUR registrations/submissions are temporarily closed). Even while paused, every release generates verified `PKGBUILD` and `.SRCINFO` files so Arch Linux users can install directly with `makepkg -si` inside `packaging/aur/`.

When AUR reopens:

1. Create or log into your AUR account at `https://aur.archlinux.org/`.
2. Open your AUR account profile and paste the generated deploy public key (`~/.config/kinora-release-keys/aur_ed25519.pub`) into the **SSH Public Key** field.
3. Confirm the matching private key is saved in GitHub Actions secret `AUR_SSH_PRIVATE_KEY`.
4. Enable automated AUR publishing with `gh variable set AUR_PUBLISH_ENABLED --body true`, then run `.github/workflows/store-publish.yml` with `publish_aur=true` (or publish the next GitHub Release on `main`). The workflow pushes `PKGBUILD` and `.SRCINFO` directly to `ssh://aur@aur.archlinux.org/kinora-bin.git`.

## Flathub (`io.github.millsydotdev.kinora`) Submission & Updates

1. Fork `flathub/flathub` into `millsydotdev/flathub` and push a new branch from `new-pr` containing:
   - `io.github.millsydotdev.kinora.yml`
   - `io.github.millsydotdev.kinora.desktop`
   - `io.github.millsydotdev.kinora.metainfo.xml`
   - `flathub.json`
2. Open a pull request against `flathub/flathub` targeting the `new-pr` branch.
3. Wait for Flathub's automated build bot and maintainer review.
   - Note: Because Kinora is MIT licensed, a Flathub reviewer may ask for a from-source build using `flatpak-cargo-generator` and `flatpak-node-generator` rather than unpacking the upstream `.deb`. If requested, add the generated offline `cargo-sources.json` and `node-sources.json` to the Flathub repository.
4. After acceptance, Flathub creates `github.com/flathub/io.github.millsydotdev.kinora`. Ongoing releases are picked up automatically by Flathub's external-data-checker (`x-checker-data`) and can also be synced directly by `.github/workflows/store-publish.yml` when `FLATHUB_TOKEN` is configured.
5. Verify your developer identity at `https://flathub.org/apps/io.github.millsydotdev.kinora` via your GitHub account (`millsydotdev`) to earn the Flathub Verified badge.
