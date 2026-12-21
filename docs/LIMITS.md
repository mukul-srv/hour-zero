# Limits

Not covered:

- **Vendored code.** Copied or bundled libraries are not seen; only lockfile entries are.
- **Base images.** Container base layers and OS packages are not analysed.
- **Reachability.** An exposed dependency is reported as exposed whether or not the vulnerable code is reachable.

Also:

- The Archaeologist, Fixer, Verifier, Tirion wrapper and Sonar gate are mocks that read the seed's `expected` blocks.
- The feed is a replay of real historical advisories (CISA KEV and OSV). Live feeds are not implemented.
- Deadlines are a template, not guidance. A human files anything with a regulator.
- No model run was done; Omega agents are a stub shell.
