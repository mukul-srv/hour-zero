# Offline CLI verification benchmark

Run `node scripts/evaluate-verification.mjs` from the repository root with Node 22.18+ (tested on 24.22.3), host `tar`, Docker Linux containers and both exact images already cached:

- `node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400`
- `postgres@sha256:223efeb196329b55b3b9a13db144956411dbc18e727e59f681c3e0aede6475cf`

No package installation, network access from targets, pulls or credentials required. The script exits nonzero on a mismatch. The host runs the benchmark and production `verify` and `createRunner`; only containers execute the target commands. Temporary snapshots and containers are removed on normal completion or thrown errors.

## Measured results

| Control | Expected decision | Matched |
| --- | --- | ---: |
| Fix invalid invocation; preserve existing operation | VERIFIED | 20/20 |
| Same fix; change output or exit of existing operation | REGRESSION | 20/20 |
| Omit behavior check | UNSUPPORTED | 20/20 |
| Omit repair check | REVIEW_REQUIRED | 20/20 |
| Break candidate shell syntax during setup | INCONCLUSIVE | 2/2 |

The calibrated run took **97.46 seconds** wall time on Windows with Docker, including sandbox creation and cleanup. Four containers, 332 command attempts, no model calls or paid API usage. Local compute and cached image storage are not priced. The 40 missing-check decisions run no target commands. Both setup cases also require evidence of candidate `sh -n` exit 2, not merely any inconclusive decision.

The first run matched 79/82 decisions: npm returned 254 rather than the assumed 1 for a missing prefix, and Yarn printed `undefined` rather than `false` for an unset key. Correcting those fixture expectations changed two npm decisions and one Yarn decision. This is a calibrated regression suite, not a blind accuracy estimate.

## What was tested

The Node image supplies Node, npm, Yarn, semver and which (the latter two bundled with npm). The PostgreSQL image supplies Debian builds of Perl, mawk, sed, grep, coreutils (`cut`), findutils, diffutils, tar, gzip, xz, OpenSSL, dpkg, Bash, dash and glibc (`iconv`). No database starts. The script lists every invocation, baseline repair exit and expected corrected stdout.

Each project has a disposable directory with small input files and shell adapters. A repaired adapter invokes the real CLI successfully instead of making an invalid request. A separate operation either stays unchanged or receives a deliberate mutation, such as changing a selected column. Each non-setup operation runs twice per side. The two image-level setup controls use a shell syntax check, not a full upstream build.

These are **20 CLI projects, not 20 upstream repository patches**. The executables are unchanged. Cases share a sandbox pair per image and some tools share dependencies. This tests the engine and runner with authored checks, not automatic discovery, Git policy, repair generation, vulnerability removal, or behavior outside the observed commands. An untested regression can still pass.
