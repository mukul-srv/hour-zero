# Limits

Covered only in part (static, from the files at each release tag, git clone only; without a clone each reports `unknown`):

- **Vendored code.** Detected: a `package.json` outside `node_modules` that names the affected package at a version in an affected range. Not detected: copies without a `package.json`, renamed or modified copies, bundled or minified code, git submodules, symlinks. Vendored copies get no automatic fix.
- **Base images.** Detected: the `FROM` images of `Dockerfile` / `Containerfile` files, flagged when there is no `@sha256:` digest. This is an inventory, not a CVE scan: base layers and OS packages are not analysed. `ARG` values are not expanded, and images named in compose, CI or Kubernetes files are not listed.
- **Reachability.** Detected: an `import`, `export ... from`, `require` or literal `import()` of the package or a subpath in JS/TS files outside `node_modules`. It is an import signal from a text scan, not call-graph proof: it does not say the vulnerable code runs, and an exposed dependency stays exposed when it is `not-imported`. Not detected: non-literal `require`/`import()`, use from `.vue`, `.svelte`, `.astro` or HTML files, from package.json scripts, CLIs or config strings, and use through another dependency (the normal case for transitive packages).

Also:

- Exposure status comes from npm lockfiles (v2/v3) only. Other ecosystems are not covered.
- Without `HZ_SAMPLE_DIR`, `HZ_TIRION=real` and `HZ_PUBLISH=1`, the Fixer and Verifier run their mock paths (deterministic, no git, no network). The mock merge is recorded as `how: mock`.
- The sample app's own tests check only that `package.json` and `package-lock.json` agree. Real behaviour tests need an install, which the crew never does.
- The feed is a replay of real historical advisories (CISA KEV and OSV). Live feeds are not implemented.
- Deadlines are a template, not guidance. A human files anything with a regulator.
- No model run was done; Omega agents are a stub shell.
