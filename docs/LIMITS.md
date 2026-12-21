# Limits

Not covered:

- **Vendored code.** Copied or bundled libraries are not seen; only lockfile entries are.
- **Base images.** Container base layers and OS packages are not analysed.
- **Reachability.** An exposed dependency is reported as exposed whether or not the vulnerable code is reachable.

Also:

- The Archaeologist reads npm lockfiles (v2/v3) only. Other ecosystems, vendored code, base images and reachability are not covered.
- Without `HZ_SAMPLE_DIR`, `HZ_TIRION=real` and `HZ_PUBLISH=1`, the Fixer and Verifier run their mock paths (deterministic, no git, no network). The mock merge is recorded as `how: mock`.
- The sample app's own tests check only that `package.json` and `package-lock.json` agree. Real behaviour tests need an install, which the crew never does.
- The feed is a replay of real historical advisories (CISA KEV and OSV). Live feeds are not implemented.
- Deadlines are a template, not guidance. A human files anything with a regulator.
- No model run was done; Omega agents are a stub shell.
