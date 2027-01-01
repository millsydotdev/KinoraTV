# Local CI qualification

Run the lightweight edit gate while changing files:

```sh
npm run ci:local:fast
```

It executes the existing pre-commit hook, including the staged repository guard, staged operator syntax/contracts, and the existing related type and frontend checks. It does not qualify a push.

Before pushing the canonical development branch, run:

```sh
npm run ci:local
```

The full command requires an exact clean committed candidate, Node.js 22, npm 10+, at least 12 GiB free disk on both checkout and evidence volumes, 8 GiB available memory after cgroup limits, 4 available CPUs after cgroup quota, and scratch throughput of at least 8 MiB/s. It takes one host-wide heavy-run lock in `/tmp`, so separate checkouts on the same machine cannot launch overlapping full runs. It does not remove stale locks, install packages, install browsers, or request interactive privilege.

The full gate checks `npm ls --all --json` and compares every materialized package path, version, resolved URL, and integrity against the committed `package-lock.json` and `node_modules/.package-lock.json`; missing required packages and extraneous installed packages fail. It then runs the existing `scripts/ci-local.sh` chain. It also makes the existing qualified real Chromium visual suite and the separate P01 production-route mount witness mandatory, followed by the existing Linux WebKitGTK fixture-only native smoke. Provide already-approved tools through `KINORA_CHROMIUM`, `PW_REQUIRE` (private tool root whose `node_modules/playwright-core/package.json` is exactly 1.55.0), `KINORA_NATIVE_DRIVER_BIN`, and `KINORA_DISPOSABLE_NATIVE_RUNNER=1` on a dedicated disposable Linux runner. The existing qualified runner still requires passwordless network-namespace support and keeps the Chromium sandbox enabled. Missing tools, unavailable sandbox isolation, resource shortfalls, a dirty candidate, test skips, or any nonzero gate result mean **NOT QUALIFIED**.

Evidence is written into a mode-0700 directory outside the checkout. Set `KINORA_LOCAL_CI_EVIDENCE_PARENT` to a persistent owner-private directory when evidence must survive the session. The receipt binds the commit, tree, lockfile digest, runtime, resource measurements, commands, and gate results. A green local receipt means local qualification only; GitHub-hosted CI remains required.

## Hosted-only gates

This local entry point does not claim to run GitHub secret scanning/CodeQL, Docker Buildx and Trivy workflows, Android TV or Remote signing/build matrices, Linux package/multi-platform release jobs, publication workflows, physical-device/assistive-technology acceptance, or acoustic output certification. Those remain required hosted or device gates. No local result can turn an unrun hosted gate into a pass.
