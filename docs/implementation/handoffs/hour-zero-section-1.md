# Hour Zero: pre-run handoff

Goal: complete the pre-run phase of `docs/PLAN.md`. Next: collect the unattended evidence, then submit.

PR #18 (`feat/close-gaps`) adds local Omega reviews and Tirion pins, KEV/OSV alias resolution, static coverage signals, sourced clock rules and restart safeguards. See `docs/FINAL-STATUS.md` for evidence. Sample PRs #2–6 used release/9.x only; #5 stays a draft. Do not reuse those branches for the run.

The owner skipped Groq. Omega reviews use fixed order because model-chosen handoffs were unreliable. Never use the generated commentary to decide a merge. The 39-minute restart drill used mock publishing, not the full unattended run. The launch script uses 0.95× so the 390-minute feed spans about 6 h 50 min.

1. Before launch confirm `C:\Coding\hour-zero-run` points to `unattended-run-2`, Ollama is running, GitHub auth works, the laptop is on AC and the sample clone has no stale v1 fix branches. Keep `.env` private. Leave `runs/unattended-1/` intact.
2. Only on the owner's go-ahead, run `./scripts/launch-run.ps1` from the main project in PowerShell. This publishes and may merge on release/1.x. Do not interrupt the run. The launcher refuses an existing run ID.
3. After completion verify `node --import tsx src/index.ts verify-ledger runs/unattended-2/ledger.jsonl` from the run checkout. Check actual span ≥ 6 h 40 min, gates and reports, then copy and review evidence before committing. Complete `docs/SUBMISSION.md`, video and feedback separately.

Start prompt: Read this handoff and FINAL-STATUS. Check the tagged checkout and prerequisites. Do not start publishing until I confirm.
