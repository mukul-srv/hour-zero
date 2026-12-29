# Verify a change in an unfamiliar repository

This is an opt-in CI gate, separate from the historical npm crew and the read-only monitor. It compares two committed revisions. It does not publish, merge, or label a repository safe. A passing result applies only to the approved probes, image and revisions in that report.

## Prepare a baseline

From a trusted Hour Zero checkout with Node 22.18+ and `npm ci --ignore-scripts`:

```sh
npm run --silent verify-app -- discover ../my-app
npm run --silent verify-app -- suggest ../my-app
```

Discovery reads files, not shell scripts. Review the profile for omitted projects, unusual build tools and missing contracts. [Suggestions](behavior-suggestions.md) are drafts. A maintainer must check expected outcomes against business requirements, then commit the approved probes and `.hourzero.json` **on the protected baseline first**. Protect both through code review. Never take the policy or the verifier from the candidate.

Prepare a trusted, secret-free Linux image containing `sleep`, `tar`, the required runtimes and any offline caches, browsers, fixtures or test tools. Pin its digest. Preload the image locally with `docker pull` before using `compare`. The following example uses a Node image and expects an application with two existing probe scripts:

```json
{
  "version": 1,
  "image": "node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400",
  "allowedFiles": ["src/discount.cjs"],
  "checks": [
    {"id":"normal-order", "kind":"behavior", "argv":["node","checks/normal-order.cjs"], "expectedStdout":"due=901\n"},
    {"id":"rounding", "kind":"repair", "argv":["node","checks/half-cent.cjs"], "baselineExit":10}
  ]
}
```

- Use exact repository-relative paths, not globs. Keep tests, policy and CI files outside the allowed set. Never allow a candidate to edit the harness that judges it. For sensitive checks put the harness in the read-only image and call it by absolute path.
- Put optional `setup` checks first. They run once per side. `argv` is an argument vector, not a shell string. Optional `cwd` is relative to the app root, and `timeoutMs` defaults to 60,000 (maximum 300,000). Test multiple packages with separate `cwd` values.
- A `behavior` check must succeed before and after, with identical stdout. Use a trusted wrapper to assert results and emit a stable summary, not timestamps or test durations. `expectedStdout` is exact, including trailing newlines. Verify key business flows and state changes, not just startup.
- A `repair` check must return the dedicated `baselineExit` (3–124) **only** for the known defect, zero only for the correct result and a different code for unexpected failures. If supplied, `expectedStdout` applies to the repaired result. Require a specific failure, not any crash.
- Probes run twice per side in the same workspace. Reset test data between calls. Make network services local to that sandbox. Use synthetic data. Two matching results can detect some flakiness, not prove determinism.

## Verify an upgrade

Use a manually prepared candidate or a [native remediation draft](native-remediation.md). Review the diff, create a separate candidate commit and use two clean, dedicated Git checkouts. Do not use a live development tree with ignored files. The reviewed baseline can pin an exact dependency transition, for example:

```json
{
  "allowedFiles": ["package.json", "package-lock.json"],
  "dependency": {"path":"package-lock.json", "name":"example", "from":"1.2.3", "to":"1.2.4"}
}
```

These fields replace `allowedFiles` in the full policy above. For changed manifests recognized by the platform inventory, the transition is required. The selected manifest must resolve the named package unambiguously without inventory warnings on both sides. This checks declared versions, not what the program loaded. Install from a prepared offline cache and verify runtime behavior. Other formats require a maintainer-supplied probe. One transition per policy; additional changed dependencies still need diff review.

```sh
npm run --silent verify-app -- compare ../baseline ../candidate ../evidence-new
```

`VERIFIED` exits 0. `REGRESSION`, `INEFFECTIVE`, `INCONCLUSIVE`, `UNSUPPORTED` and `REVIEW_REQUIRED` block the gate. Invalid checkouts, policy errors and unavailable sandboxes exit 2. For completed comparisons the optional new directory contains a Markdown summary, JSON report and hash-chained ledger plus head. Check numbers follow policy order. Attempts record exit codes and stdout hashes, not raw application logs. Keep the head independently for tamper detection. Evidence never authorizes merging.

