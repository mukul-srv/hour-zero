# Hour Zero · Local platform pilot

This is a post-event, read-only path alongside the original npm crew. It reads manifests, not application code. It does not install packages, execute target projects, publish PRs, merge, deploy or file reports. No GitHub, OSV or notification requests occur in `pilot`.

## Public demo without connected accounts

Use the synthetic pilot dashboard and `npm run platform -- preview` for labeled Slack, Teams and Jira examples. No accounts, saved state, webhooks or tokens are required for previews. Keep dashboards, reviews, histories, logs and backups private. For a public demo use only a fresh synthetic dashboard without reviewer data, never an operator’s evidence directory. Review commands shown on the page are local instructions, not public approval controls. Real approvals need a separate authenticated service, reviewer permissions and durable audit records. Live notifications need only the destination you choose; see [delivery setup](platform-delivery.md).

## Run the pilot

From the project root, using Node 22.18+ with built-in `node:sqlite` and the README setup:

```sh
npm run platform -- pilot
npm run platform -- verify
```

Open the printed `dashboard.html` locally. Select a repository, filter by status and expand a finding. Expect **two synthetic repositories, five findings, three proposed changes**. The Python advisory offers two fixes; the proposal selects the 3.2.5 backport. Go and Maven also have reviewable pins. The npm integrity lock and major-only container upgrade stay blocked.

To exercise the operator workflow, substitute the 24-character key shown in the dashboard and your handle:

```sh
npm run platform -- review KEY approved REVIEWER
npm run platform -- review KEY rejected REVIEWER
```

Use one decision, not both. This records an unauthenticated local attestation, **not** an authorization to merge. The CLI prints a new snapshot after each decision. Keys bind the repository, ref, revision, finding and proposal. A changed patch needs fresh review; identical inputs retain the latest decision. A blocked proposal cannot be approved. Protect the state directory with OS permissions. Do not serve it over HTTP.

## Scan your own trusted local checkout

Create a JSON array in the format of [targets.json](../fixtures/platform/targets.json). Each `directory` resolves relative to the targets file. `repo` and `ref` are operator-supplied labels, not proof that the directory is checked out at that ref. The local revision is a digest of manifest paths and contents. Optionally set `manifestSha256` on a local target to the lowercase revision from an independently trusted snapshot. Mismatch, missing manifests or snapshot warnings stop that scan. `local-manifests-pinned` proves only equality of collected manifest inputs, not checkout identity, unscanned code or release provenance. Verify signed releases independently. Rescan before review; review reads saved evidence, not the working tree. Local attestations stay in the private dashboard, report and history, not the SBOM or regulatory draft. Before sharing, require authenticated revision-bound approvals, read-only viewer access, separate publishing credentials, TLS and tested rotation; this CLI provides no such service. Use one directory per release and a distinct output directory for each environment. For example in PowerShell:

```powershell
$env:HZ_PLATFORM_DIR = 'work/my-local-assessments'
npm run platform -- scan --targets fixtures/platform/targets.json --catalog fixtures/platform/advisories.json --every 900
```

Omit `--every` for one pass. The optional interval is 60–86400 seconds after completion. Ctrl+C stops polling. Every pass reloads targets and the [exact-version catalog](../fixtures/platform/advisories.json). An empty catalog or no matches does not establish safety. The scan is static: see [supported input formats](platform-inventory.md). Use trusted configuration and private work directories outside the scanned trees. No permissions or data from the original publication run are required.

## Evidence and remediation

`HZ_PLATFORM_DIR` defaults to `work/platform`. `latest.json` points at an immutable-by-convention generation. Keep the same directory to preserve first observation per repository and advisory ID. A SQLite writer lock prevents concurrent changes and releases on process exit. A failed assessment leaves the last complete generation in place; check timestamps and errors. Aborted `.pending-*` folders are never read. Provide disk retention and monitoring before running continuously.

