#!/usr/bin/env bash
# One command for the long run. Everything lands in runs/<runId>/ (ledger.jsonl, steps.log, state.json, report).
# Real time by default (HZ_REPLAY_SPEEDUP=1: the replay lasts 6.5 hours). Re-run with the same RUN_ID to resume.
set -euo pipefail
cd "$(dirname "$0")/.."

RUN_ID="${RUN_ID:-run-$(date -u +%Y%m%dT%H%M%SZ)}"
RUNS_DIR="${HZ_RUNS_DIR:-runs}"
mkdir -p "$RUNS_DIR/$RUN_ID"
echo "[unattended] run $RUN_ID, speedup ${HZ_REPLAY_SPEEDUP:-1}"

node --import tsx src/index.ts start --runs-dir "$RUNS_DIR" --run-id "$RUN_ID" \
  | while IFS= read -r line; do printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$line"; done \
  | tee -a "$RUNS_DIR/$RUN_ID/console.log"

node --import tsx src/index.ts verify-ledger "$RUNS_DIR/$RUN_ID/ledger.jsonl"
echo "[unattended] done: $RUNS_DIR/$RUN_ID/morning-report.html"
