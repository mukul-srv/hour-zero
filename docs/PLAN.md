# Plan

Build `hour-zero` per `docs/hz-pack/01-Hour-Zero-Repo-Layout-and-Contracts.md`. Real parts are mine; the Archaeologist, Fixer, Verifier, Tirion wrapper and Sonar gate are typed mocks computed from the seed's `expected` blocks.

## Approach

- All invariants (I1 to I5) live in plain TypeScript (`src/ledger`, `src/state`, `src/crew/watcher.ts`) so tests run without a model. Omega supplies the agent and handoff shell (`src/crew/omega.ts`).
- Every step is keyed (`exposure:<id>:<tag>`, `fix:...`, `gate:...`, `merge:...`). A step is recorded once in the ledger. A resumed run skips recorded steps, so replaying a step is harmless.
- `state.json` is written with temp file plus rename after every item (recipe 39 pattern). The ledger line is fsynced before `append()` returns, and a torn last line is cut on restart.
- The replay driver delivers item N at `T0 + replayOffsetMin / replaySpeedup`. T0 and the delivered list are persisted.

## Steps

1. Scaffold, install with `--ignore-scripts`.
2. Contracts: types and JSON schemas.
3. Ledger: chain, clock, verify, with tests.
4. State: store and resume, with I1 to I5 tests including a real SIGKILL.
5. Feed, Watcher, mocks, Scribe, Morning Report, orchestrator, CLI.
6. Scripts: pull-the-plug, start-unattended, mock-mode.
7. Docs, Sonar config, run evidence in `runs/`, publish.

## Open questions

See `docs/OPEN-QUESTIONS.md`.
