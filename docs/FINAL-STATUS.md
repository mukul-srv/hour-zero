# Final status (23 Dec 2026, after the unattended run)

[unattended-2](../runs/unattended-2/) completed in one attempt on `unattended-run-2` (`a49fbc7`). The ledger spans 6 h 50 min 39.826 s, with 103 verified entries, 10 deliveries, 9 awareness records and no restarts. The 0.95× historical replay used real publishing. Tests and Sonar passed on all five PR heads; [#7](https://github.com/mukul-srv/hour-zero-sample-app/pull/7), [#8](https://github.com/mukul-srv/hour-zero-sample-app/pull/8), [#9](https://github.com/mukul-srv/hour-zero-sample-app/pull/9) and [#11](https://github.com/mukul-srv/hour-zero-sample-app/pull/11) merged. [#10](https://github.com/mukul-srv/hour-zero-sample-app/pull/10) remains draft because the Vite major bump needs a human. See [verification](evidence/verify-ledger-final.txt). Do not rerun on the updated release branches.

[PR #19](https://github.com/mukul-srv/hour-zero/pull/19) merged the launch handoff; [PR #20](https://github.com/mukul-srv/hour-zero/pull/20) merged the [ledger](../runs/unattended-2/ledger.jsonl), [steps log](../runs/unattended-2/steps.log) and [Morning Report](../runs/unattended-2/morning-report.md). The [Hour Zero main gate](https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero) returned `OK` at submission prep. It is separate from the sample PR gates.

## Supporting checks (separate from the unattended run)

| What | Result | Evidence |
|---|---|---|
| Publishing dry run | 5 fixes by local Tirion, 5 real PRs, 5 gates `OK`, 4 merged, the major bump left for a human | `docs/evidence/publish-dry-run.txt` |
| Tirion on the local 3B model | 12 of 12 pins with one retry allowed, 12 of 16 single attempts | `docs/evidence/tirion-local.txt` |
| Fixer rung 3 (7b) | one real pass in 98 s, about 27 tok/s at 4096 context | `docs/evidence/tirion-local.txt` |
| Omega agents on a local model | fixed order: 9 of 9 advisories through all five. Chosen by the model: 0 of 9 (3b), 2 of 9 (7b) | `docs/evidence/omega-agents.txt` |
| Live mode on the network | 50 KEV entries looked up, 2 npm advisories processed, an outage is reported | `docs/evidence/live-mode.txt` |
| Crew killed and restarted under the supervisor | 39 min 18 s mock replay, killed after 20 min, one resume, 94 valid entries | [drill log](evidence/restart-drill.txt), [long drill](evidence/restart-long.md) |
| Pull the plug, tamper test | I1 to I5 pass; an edited ledger is rejected | `docs/evidence/pull-the-plug.txt`, `docs/evidence/tamper.txt` |
| Deadlines | 24 h and 72 h checked against CRA Article 14(2) | `config/hourzero.config.json` |
| Vendored code, base images, imports | static signals in the exposure report | [limits](LIMITS.md) |

## Owner actions

Follow the [submission checklist](SUBMISSION.md) to confirm eligibility, record the ≤3-minute demo, complete the required feedback form and submit. Social posts and the Omega star draw are optional.

## Degraded or not tested

- The Omega agents only comment, and their text is often wrong. Plain code makes every decision.
- The Groq rung is tested with a fake binary only (skipped by the owner).
- See [other limitations](LIMITS.md).
