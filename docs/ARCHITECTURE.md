# Architecture

```
Watcher -> Archaeologist -> Fixer -> Verifier -> Scribe
```

- **Watcher** (`src/crew/watcher.ts`): stamps one `awareness` entry per advisory. Dedupe is by alias set (`state.aliasIndex`) and by a ledger lookup, so a re-delivery under another id adds only a `note`. Heartbeat every 10 minutes (scaled by replay speedup).
- **Archaeologist**: `ExposureReport` per tag from the tag's `package-lock.json` (git clone or fixtures). Static only; prod/dev role from the lockfile `dev` flag. With a git clone it also reports an import signal, vendored copies and Dockerfile base images (`docs/LIMITS.md`).
- **Fixer** (uses `src/tirion/run.ts`): `FixResult`. Worktree per `hz/fix-<pkg>-<tag>` branched from `release/x.y`; Tirion edits the pin; only `package.json`/`package-lock.json` may change; draft PR with `HZ_PUBLISH=1`. `needsHuman` for major bumps and no backport. No PR for end-of-support releases. A newer fix on the same branch sets `supersedes`.
- **Verifier** (uses `src/verification/compare.ts` and `src/sonar/gate.ts`): real targets default to proposal only. The [opt-in gate](VERIFICATION.md#release-crew-merge-policy) compares committed revisions in offline sandboxes and checks the matching PR analysis. `mergeFix` is the only merge path; it rechecks permission, evidence and remote identity even on resume.
- **Scribe** (`src/crew/scribe.ts`): hourly chain re-verify plus Morning Report refresh.

## Ledger

`runs/<runId>/ledger.jsonl`: one JSON entry per line, `hash = sha256(canonical JSON without hash)`, `prevHash` links entries, first is `GENESIS`. `ledger.jsonl.head` records the last seq and hash so a cut tail is detected. `verify-ledger` reports edited, deleted, reordered and corrupt entries and the I1 and I4 rules.

## Crash safety

Ledger lines are fsynced. `state.json` (T0, delivered items, alias index) is replaced atomically. On restart `openRun` cuts a torn last line, appends one `resume` entry and keeps T0, so awareness timestamps never move. Steps already in the ledger are skipped.

### Stepwell (optional)

With `HZ_STEPWELL_URL` (and `HZ_STEPWELL_TOKEN`), `src/crew/stepwell.ts` runs the same crew loop as a workflow of a [Stepwell](https://github.com/mukul-srv/stepwell) server: every stage, wait and report is a recorded step. Restart with the same run ID, as without it; the run continues once the lease of the killed process has expired (30 s). The ledger stays the record of the run, so the run directory is still needed.

A step that fails 20 times ends the run and the process, and so does a run that Stepwell gives up on or blocks. A restart with the same run ID retries that run: finished steps are kept and the failed step gets 20 new attempts. A run that was cancelled on the server stays cancelled. The time between steps is read from the recorded clock of the run, so a restart repeats the same waits.

- Merge: before a repeat, a check reads the ledger and then the PR. A merged PR is recorded as `already-merged`; if GitHub does not answer, the step waits and tries again instead of merging.
- Fix: safe to repeat, the branch name is the key and an open PR on it is reused.
- Gate and ledger writes: safe to repeat, the ledger has one entry per step key.

The effects run in worker threads (`src/crew/effects.ts`), so a long test run does not stop the heartbeats. The Omega agents comment after the feed instead of beside it. Do not switch the mode in the middle of a run.

The SDK is not on npm: `vendor/stepwell-0.0.0.tgz` is `npm pack` of `sdk-ts` at commit `1ca51f05e21d6b2bab63542dde10945297b0a2cf`, the commit CI builds the server from. It needs Node 24 and is loaded only in this mode.

## Omega

- `src/crew/omega-workflow.ts`: exposure as a checkpointed workflow. `src/crew/schedule.ts`: heartbeat and Scribe ticks.
- `src/crew/omega.ts`: with `HZ_OMEGA_MODEL`, five agents comment on each advisory from the ledger facts. Fixed order by default, or `omega_handoff` chosen by the model. Runs beside the crew, one advisory at a time, with a timeout; the outcome is one `note` entry. Nothing reads it back, so a wrong or dead model cannot change a decision.

A resumed run acts on the `fix` and `gate` entries already in the ledger. Before a second fix on the same branch, the Fixer merges the published release branch in, so its earlier squash-merged fix does not conflict.

## Files per run

`ledger.jsonl`, `steps.log` (timestamped line for every step), `state.json`, `morning-report.html`, `morning-report.md`.