- `dashboard.html` is a standalone filtered snapshot. `report.json` records findings, proposals, warnings and decisions. Review the latest snapshot, not an old browser tab.
- `sbom.cdx.json` is a CycloneDX 1.5 component inventory, not a full dependency graph. Dockerfile base images are not a scan of installed OS packages or image layers. Supply exact image matches in the local catalog.
- `regulatory-draft.json` contains indicative 24/72-hour deadlines, remaining human inputs and scope caveats. It does not determine legal awareness, exploitation or reportability. Humans decide what to file. The final-report clock requires a corrective measure date.
- `*.patch` and `*.check.cjs` accompany eligible cases. Inspect them privately. [Patch, regression and rollback procedure](platform-remediation.md). These select published compatible-looking pins, not arbitrary source-code backports. The tests verify manifest bytes, not runtime compatibility. Use isolated CI before adoption.
- `hashes.json` covers outputs. `verify` checks the latest generation against the local pointer. This detects changes, not malicious replacement of both state and hashes. Archive a trusted copy separately. Treat exports as sensitive: names, paths, findings and diff context may be private. Do not publish bundles. Common credential patterns block patching but are not a complete secret scanner.

## Hosted dependency monitor

[monitor.yml](../.github/workflows/monitor.yml) checks this repository's root `package-lock.json` on `main` every six hours, or on manual dispatch. It downloads the public npm advisory database and matches it on the runner, so no dependency names are sent to OSV. The scan job has read-only access and excludes `runs/` from checkout. On relevant changes to `main`, it also refreshes the demo. A separate job stages three static demo files plus `metrics.json` (component count, match count, timestamp and run URL only). Only the final Pages deployment job can publish. No evidence bundles, patches or package lists are published. An incomplete scan leaves the previous timestamp intact; a verified match updates the counts and fails the monitor. A failed job means an advisory matched, coverage was incomplete or the scan itself failed. Each run starts fresh, so it keeps no first-seen dates or review decisions. To stop it, disable the workflow in GitHub Actions.

## Deeper offline checks

For resolved transitive packages beyond the pilot’s manifest subset, run the following against a trusted source tree with complete lockfiles or an exported local image archive. Use OSV-Scanner v2.8.1 (the release pinned by the monitor) and provision the relevant offline databases first. These checks do not execute the image or install dependencies. Keep JSON reports private.

```sh
osv-scanner scan source --offline --recursive --all-packages --format json --output-file dependencies.json ./checkout
osv-scanner scan image --offline --archive --all-packages --format json --output-file image.json ./image.tar
```

Treat errors and missing ecosystems as unknown coverage. Review the extracted inventory against the expected OS and application packages; absence of matches does not establish runtime reachability. These are separate checks, not part of the scheduled npm job.

## Optional live adapters — off by default

These are setup instructions, not a live deployment. Use a separate `HZ_PLATFORM_DIR` and obtain approval before enabling them.

1. Register a private GitHub App with **Contents: read-only** and metadata access. Disable webhooks; the worker polls. Install on selected repositories only. Set `HZ_APP_ID`, `HZ_INSTALLATION_ID`, `HZ_APP_KEY_FILE` (path to the protected PEM outside the project). One installation per worker. Omit `directory` on remote targets. Include only authorized `owner/repo` and explicit `ref` values. Each scan mints a read token scoped to one repository and reads its pinned commit tree. Truncated trees fail. Use small repositories: max 100 manifests, 4 MB per file, 16 MB total.
2. `scan --targets FILE --github --catalog FILE` uses GitHub but no OSV. Adding `--osv` sends package names, ecosystems and versions, including possible private names and proposed versions, to the public OSV API. It may be used without a catalog for non-OCI packages. OCI requires a local catalog. Review data sharing and rate limits first.
3. For continuous monitoring run `npm run platform -- scan --targets FILE --github --osv --catalog FILE --every 3600` under your service manager. No delivery is automatic. One failed lookup aborts that pass rather than claiming the target is clean.
4. Configure [Slack, Teams Workflows or Jira Cloud](platform-delivery.md) only after reviewing the findings and arranging a protected dashboard location. `npm run platform -- notify --send` explicitly sends the latest undecided cases. Keep credentials out of the repository. The platform CLI reads process environment variables, not `.env` files.
