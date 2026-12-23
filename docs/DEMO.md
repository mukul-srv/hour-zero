# Demo: 3-minute storyboard

> Recording checklist: show Tirion building the project, Omega at work, the [six-hour proof](evidence/verify-ledger-final.txt), the [main gate](https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero), and an actual stop and resume. Cut the optional tamper segment if needed. Use a fresh fixture run for the crash, never the publishing checkout.

1. **0:00 Problem.** A vulnerability lands at night. Which releases are exposed, who fixes, what is due when? (README, one slide.)
2. **0:20 Replay.** `npm run start -- replay --speedup 600`. Show `steps.log` scrolling: awareness, exposure per tag, fix, gate, merge.
3. **0:50 Decoys and the duplicate.** Point at `replay-07`: same Vite advisory under its GHSA id. The log shows `duplicate`, the clock does not restart.
4. **1:10 Human flag.** The newest Vite advisory needs a major bump on v1.0.0. The report lists it under "Needs a human"; merge is blocked.
5. **1:30 Pull the plug.** `bash scripts/pull-the-plug.sh`. It kills the process after a fix step and restarts. Output shows I1 to I5 passing; awareness is byte-for-byte unchanged and a `resume` entry exists.
6. **2:15 Tamper.** Edit one ledger line, run `verify-ledger`. It fails loudly.
7. **2:35 Morning Report.** Open `runs/<runId>/morning-report.html`: clock board, per-release exposure, PRs, gates.
8. **2:55 Close.** Readiness tool. Drafts only. Mocks marked, limits listed.

## Refresh (22 Dec 2026)

Commands for the video, from the repo root:
- Replay: `npm run start -- replay --speedup 600 --run-id demo-1` (about 40 s).
- Pull the plug: show `docs/evidence/pull-the-plug.txt` (PASS I1 to I5); live: `bash scripts/pull-the-plug.sh`.
- Tamper: show `docs/evidence/tamper.txt` (LEDGER INVALID [edited]).
- Real PRs and merges: `docs/evidence/verify-ledger-final.txt`, sample PRs #7–11, and the [Morning Report](../runs/unattended-2/morning-report.md).
- Unattended: show the committed evidence with `npm run start -- verify-ledger runs/unattended-2/ledger.jsonl`. Do not relaunch.
- Be honest on camera: the Omega agents run in a fixed order and only comment, and their text is often wrong; plain code makes every decision; the feed is a replay.

Fallback if a command fails on camera: show the committed evidence files, or re-run the replay with a new run id.
