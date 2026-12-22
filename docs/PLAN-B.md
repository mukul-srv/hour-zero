# Plan: Person B modules

Scope from `03-HANDOFF-for-teammate.md` section 3: replace the typed mocks for the Archaeologist, Fixer, Verifier, Tirion wrapper and Sonar gate. A's modules (orchestrator, Watcher, Scribe, ledger, state) change only where a signature must change, and only by one line.

Contract rules kept in every phase: JSON in, JSON out, idempotent (resume may replay a step), no hidden state outside `state/store.ts`.

## Phases (one branch and one PR each, stacked: #4 <- #5 <- #6 <- #7 <- #8 <- #9)

| # | Branch | Delivers | Done when |
|---|---|---|---|
| 1 | `b/plan-and-sample-fixtures` | this plan; static fixtures of the sample app (`fixtures/sample-app/<tag>/`), one per release, generated from `data/advisories.seed.json` `releases`; `scripts/build-sample-repo.sh` builds a local git repo with tags `v0.9.0`, `v1.0.0`, `v1.1.0` and branches `release/1.0`, `release/1.1` | fixtures match the seed pins; CI green |
| 2 | `b/archaeologist` | real lockfile analysis: reads `package-lock.json` at each tag (from a git clone via `git show <tag>:package-lock.json`, else the fixtures), finds every install path of the package, semver range match, prod vs dev role from the lockfile `dev` flag, fix hint per major line | output equals the seed `expected.perRelease` for all 10 items, including decoys and the duplicate; no network, no install |
| 3 | `b/tirion-wrapper` | `src/tirion/run.ts` wraps `tirion --prompt` with `spawnSync`: no TTY, timeout, captured stdout/stderr, exit code; refuses any prompt that would install without `--ignore-scripts`; deterministic mock when `HZ_TIRION=mock` or the binary is missing | unit tests with a fake `tirion` binary |
| 4 | `b/fixer` | real fixer against a git checkout of the sample app: branch `hz/fix-<pkg>-<tag>` from the release branch, Tirion edits the pin, the fixer checks only `package.json` and `package-lock.json` changed, records `git diff --stat`, pushes and opens a PR when `HZ_PUBLISH=1`; reuses an existing branch; no fix PR for end-of-support releases; `needsHuman` for a major bump; `supersedes` the older open fix | tests against a temp repo built by phase 1 |
| 5 | `b/verifier-gate` | `src/sonar/gate.ts` reads SonarQube Cloud `api/qualitygates/project_status` for the PR (token from `SONAR_TOKEN` only); verifier runs the sample app tests in the fix branch (`npm test --ignore-scripts`); merge only when `testsPassed && sonarGate === 'OK' && !needsHuman`; the verifier is the only code that calls `gh pr merge` | merge rule tests, fake API server test |
| 6 | `b/docs-open-questions` | `docs/OPEN-QUESTIONS.md` answers for Tirion and Sonar, README section for B modules, run instructions | docs reviewed |

## Safety (from the handoff, section 4)

- v0.9.0 is analysed statically only. Nothing here runs `npm ci` or `npm install` at any tag; the verifier runs only `npm test --ignore-scripts` on supported release branches.
- No keys in the repo. `SONAR_TOKEN` and `GITHUB_TOKEN` come from the environment.
- Agents draft. A human files anything with a regulator.

## Not done here (needs a person with the accounts)

- Publishing `hour-zero-sample-app` to GitHub and importing it into SonarQube Cloud. `scripts/build-sample-repo.sh` builds the repo locally; pushing it is a manual step.
- Installing Tirion and the headless smoke test.
