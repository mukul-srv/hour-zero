# Hour Zero: status and future scope

> SUPERSEDED by `docs/FINAL-STATUS.md` and `docs/PROGRESS.md`. Kept for history; some claims below (stubs, mocks) are out of date.

Repo: https://github.com/mukul-srv/hour-zero (public). Readiness tool: drafts only, no regulator filings, no compliance claims.

## Done

- Contracts (`src/contracts/types.ts`, `contracts/*.schema.json`), ledger (hash chain, clock template, verify), state (atomic checkpoint, resume, torn-tail repair).
- I1 to I5 tests, including a real SIGKILL test; `scripts/pull-the-plug.sh` passes. `start-unattended.sh` and `mock-mode.sh` both run (exit 0).
- Replay feed with persisted progress; Watcher alias-set dedupe; Scribe hourly tick; Morning Report (HTML + markdown); CLI (start, replay, verify-ledger, report).
- Teammate modules merged from main: real archaeologist, Tirion wrapper, fixer, verifier with Sonar gate.
- Live mode: `HZ_MODE=live` now reads CISA KEV, resolves npm packages and aliases via OSV (`src/feed/live.ts`). Unit-tested with mapped records; not run against the network.
- Sonar real gate read (`src/sonar/gate.ts`; the duplicate `src/sonar/api.ts` was removed), optional Ollama summary (`HZ_LLM_MODEL`), tests for each. CI and SonarQube Cloud scan pass on PR #3.
- Windows test fix: `test/helpers.ts` now uses Git Bash and relative posix paths. Local run: 77 passed, 2 skipped, 0 failed.

## Local model measurements (RTX 4050 Laptop, 6 GB)

- `qwen2.5:7b-instruct`: about 1 token/s. Too slow (spills to CPU).
- `qwen2.5:3b`: about 52 tokens/s generation, 188 tokens/s prompt eval. Use this one: `HZ_LLM_MODEL=qwen2.5:3b`.

## Left for future scope

- Omega workflow: `src/crew/omega.ts` is still a stub; the orchestrator is plain TypeScript. Needs `omega setup` (Ollama) and `omega chat --model ollama:qwen2.5:3b` with a tool-call task. Not run.
- Scheduling through recipe 41 (`runDueOmegaDurableTaskSchedules`, `DurableRunWorker`); heartbeat and hourly tick still run in-process.
- Point Tirion at the local model and bump one dependency in a throwaway repo. Not run.
- Check the 24h/72h deadline template against current official guidance.
- Not covered: vendored code, base images, reachability.

## Tirion on local model (measured)

TIRION_BUILD_PROVIDER_PROFILE=ollama TIRION_BUILD_BASE_MODEL=qwen2.5:3b tirion --prompt ... bumped left-pad 1.2.0 to 1.3.0 in a throwaway repo (42s, 4 tool calls, 0 USD). The 3B model also reformatted package.json and asked to commit/push; the fixer wrapper must check the diff (it already rejects edits outside package.json/package-lock.json) and never rely on the model to stop.

## Still open

- Orchestrator calls omega-workflow.ts per advisory (passes the advisory and canonical id, resumes from `workflow-checkpoint.json` after a restart) and schedule.ts for heartbeat and Scribe ticks (last run time kept in `schedule-queue.json`, so each interval fires every time, not once).
- omega setup / omega chat with Ollama not run (interactive CLI).
