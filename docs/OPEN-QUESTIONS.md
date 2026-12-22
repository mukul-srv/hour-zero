# Open questions

Things about Omega, Tirion and SonarQube Cloud that were not verified. Each has a stub or a mock in the code.

## Omega

1. **Package names.** The cookbook imports from `@omega/core`; the published package is `@future-agi/omega-core` 1.9.0. The names used here (`agent`, `defineTeam`) exist in its `.d.ts` files and `src/crew/omega.ts` type-checks against them. Also present in the d.ts: `defineWorkflow`, `AgentWorkflowRunner`, `createOmega`, `DurableRunWorker`, `SubagentSupervisor`. Behaviour was not run against a live model.
2. **Crew agents are a stub.** `src/crew/omega.ts` declares the five agents with `handoffs` and a `defineTeam` graph, but no model runs. The deterministic crew in `orchestrator.ts` does the work. Question: how should an agent step call a tool that writes the ledger so the ledger write is itself checkpointed by `workflow.checkpointed` (recipe 39)? Today the crew has its own `state.json` checkpoint written after every item, using the same temp-file-plus-rename pattern, and every ledger step is keyed so a replayed step is skipped.
3. **Scheduling.** Recipe 41 schedules with `omega durable-task due-run` plus `omega worker` (cron-driven, SQLite run store). The CLI worker cannot run custom tools. The 10-minute heartbeat and hourly Scribe tick run inside the crew process instead, scaled by `replaySpeedup`. Question: use `runDueOmegaDurableTaskSchedules` and `DurableRunWorker` in-process so the schedule survives a host restart?
4. **Model provider.** No model key was available while building. No live-model run was done.

## Tirion

5. Can `tirion --prompt` run as an Omega worker (recipe 52: `CommandSubagentRunner` with a profile) and return a usable exit status and diff? **Partly answered.** `src/tirion/run.ts` now runs the binary headless (`HZ_TIRION=real`): stdin closed, timeout, captured output, exit code, and the diff is taken from `git diff --stat` of the worktree, so it does not depend on what Tirion prints. Still open: the exact output format (the run id is parsed only if Tirion prints `run id: <id>`; otherwise a request hash is used), whether Tirion asks for confirmation in some cases, and the Omega `CommandSubagentRunner` wiring. Tirion was not installed on the machine that wrote the wrapper; tests use a fake binary.

## SonarQube Cloud

6. Reading the quality-gate status for a PR: **answered in code** with the web API `api/qualitygates/project_status?projectKey=..&pullRequest=..` and a bearer token (`src/sonar/gate.ts`), tested against a fake server. Still open: how long SonarQube Cloud takes to analyse a sample-app PR (set `HZ_SONAR_WAIT_MS` from a real measurement) and whether the sample app's PR analysis runs from its own GitHub Actions workflow. `sonar remediate` is not used (paid plan).
7. The organisation key and project key in `sonar-project.properties` are placeholders.

## Sample app

10. `hour-zero-sample-app` is not published yet. `scripts/build-sample-repo.sh` builds it locally from `fixtures/sample-app/`. The owner pushes it, imports it into SonarQube Cloud and sets `SONAR_SAMPLE_PROJECT_KEY`.

## Timelines

8. The 24h and 72h deadlines are a configurable template in `config/hourzero.config.json`. Verify against current official guidance before relying on them. Nothing here is a filing or legal advice.

## Answers since the first write (22 Dec 2026)

- Q1: real packages are `@future-agi/omega-*`; used throughout.
- Q2: agents still not run; `defineTeam` handoffs cut. Exposure runs as an Omega workflow with a checkpoint file. Pull-the-plug printed OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: tool calls re-run on resume without a tool journal; ledger step keys make the re-run harmless.
- Q3: heartbeat and Scribe tick go through the recipe 41 scheduler with a queue file (PR #10). Not tested across a host restart in a long run.
- Q4: qwen2.5:3b through Ollama responds (about 64 tok/s). No Omega agent ran on it.
- Q5: Tirion output format still unknown. With the 3B model Tirion made no change on the exact-command prompt in a dry run; the deterministic fallback with --save-exact landed the pin.
- Q6: Sonar timing NOT measured; the sample app has no Sonar project (BLOCKERS B5), so gates read NONE.
- Q7: keys set for hour-zero; CI gate works on PRs.
- Q10: sample app published at https://github.com/mukul-srv/hour-zero-sample-app.
- Q9: live smoke test not run.
- Run unattended-1 stopped after 45 min on request (docs/FINAL-STATUS.md).

## Live mode

9. `HZ_MODE=live` reads CISA KEV and resolves aliases via OSV (`src/feed/live.ts`). Unit-tested with mapped records; not run against the network.
