# Architecture

```
Watcher -> Archaeologist -> Fixer -> Verifier -> Scribe
```

- **Watcher** (`src/crew/watcher.ts`): stamps one `awareness` entry per advisory. Dedupe is by alias set (`state.aliasIndex`) and by a ledger lookup, so a re-delivery under another id adds only a `note`. Heartbeat every 10 minutes (scaled by replay speedup).
- **Archaeologist** (mock): `ExposureReport` per tag.
- **Fixer** (mock, uses `src/tirion/run.ts`): `FixResult`, `needsHuman` for major bumps, no backport and end-of-support releases. A newer fix on the same branch sets `supersedes`.
- **Verifier** (mock, uses `src/sonar/gate.ts`): `GateResult`. The only writer of `merge` entries, and only when `mergeAllowed`.
- **Scribe** (`src/crew/scribe.ts`): hourly chain re-verify plus Morning Report refresh.

## Ledger

`runs/<runId>/ledger.jsonl`: one JSON entry per line, `hash = sha256(canonical JSON without hash)`, `prevHash` links entries, first is `GENESIS`. `ledger.jsonl.head` records the last seq and hash so a cut tail is detected. `verify-ledger` reports edited, deleted, reordered and corrupt entries and the I1 and I4 rules.

## Crash safety

Ledger lines are fsynced. `state.json` (T0, delivered items, alias index) is replaced atomically. On restart `openRun` cuts a torn last line, appends one `resume` entry and keeps T0, so awareness timestamps never move. Steps already in the ledger are skipped.

## Omega

`src/crew/omega.ts` declares the five agents with handoffs and a team graph. It is a stub; see `docs/OPEN-QUESTIONS.md`.

## Files per run

`ledger.jsonl`, `steps.log` (timestamped line for every step), `state.json`, `morning-report.html`, `morning-report.md`.
