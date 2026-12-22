# Limits

Covered only in part (static, from the files at each release tag, git clone only; without a clone each reports `unknown`):

- **Vendored code.** Detected: a `package.json` outside `node_modules` that names the affected package at a version in an affected range. Not detected: copies without a `package.json`, renamed or modified copies, bundled or minified code, git submodules, symlinks. Vendored copies get no automatic fix.
- **Base images.** Detected: the `FROM` images of `Dockerfile` / `Containerfile` files, flagged when there is no `@sha256:` digest. This is an inventory, not a CVE scan: base layers and OS packages are not analysed. `ARG` values are not expanded, and images named in compose, CI or Kubernetes files are not listed.
- **Reachability.** Detected: an `import`, `export ... from`, `require` or literal `import()` of the package or a subpath in JS/TS files outside `node_modules`. It is an import signal from a text scan, not call-graph proof: it does not say the vulnerable code runs, and an exposed dependency stays exposed when it is `not-imported`. Not detected: non-literal `require`/`import()`, use from `.vue`, `.svelte`, `.astro` or HTML files, from package.json scripts, CLIs or config strings, and use through another dependency (the normal case for transitive packages).

Also:

- Exposure status comes from npm lockfiles (v2/v3) only. Other ecosystems are not covered.
- Without `HZ_SAMPLE_DIR`, `HZ_TIRION=real` and `HZ_PUBLISH=1`, the Fixer and Verifier run their mock paths (deterministic, no git, no network). The mock merge is recorded as `how: mock`.
- The sample app's own tests check only that `package.json` and `package-lock.json` agree. Real behaviour tests need an install, which the crew never does.
- The unattended run uses a replay of real historical advisories (CISA KEV and OSV). Live mode is separate: it looks up only the newest 50 KEV entries, analyses one package per advisory, and misses a GHSA record that OSV does not link from the CVE. A `last_affected` bound is not applied, so exposure can be over-reported.
- Deadlines are a template, not legal advice. 24 h and 72 h follow CRA Article 14(2) for actively exploited vulnerabilities in products in scope. The final report, due 14 days after a corrective measure is available, does not run from awareness and is not on the clock board. Awareness is a human and legal judgement. A human files anything with a regulator.
- The Omega agents only comment. On qwen2.5:3b their text is often wrong, and handoffs chosen by the model rarely reach all five agents.
- The Groq rung is tested with a fake binary only.
