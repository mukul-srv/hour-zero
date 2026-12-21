# Hour Zero

An overnight crew of Omega agents for the first 24 hours after a vulnerability is announced for a product with several released versions: **Watcher, Archaeologist, Fixer, Verifier, Scribe**.

**This is a readiness tool.** It drafts; a human files anything with a regulator. It does not file anything and makes no claim of legal compliance. Deadlines come from a configurable template (`config/hourzero.config.json`) that must be checked against current guidance.

**The feed is a replay** of real historical advisories from CISA KEV and OSV (`data/advisories.seed.json`), delivered at fixed offsets after T0. It is not a live feed.

## What is real and what is mocked

Real: contracts and JSON schemas, hash-chained ledger, clock, verifier of the chain, crash-safe state and resume, replay feed, Watcher (alias-set dedupe), Scribe, Morning Report, CLI, scripts, tests.

Mocks (typed, contract-valid, computed from the seed's `expected` blocks, idempotent): `src/crew/archaeologist.ts`, `fixer.ts`, `verifier.ts`, `src/tirion/run.ts`, `src/sonar/gate.ts`. The Omega agent shell in `src/crew/omega.ts` is a stub. See `docs/OPEN-QUESTIONS.md` and `docs/LIMITS.md`.

## Setup

Node 22.18 or newer.

```
npm install --ignore-scripts
cp .env.example .env   # placeholders only; .env is gitignored
npm run typecheck && npm run lint && npm test
```

Install only with `--ignore-scripts`. Never run `npm ci` or `npm install` against a sample-app lockfile; analysis of those is static.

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

## Layout

See `docs/hz-pack/01-Hour-Zero-Repo-Layout-and-Contracts.md`, `docs/CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/DEMO.md`.

SonarQube Cloud: `sonar-project.properties` and `.github/workflows/sonar.yml` hold placeholders for the organisation and project keys; the repository owner adds the scan credential in the repository settings.
