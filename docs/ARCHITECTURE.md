# Architecture

```
Watcher -> Archaeologist -> Fixer -> Verifier -> Scribe
```

- **Watcher** (`src/crew/watcher.ts`): stamps one `awareness` entry per advisory. Dedupe is by alias set (`state.aliasIndex`) and by a ledger lookup, so a re-delivery under another id adds only a `note`. Heartbeat every 10 minutes (scaled by replay speedup).
- **Archaeologist**: `ExposureReport` per tag from the tag's `package-lock.json` (git clone or fixtures). Static only; prod/dev role from the lockfile `dev` flag.
- **Fixer** (uses `src/tirion/run.ts`): `FixResult`. Worktree per `hz/fix-<pkg>-<tag>` branched from `release/x.y`; Tirion edits the pin; only `package.json`/`package-lock.json` may change; draft PR with `HZ_PUBLISH=1`. `needsHuman` for major bumps and no backport. No PR for end-of-support releases. A newer fix on the same branch sets `supersedes`.
- **Verifier** (uses `src/sonar/gate.ts`): runs the sample tests on the fix branch, reads the PR quality gate, returns `GateResult`. `mergeFix` is the only merge path and the Verifier the only writer of `merge` entries, only when `mergeAllowed`.
- **Scribe** (`src/crew/scribe.ts`): hourly chain re-verify plus Morning Report refresh.

## Ledger

`runs/<runId>/ledger.jsonl`: one JSON entry per line, `hash = sha256(canonical JSON without hash)`, `prevHash` links entries, first is `GENESIS`. `ledger.jsonl.head` records the last seq and hash so a cut tail is detected. `verify-ledger` reports edited, deleted, reordered and corrupt entries and the I1 and I4 rules.

## Crash safety

Ledger lines are fsynced. `state.json` (T0, delivered items, alias index) is replaced atomically. On restart `openRun` cuts a torn last line, appends one `resume` entry and keeps T0, so awareness timestamps never move. Steps already in the ledger are skipped.

## Omega

`src/crew/omega.ts` declares the five agents with handoffs and a team graph. It is a stub; see `docs/OPEN-QUESTIONS.md`.

## Files per run

`ledger.jsonl`, `steps.log` (timestamped line for every step), `state.json`, `morning-report.html`, `morning-report.md`.
