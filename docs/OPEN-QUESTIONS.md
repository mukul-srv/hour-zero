# Open questions

Things about Omega, Tirion and SonarQube Cloud that were not verified. Each has a stub or a mock in the code.

## Omega

1. **Package names.** The cookbook imports from `@omega/core`; the published package is `@future-agi/omega-core` 1.9.0. The names used here (`agent`, `defineTeam`) exist in its `.d.ts` files and `src/crew/omega.ts` type-checks against them. Also present in the d.ts: `defineWorkflow`, `AgentWorkflowRunner`, `createOmega`, `DurableRunWorker`, `SubagentSupervisor`. Behaviour was not run against a live model.
2. **Crew agents are a stub.** `src/crew/omega.ts` declares the five agents with `handoffs` and a `defineTeam` graph, but no model runs. The deterministic crew in `orchestrator.ts` does the work. Question: how should an agent step call a tool that writes the ledger so the ledger write is itself checkpointed by `workflow.checkpointed` (recipe 39)? Today the crew has its own `state.json` checkpoint written after every item, using the same temp-file-plus-rename pattern, and every ledger step is keyed so a replayed step is skipped.
3. **Scheduling.** Recipe 41 schedules with `omega durable-task due-run` plus `omega worker` (cron-driven, SQLite run store). The CLI worker cannot run custom tools. The 10-minute heartbeat and hourly Scribe tick run inside the crew process instead, scaled by `replaySpeedup`. Question: use `runDueOmegaDurableTaskSchedules` and `DurableRunWorker` in-process so the schedule survives a host restart?
4. **Model provider.** No model key was available while building. No live-model run was done.

## Tirion

5. Can `tirion --prompt` run as an Omega worker (recipe 52: `CommandSubagentRunner` with a profile) and return a usable exit status and diff? `src/tirion/run.ts` is a mock with the contract `{ tirionRunId, diffStat, prUrl, exitCode }`.

## SonarQube Cloud

6. Reading the quality-gate status for a PR: web API `api/qualitygates/project_status` or the SonarQube MCP server. `src/sonar/gate.ts` is a mock. `sonar remediate` is not used (paid plan).
7. The organisation key and project key in `sonar-project.properties` are placeholders.

## Timelines

8. The 24h and 72h deadlines are a configurable template in `config/hourzero.config.json`. Verify against current official guidance before relying on them. Nothing here is a filing or legal advice.

## Live mode

9. `src/feed/kev.ts` and `osv.ts` (live feeds, stretch) are not implemented. `HZ_MODE=live` exits with an error.
