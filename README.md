# Hour Zero

**Completed unattended replay:** [Morning Report](runs/unattended-2/morning-report.md) · [ledger](runs/unattended-2/ledger.jsonl) · [verification](docs/evidence/verify-ledger-final.txt). On 23 December 2026 the crew ran for 6 h 50 min without a restart, merged four fixes and left one major upgrade for human review. The tag `unattended-run-2` identifies the code that ran; the evidence was committed afterwards.

An overnight crew of Omega agents for the first 24 hours after a vulnerability is announced for a product with several released versions: **Watcher, Archaeologist, Fixer, Verifier, Scribe**.

**This is a readiness tool.** It drafts; a human files anything with a regulator. It does not file anything and makes no claim of legal compliance. Deadlines come from a configurable template (`config/hourzero.config.json`) whose 24 h and 72 h values follow Article 14(2) of the EU Cyber Resilience Act as read on 2026-12-22; check current guidance before relying on them.

**The feed is a replay** of real historical advisories from CISA KEV and OSV (`data/advisories.seed.json`), delivered at fixed offsets after T0. It is not a live feed. A separate live mode (`HZ_MODE=live`) reads CISA KEV and OSV over the network.

## What is real and what is mocked

Real: contracts and JSON schemas, hash-chained ledger, clock, verifier of the chain, crash-safe state and resume, replay feed, Watcher (alias-set dedupe), Scribe, Morning Report, CLI, scripts, tests.

Real since the Person B phases (`docs/PLAN-B.md`):

- **Archaeologist** reads `package-lock.json` at every tag (static, no install) and matches the seed oracle for all 10 deliveries.
- **Fixer** drafts a fix per exposed supported release on `hz/fix-<pkg>-<tag>` through Tirion, checks that only the pin changed, and (with `HZ_PUBLISH=1`) opens a draft PR. End-of-support releases get no PR.
- **Verifier** runs the sample app tests on the fix branch and reads the SonarQube Cloud quality gate for the PR. It is the only code that merges, and only when tests pass, the gate is `OK` and no human is needed.
- **Tirion wrapper** runs `tirion --prompt` headless with a timeout, or a deterministic mock (`HZ_TIRION` unset).

## What runs on Omega, Tirion and SonarQube (honest status)

- **Omega (`@future-agi/omega-*`)**: exposure analysis runs as an Omega workflow with a checkpoint file (recipe 39); the 10-minute heartbeat and hourly Scribe tick come from the recipe 41 scheduler. With `HZ_OMEGA_MODEL` set, the five roles also run as Omega agents on a local model and comment on each advisory; the result is a ledger `note`. They only comment: exposure, fixes, gates and merges are decided by plain code, and the agents' text is often wrong. By default Omega runs them in a fixed order (`defineTeam`). Handoffs chosen by the model (`HZ_OMEGA_HANDOFF=model`) work but are unreliable: all five agents were reached for 0 of 9 advisories on qwen2.5:3b and 2 of 9 on the 7b (`docs/evidence/omega-agents.txt`). Ledger, state file and step keys are the second line of defence for crash recovery.
- **Tirion**: the Fixer calls `tirion --prompt` headless with one exact `npm install <pkg>@<ver> --save-exact --package-lock-only --ignore-scripts` command, then a diff guard (only `package.json` and `package-lock.json` may change). Ladder: Tirion, Tirion retry, 7b (only if measured fast enough), Groq (only if `GROQ_API_KEY` is set), deterministic fallback. The rung that worked is stored as `how` in the fix ledger entry. On the local 3B model it landed 12 of 12 test pins with one retry allowed (12 of 16 single attempts) (`docs/evidence/tirion-local.txt`). The 7b rung passed one real run. The Groq rung is tested with a fake binary only. A fix from the deterministic fallback is marked `needsHuman`.
- **SonarQube Cloud**: this repo is gated by it in CI. The Verifier reads the PR quality gate of the sample app; with no analysis the gate is `NONE` and nothing merges ("gate unavailable, merge blocked"). In a publishing dry run the gate read `OK` for all 5 PRs; 4 merged and the major bump was left for a human (`docs/evidence/publish-dry-run.txt`).
- **Model**: `qwen2.5:3b` through Ollama, local. Code verifies every result it produces.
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
| `HZ_TIRION_PROVIDER`, `HZ_TIRION_MODEL` | model Tirion uses (default: local `ollama`, `qwen2.5:3b`) |
| `OLLAMA_CONTEXT_LENGTH=4096` and `HZ_FIXER_7B_TPS` >= 8 | turn on the 7b rung; set the second from a measured speed |
| `HZ_SONAR_WAIT_MS`, `HZ_SONAR_POLL_MS` | how long and how often to poll for the gate (default: read once; a timeout reads `NONE`) |
| `HZ_OMEGA_MODEL` | run the Omega agents on this Ollama model (unset = off); `HZ_OMEGA_HANDOFF=model`, `HZ_OMEGA_TIMEOUT_MS` |
| `HZ_TEST_CMD` | test command on the fix branch (default `npm test --ignore-scripts`; install commands are refused) |

## Run the replay

```
npm run start -- replay --speedup 600          # about 40 s
npm run start -- replay                        # real time: 6.5 h
npm run unattended                             # same, under the supervisor that restarts a dead crew
```

Live mode needs no key: `HZ_MODE=live npm run start -- start` looks up the newest 50 CISA KEV entries in OSV and processes the npm ones. A failed lookup is printed, never treated as "nothing found" (`docs/evidence/live-mode.txt`).

Everything goes to `runs/<runId>/`: `ledger.jsonl`, `steps.log`, `state.json`, `morning-report.html`, `morning-report.md`. Re-run with the same `--run-id` to resume.

```
npm run start -- verify-ledger runs/<runId>/ledger.jsonl
```

## Pull the plug

```
bash scripts/pull-the-plug.sh
```

Starts a run, waits for a `fix` entry, `kill -9`, restarts, then asserts I1 to I5 (`scripts/assert-invariants.mjs`). The same kill-and-restart is a test in `test/invariants.test.ts`. `node scripts/restart-drill.mjs` does it under the real supervisor (`docs/evidence/restart-drill.txt`).

## Morning Report

```
npm run start -- report --run-id <runId>
```

Static HTML and markdown: per advisory the awareness time, deadlines and hours left, per-release exposure, fix PR, gate result, and anything needing a human.

## AI tools used

- **Tirion** (coding agent): drove this build, including the code, tests and docs.
- **Claude** (Anthropic model, `claude-sonnet-5-5`, through Tirion's Claude Code provider): the model behind Tirion in this build.
- **Omega** (`@future-agi/omega-core`, `-sdk`, `-memory`) is a dependency; its agents run on a local Ollama model.
- **Claude Code** (Claude Opus 5.5): wrote the Person B phases (Archaeologist, Fixer, Verifier, Tirion wrapper, Sonar gate, sample-app fixtures) as stacked PRs.

## Layout

See `docs/hz-pack/01-Hour-Zero-Repo-Layout-and-Contracts.md`, `docs/CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/DEMO.md`.

SonarQube Cloud: `sonar-project.properties` and `.github/workflows/sonar.yml` hold the project settings; the scan credential is a repository secret.
