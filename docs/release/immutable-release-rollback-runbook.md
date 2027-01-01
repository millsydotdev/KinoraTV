# Immutable release publication and recovery

This runbook accompanies the fail-closed release publication guard. It does not authorize a release, signing, workflow dispatch, or a remote settings change.

## Publication rules

- A version tag and its published release are immutable. Never move or recreate a tag, delete release assets, edit a published release's title or notes, or upload with `--clobber`.
- Create a draft only after the existing verified build gates have passed. Upload the signed platform assets, signature sidecars, checksums, and SBOM to the draft. The workflow compares the release API inventory with independently downloaded asset bytes and the current verified candidate before making the release public.
- If a draft upload is interrupted, a retry may upload only missing names after every present asset has been downloaded and its bytes match the candidate. A mismatch, unexpected asset, duplicate name, source commit mismatch, or release metadata mismatch stops the workflow. Do not repair a published release in place.
- After the non-manifest release is public, preserve the existing HTTP reachability check. Publish `latest.json` last, without replacement, and download it again for byte-for-byte verification before checking its version and source commit.
- Re-running an already complete exact release is a no-op. A partial published release is a hard stop for owner review; the workflow does not delete or replace anything.

## Operator recovery

1. Stop the failed run and preserve the tag, release object, all assets, workflow logs, and any successful verification artifacts. Do not retry a collision or delete a partial release.
2. For a proposed rollback, select a previously published **stable** release only when its retained successful verification receipt identifies the same tag and source commit. Download every release asset and compare its bytes and SHA-256 values with the retained receipt; independently validate the signed package and updater manifest with the repository's release verification tooling. A draft, prerelease, partial release, missing receipt, mismatched tag/commit, or byte mismatch is ineligible.
3. The local helper reports only whether supplied receipt fields and asset bytes match. It does not authenticate a run or artifact, prove tag immutability, or verify a signature by itself. Verify the retained receipt's provenance through the authorized GitHub run/artifact record before a human reviewer calls the release eligible. The helper never changes a channel or installs a prior build. Obtain the normal owner approval and use a new higher version/tag built from the known-good source commit, with fresh ordinary CI, signatures, checksums, and the same latest-manifest-last sequence. Preserve the original release for audit and rollback history.
4. If a partial published release or a bad updater manifest already exists, keep it intact and ask the release owner to decide the client-facing response. Do not automatically repoint feeds, rewrite a release, or publish a corrective artifact from an unverified run.

## Verification boundary

The guard is a local preflight and workflow-source safeguard. It does not establish GitHub branch/tag rules, environment reviewers, effective token permissions, successful target-platform builds, cryptographic validity of a real release, or a signed staging update. Those require their own exact-SHA and authorized-host evidence.
