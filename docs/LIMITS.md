# Limits

Covered only in part (static, from the files at each release tag, git clone only; without a clone each reports `unknown`):

- **Vendored code.** Detected: a `package.json` outside `node_modules` that names the affected package at a version in an affected range. Not detected: copies without a `package.json`, renamed or modified copies, bundled or minified code, git submodules, symlinks. Vendored copies get no automatic fix.
- **Base images.** Detected: the `FROM` images of `Dockerfile` / `Containerfile` files, flagged when there is no `@sha256:` digest. This is an inventory, not a CVE scan: base layers and OS packages are not analysed. `ARG` values are not expanded, and images named in compose, CI or Kubernetes files are not listed.
- **Reachability.** Detected: an `import`, `export ... from`, `require` or literal `import()` of the package or a subpath in JS/TS files outside `node_modules`. It is an import signal from a text scan, not call-graph proof: it does not say the vulnerable code runs, and an exposed dependency stays exposed when it is `not-imported`. Not detected: non-literal `require`/`import()`, use from `.vue`, `.svelte`, `.astro` or HTML files, from package.json scripts, CLIs or config strings, and use through another dependency (the normal case for transitive packages).

Also:

- The release crew determines exposure from npm lockfiles (v2/v3) only. The [platform pilot](PLATFORM.md) can draft changes for other ecosystems. A draft is not a verified fix.
- Without `HZ_SAMPLE_DIR`, `HZ_TIRION=real` and `HZ_PUBLISH=1`, the Fixer and Verifier run their mock paths (deterministic, no git, no network). The mock merge is recorded as `how: mock`.
- The sample tests check service status aggregation and manifest/lockfile consistency. They never install or execute the historical npm dependencies. Real targets including this sample are proposal-only by default. `HZ_PUBLISH=1` alone cannot authorize merging. The [opt-in gate](VERIFICATION.md#release-crew-merge-policy) needs a trusted, release-specific repair probe; Hour Zero cannot determine whether that probe covers the relevant runtime behavior.
- `npm test -- test/fixtures.test.ts test/disposable-go.test.ts` runs the sample in a disposable clone and a Go invoice CLI in a temporary copy (Go 1.20+; the Go test skips if Go is absent). The Go workspace maps exact versions to local modules without downloading packages. Both proposed upgrades fix half-cent rounding, but one gives a cent too much discount on smaller fractions. The test checks both outputs and reverses each patch. This is controlled test evidence, not an automated production gate or a test of public releases.
- The unattended run uses a replay of real historical advisories (CISA KEV and OSV). Live mode is separate: it looks up only the newest 50 KEV entries, analyses one package per advisory, and misses a GHSA record that OSV does not link from the CVE. A `last_affected` bound is not applied, so exposure can be over-reported.
- Deadlines are a template, not legal advice. 24 h and 72 h follow CRA Article 14(2) for actively exploited vulnerabilities in products in scope. The final report, due 14 days after a corrective measure is available, does not run from awareness and is not on the clock board. Awareness is a human and legal judgement. A human files anything with a regulator.
- The Omega agents only comment. On qwen2.5:3b their text is often wrong, and handoffs chosen by the model rarely reach all five agents.
- The Groq rung is tested with a fake binary only.
