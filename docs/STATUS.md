# Hour Zero: status and future scope

Repo: https://github.com/mukul-srv/hour-zero (public). Readiness tool: drafts only, no regulator filings, no compliance claims.

## Done

- Contracts: `src/contracts/types.ts` and `contracts/*.schema.json`.
- Ledger: hash chain, clock template, verify (edit, delete, reorder, I1, I4). Tests.
- State: atomic checkpoint, resume with `resume` entry, torn-tail repair. I1 to I5 tests, including a real SIGKILL test.
- Replay feed with persisted progress. Watcher dedupes by alias set.
- Scribe hourly tick, Morning Report (HTML + markdown), CLI (start, replay, verify-ledger, report).
- Scripts: pull-the-plug (passes I1 to I5), start-unattended and mock-mode (both run, exit 0).
- Mocks (contract-valid, idempotent): archaeologist, fixer, verifier, tirion/run, sonar/gate.
- CI (typecheck, lint, tests, pull-the-plug) and SonarQube Cloud scan (org `mukul-srv`, project `mukul-srv_hour-zero`). PR #1 and #2 merged, checks green.
- Added on branch `live-feeds-and-summary`: `feed/kev.ts`, `feed/osv.ts` (live fetchers, not wired into the CLI), `sonar/api.ts` (real quality-gate read, not yet used by the verifier), `llm/ollama.ts` (optional local model for the Scribe summary via `HZ_LLM_MODEL`).

## Left for future scope

- Real Omega workflow: `src/crew/omega.ts` is a stub; orchestrator is plain TypeScript. Needs a model run through Omega with Ollama (`omega setup`, `omega chat --model ollama:<model>`).
- Scheduling through recipe 41 (`runDueOmegaDurableTaskSchedules`, `DurableRunWorker`) instead of in-process timers.
- Wire live mode (`HZ_MODE=live`) to kev.ts and osv.ts.
- Wire `sonar/api.ts` into the verifier; read the actual quality-gate result.
- Teammate modules replacing the mocks: lockfile-based archaeologist, Tirion-backed fixer (`tirion --prompt`), real test and gate verifier.
- Check 24h/72h deadline template against current official guidance.
- Not covered: vendored code, base images, reachability.

## Local model test (user's 15-minute test)

GPU: RTX 4050 Laptop, 6 GB VRAM. An 8B model will partly spill to CPU. Chosen: `qwen2.5:7b-instruct`.
1. `ollama pull qwen2.5:7b-instruct`, then `ollama run qwen2.5:7b-instruct --verbose`; note tokens per second (below 10 is too slow).
2. `omega setup` (choose Ollama), then `omega chat --model ollama:qwen2.5:7b-instruct` with a tool-call task.
3. Point Tirion at the same model and bump one dependency in a throwaway repo.
Steps 2 and 3 are not run yet.

Model use stays minimal: Scribe summary text and the Fixer's Tirion call only. Dedupe, lockfile parsing, version comparison, ledger and gate check are plain code.
