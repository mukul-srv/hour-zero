# Hour Zero

An overnight crew of Omega agents for the first 24 hours after a vulnerability is announced for a product with several released versions: **Watcher, Archaeologist, Fixer, Verifier, Scribe**.

**This is a readiness tool.** It drafts; a human files anything with a regulator. It does not file anything and makes no claim of legal compliance. Deadlines come from a configurable template (`config/hourzero.config.json`) that must be checked against current guidance.

**The feed is a replay** of real historical advisories from CISA KEV and OSV (`data/advisories.seed.json`), delivered at fixed offsets after T0. It is not a live feed.

## What is real and what is mocked

Real: contracts and JSON schemas, hash-chained ledger, clock, verifier of the chain, crash-safe state and resume, replay feed, Watcher (alias-set dedupe), Scribe, Morning Report, CLI, scripts, tests.

Real since the Person B phases (`docs/PLAN-B.md`):

- **Archaeologist** reads `package-lock.json` at every tag (static, no install) and matches the seed oracle for all 10 deliveries.
- **Fixer** drafts a fix per exposed supported release on `hz/fix-<pkg>-<tag>` through Tirion, checks that only the pin changed, and (with `HZ_PUBLISH=1`) opens a draft PR. End-of-support releases get no PR.
- **Verifier** runs the sample app tests on the fix branch and reads the SonarQube Cloud quality gate for the PR. It is the only code that merges, and only when tests pass, the gate is `OK` and no human is needed.
- **Tirion wrapper** runs `tirion --prompt` headless with a timeout, or a deterministic mock (`HZ_TIRION` unset).

## What runs on Omega, Tirion and SonarQube (honest status)

- **Omega (`@future-agi/omega-*`)**: exposure analysis runs as an Omega workflow with a checkpoint file (recipe 39); the 10-minute heartbeat and hourly Scribe tick come from the recipe 41 scheduler. The five roles are **not** yet separate Omega agents with `defineTeam` handoffs: the roles are deterministic code, and no handoff chain is logged. This was cut on schedule (`docs/DECISIONS.md`). Ledger, state file and step keys are the second line of defence for crash recovery.
- **Tirion**: the Fixer calls `tirion --prompt` headless with one exact `npm install <pkg>@<ver> --save-exact --package-lock-only --ignore-scripts` command, then a diff guard (only `package.json` and `package-lock.json` may change). Ladder: Tirion, Tirion retry, 7b (only if measured fast enough), Groq (only if `GROQ_API_KEY` is set), deterministic fallback. The rung that worked is stored as `how` in the fix ledger entry. With the local 3B model, Tirion made no change in the dry run, so fixes land through the deterministic fallback and are marked `needsHuman`.
- **SonarQube Cloud**: this repo is gated by it in CI. The Verifier reads the PR quality gate of the sample app; with no analysis the gate is `NONE` and nothing merges ("gate unavailable, merge blocked"). The sample app has no Sonar project yet (`docs/BLOCKERS.md` B5).
- **Model**: `qwen2.5:3b` through Ollama, local. It is unreliable at edits, so code verifies every result.
- **AI tools used to build this repo**: Tirion, Ollama (qwen2.5:3b), and Claude (via Claude Code / Tirion). Author to confirm.

This is a readiness tool, not legal advice. Humans file anything with regulators.

See `docs/OPEN-QUESTIONS.md` and `docs/LIMITS.md`.

## Setup

Node 22.18 or newer.

```
npm install --ignore-scripts
cp .env.example .env   # placeholders only; .env is gitignored
npm run typecheck && npm run lint && npm test
```

Install only with `--ignore-scripts`. Never run `npm ci` or `npm install` against a sample-app lockfile; analysis of those is static.

## The sample app

The crew protects "Halcyon Status", three releases with static lockfiles in `fixtures/sample-app/<tag>/` (generated from the seed by `scripts/make-sample-fixtures.mjs`).

```
bash scripts/build-sample-repo.sh ../hour-zero-sample-app   # local git repo: tags v0.9.0, v1.0.0, v1.1.0; branches release/1.0, release/1.1
```

Pushing that repo to GitHub and importing it into SonarQube Cloud is a manual step for the repository owner.

| Variable | Effect |
|---|---|
| unset `HZ_SAMPLE_DIR` | Archaeologist reads the fixtures; Fixer and Verifier run the mock path (no git, no network) |
| `HZ_SAMPLE_DIR=<clone>` | Archaeologist reads `git show <tag>:package-lock.json`; Fixer commits on worktrees in `HZ_WORK_DIR` (default `work/`); Verifier runs tests there |
| `HZ_TIRION=real` | Fixer calls `tirion --prompt` (`HZ_TIRION_BIN`, `HZ_TIRION_ENTRY`, `HZ_TIRION_TIMEOUT_MS`) instead of the mock editor |
| `HZ_PUBLISH=1` | Fixer pushes and opens draft PRs with `gh`; Verifier may merge them |
| `SONAR_TOKEN`, `SONAR_SAMPLE_PROJECT_KEY` | Verifier reads the PR quality gate; without them the gate is `NONE` and nothing merges |
| `HZ_TEST_CMD` | test command on the fix branch (default `npm test --ignore-scripts`; install commands are refused) |

## Run the replay

```
npm run start -- replay --speedup 600          # about 40 s
npm run start -- replay                        # real time: 6.5 h (scripts/start-unattended.sh)
```

Everything goes to `runs/<runId>/`: `ledger.jsonl`, `steps.log`, `state.json`, `morning-report.html`, `morning-report.md`. Re-run with the same `--run-id` to resume.

```
npm run start -- verify-ledger runs/<runId>/ledger.jsonl
```

## Pull the plug

```
bash scripts/pull-the-plug.sh
```

Starts a run, waits for a `fix` entry, `kill -9`, restarts, then asserts I1 to I5 (`scripts/assert-invariants.mjs`). The same kill-and-restart is a test in `test/invariants.test.ts`.

## Morning Report

```
npm run start -- report --run-id <runId>
```

Static HTML and markdown: per advisory the awareness time, deadlines and hours left, per-release exposure, fix PR, gate result, and anything needing a human.

## AI tools used

- **Tirion** (coding agent): drove this build, including the code, tests and docs.
- **Claude** (Anthropic model, `claude-sonnet-5-5`, through Tirion's Claude Code provider): the model behind Tirion in this build.
- **Omega** (`@future-agi/omega-core`, `-sdk`, `-memory`) is a dependency; no model run was done with it.
- **Claude Code** (Claude Opus 5.5): wrote the Person B phases (Archaeologist, Fixer, Verifier, Tirion wrapper, Sonar gate, sample-app fixtures) as stacked PRs.

## Layout

See `docs/hz-pack/01-Hour-Zero-Repo-Layout-and-Contracts.md`, `docs/CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/DEMO.md`.

SonarQube Cloud: `sonar-project.properties` and `.github/workflows/sonar.yml` hold placeholders for the organisation and project keys; the repository owner adds the scan credential in the repository settings.