## Release crew merge policy

The standalone command never authorizes a merge. For the release crew, `HZ_PUBLISH=1` permits draft publication, not merging. `HZ_TEST_CMD` is ignored. `mock://` drills remain simulations. To enable unattended merges on a trusted, secret-free repository only:

1. Protect the release branch and require it to be up to date at merge time. Use a dedicated local clone (`HZ_SAMPLE_DIR`) with the matching `release/x.y` ref. Commit the policy above there, **before** proposing a change. Review the exact transition and require a `repair` probe that loads the affected dependency and exercises the defect, plus stable `behavior` checks. Preload the digest-pinned image with offline inputs. Never include credentials in source, probes or image. Target checks run only inside the offline containers; no fallback to host tests.
2. Only a same-major stable upgrade of a single directly pinned npm package is eligible. Both root files must change. The gate checks the manifest, root lock declaration and installation paths (v2/v3), rejecting extra locks, aliases or nested copies of the target, even at the same version. Keep `needsHuman` holds for breaking changes. Pin checks do not prove runtime compatibility; the reviewer owns the probes.
3. Set `SAMPLE_REPO=owner/repository`, `SONAR_TOKEN`, `SONAR_SAMPLE_PROJECT_KEY` for that repository and **both** `HZ_PUBLISH=1` and `HZ_AUTO_MERGE=1`. Configure `HZ_SONAR_WAIT_MS` and `HZ_SONAR_POLL_MS` if needed. The analysis must match the candidate SHA. A legacy green boolean is insufficient. The crew re-runs the comparison before a real merge, checks GitHub's URL, branches, base and head, and submits the tested head as a merge condition. GitHub cannot atomically pin the base with that condition; enforce branch protection.

An acknowledgement is not confirmation. Only `MERGED` on the matching PR and head confirms success. A failed lookup, changed head or unconfirmed action requires reconciliation, not another automatic attempt. Inspect GitHub and the recorded gate before deliberately starting a fresh review. Remove `HZ_AUTO_MERGE` to disable writes by the Verifier, including on resume.

## Repository-owned GitHub Actions

After publishing the engine, replace **both** `ENGINE_COMMIT` placeholders below with the same reviewed full Hour Zero commit ID. Store the caller in the application's default branch. Do not make the engine revision a dispatch input.

```yaml
name: Compare candidate
on:
  workflow_dispatch:
    inputs:
      candidate:
        description: Full candidate commit in this repository
        type: string
        required: true
permissions:
  contents: read
jobs:
  check:
    uses: mukul-srv/hour-zero/.github/workflows/verify-app.yml@ENGINE_COMMIT
    with:
      engine: ENGINE_COMMIT
      candidate: ${{ inputs.candidate }}
```

Dispatch from the protected default branch. The workflow uses that revision as baseline, pulls the reviewed public image and uploads evidence for 14 days. It does not install the target on the host or receive deployment secrets. Use ephemeral runners and verify the reported candidate SHA before acting on results; a manual dispatch is not a required PR status on the candidate.

## Isolation and limits

Snapshots exclude common secret files, VCS metadata and `node_modules`; do not rely on that filter to sanitize data. No symlinks, submodules, hard-linked inputs or snapshots above the 128 MiB archive cap. Containers have no external network, no host mounts, no extra capabilities, a read-only root and limited writable temporary storage. A container shares its host kernel: use disposable VMs for untrusted workloads. The sandbox is not protection against an application deliberately fabricating results. Never use the public demo or monitor to execute arbitrary targets.

For the live integration test, set `HZ_TEST_IMAGE` to the preloaded Node digest above and run `npm test -- test/verification-compare.test.ts`. See [evaluation](verification-evaluation.md) for what was measured.
