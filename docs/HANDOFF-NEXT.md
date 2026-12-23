# Hour Zero: partner handoff for the unattended run

**Ready to launch, not yet started.** PR [#18](https://github.com/mukul-srv/hour-zero/pull/18) merged with all three checks passing. The published tag `unattended-run-2` points to `a49fbc7`. Keep it fixed. The submission deadline is **23 December 2026, 23:59 IST**. Start the night before if possible; the feed alone takes 6 h 50 min 32 s. Leave time to validate, record and submit.

## What you own

Coordinate one operator on the prepared Windows laptop. The operator starts the crew once, then leaves it alone. The partner can prepare the video, feedback and submission in parallel using [the demo plan](DEMO.md) and [submission checklist](SUBMISSION.md). Never launch a second copy or rehearse on `release/1.x`: a successful merge changes the product being demonstrated.

## Before launch

- `C:\Coding\nightshift` is the development checkout and holds the private `.env`. `C:\Coding\hour-zero-run` is the frozen run clone. `C:\Coding\hour-zero-sample-app` is the public sample clone. The launcher uses absolute paths on this laptop; it is not portable. Never send `.env` or print tokens.
- The tag, installed dependencies, local models, GitHub access, release branches and Sonar API were checked. There was 52.5 GB free. Recheck AC power, stable internet and sleep settings at launch. Start Ollama independently of this development session. Both `qwen2.5:3b` and `qwen2.5:7b-instruct` must be available.
- Run these read-only checks in PowerShell. Expect the exact tag, no v1 fix branches, and `False`. If not, stop and investigate. The old `runs/unattended-1/` is a preserved 45-minute partial run, not a resume target.

```powershell
Set-Location C:\Coding\nightshift
git -C C:\Coding\hour-zero-run describe --tags --exact-match
git -C C:\Coding\hour-zero-sample-app branch --list 'hz/fix-*-v1.*'
git -C C:\Coding\hour-zero-sample-app ls-remote --heads origin 'hz/fix-*-v1.*'
Test-Path C:\Coding\hour-zero-run\runs\unattended-2
```

## Launch only with the owner's go-ahead

From `C:\Coding\nightshift`, run **`.\scripts\launch-run.ps1`** once. Save the printed start time and supervisor PID. It starts `unattended-2` at 0.95×, with publishing enabled. Plain `npm run unattended` is not equivalent: at 1× the last event arrives after only 6 h 30 min. No Groq. No manual commits, approvals, restarts or deliberate crashes during the window.

The supervisor restarts a dead crew automatically. Check `supervisor.log` for attempts and exit code, `steps.log` for progress, and `console.log` for errors in the run directory. If startup fails before logs appear, inspect `C:\Coding\hour-zero-run-sup.err`. If the supervisor itself exits nonzero, preserve everything, record the time and alert the owner. Never delete the run or claim a manually resumed window was uninterrupted.

## Acceptance and delivery

After supervisor exit 0, run from `C:\Coding\hour-zero-run`:

```powershell
$dir = 'runs\unattended-2'
node --import tsx src/index.ts verify-ledger "$dir\ledger.jsonl"
if ($LASTEXITCODE) { throw 'Do not submit an invalid ledger' }
$rows = Get-Content "$dir\ledger.jsonl" | ForEach-Object { $_ | ConvertFrom-Json }
([datetimeoffset]$rows[-1].recordedAt) - ([datetimeoffset]$rows[0].recordedAt)
$rows | Group-Object type | Select-Object Name,Count
```

- Require ≥6 h 40 min of actual ledger span, ten deliveries in `state.json`, nine awareness entries, one duplicate, and valid reports. Check the GitHub PRs against the ledger: count only `merged:true`. No end-of-support fixes; the v1.0.0 Vite major bump stays unmerged. `NONE` blocks merging, even if tests pass. Sample **main** returned `NONE`; the five dry-run **PR** gates returned `OK`. Never substitute a main-branch gate for the exact PR head.
- Review the run folder for secrets before copying it to `nightshift\runs\unattended-2`. Save final verification output and measured span in `docs/evidence/verify-ledger-final.txt`. Submit these through an evidence PR, update `FINAL-STATUS.md` and `SUBMISSION.md`, then record the ≤3-minute video and complete the forms. Social posts are optional. Do not publish private logs or credentials.

## What the evidence supports

[Publishing rehearsal](evidence/publish-dry-run.txt): five real PRs on throwaway `release/9.x`, four merges, [#5](https://github.com/mukul-srv/hour-zero-sample-app/pull/5) deliberately left draft. [Restart drill](evidence/restart-long.md): real supervisor, mock publishing, 39 minutes, 94 valid entries. Neither replaces the unattended run.

The submission uses a historical replay, not continuous live monitoring. [Live mode](evidence/live-mode.txt) queried 50 KEV entries and found two npm advisories. Omega uses fixed-order reviews, not dependable model-selected handoffs. Generated notes can be wrong; trust the ledger decisions. Import matching is not call-graph proof, vendored detection needs manifests and image inventory is not CVE scanning. See [limits](LIMITS.md). The [EU guidance](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting) uses 24/72 hours from manufacturer awareness; the 14-day final report runs from availability of corrective measures. A human decides applicability and files.
