#!/usr/bin/env bash
# Start the crew, wait for a fix step, kill -9, restart, assert I1 to I5.
set -euo pipefail
cd "$(dirname "$0")/.."

RUNS_DIR="${HZ_RUNS_DIR:-runs}"
RUN_ID="plug-$(date -u +%Y%m%dT%H%M%SZ)"
LEDGER="$RUNS_DIR/$RUN_ID/ledger.jsonl"
BEFORE="$RUNS_DIR/$RUN_ID/awareness-before-kill.txt"
CLI=(node --import tsx src/index.ts start --runs-dir "$RUNS_DIR" --run-id "$RUN_ID" --speedup 100000)

echo "[plug] start $RUN_ID"
"${CLI[@]}" --step-delay-ms 1500 >/dev/null 2>&1 &
PID=$!

for _ in $(seq 1 400); do
  if [ -f "$LEDGER" ] && grep -q '"type":"fix"' "$LEDGER"; then break; fi
  sleep 0.1
done
grep -q '"type":"fix"' "$LEDGER" || { echo "[plug] no fix step appeared"; kill -9 "$PID" 2>/dev/null || true; exit 1; }

grep '"type":"awareness"' "$LEDGER" | grep '}$' > "$BEFORE"
echo "[plug] fix step seen, kill -9 $PID"
kill -9 "$PID"
wait "$PID" 2>/dev/null || true

echo "[plug] restart"
"${CLI[@]}" --step-delay-ms 0 >/dev/null
node scripts/assert-invariants.mjs "$LEDGER" "$BEFORE"
rm -f "$LEDGER.tampered" "$LEDGER.tampered.head"
echo "[plug] PASS I1 to I5 ($RUNS_DIR/$RUN_ID)"
