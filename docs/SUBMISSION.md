# Hour Zero — Night Shift submission

[WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift) closes **23 December 2026, 11:59 PM IST**. The run is complete. This is a draft, not a submission.

## Project description (paste into the form)

Hour Zero answers three questions after a vulnerability announcement: which shipped versions are exposed, when did we first know, and what can we safely fix before morning? It checks release lockfiles, records first awareness in a hash-chained ledger and produces a Morning Report. Duplicate advisories do not reset the clock. Humans handle regulatory filings.

We replayed historical advisories unattended for 6 h 50 min on 23 December. Publishing was real: Tirion prepared five fixes on the sample app. Tests and SonarQube Cloud passed on all five PR heads. The verifier merged four and held a Vite major upgrade for human review. A separate crash drill showed that the crew resumes without resetting awareness.

## Tools and AI disclosure (paste into the form)

Tirion was our primary coding tool and ran headless to prepare dependency fixes. We also used Claude Code during development and Ollama to run local Qwen2.5 models (3B and 7B). Future AGI Omega handled checkpointed exposure analysis, scheduled heartbeats and reports, and ran five agents in a fixed order. Their notes are advisory. Deterministic code checks changes, runs tests and enforces the SonarQube Cloud gate and human-review rules.

## Links for judges

- Public repository: https://github.com/mukul-srv/hour-zero
- Hour Zero `main`: https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero — gate `OK` when checked. Recheck after the last merge.
- [Unattended log](../runs/unattended-2/steps.log) · [ledger](../runs/unattended-2/ledger.jsonl) · [verification](evidence/verify-ledger-final.txt) · [Morning Report](../runs/unattended-2/morning-report.md). The 103 entries span 6 h 50 min 39.826 s, exceeding six hours. No restart during this run.
- Separate restart proof: [supervisor drill](evidence/restart-long.md) · [recovery checks](evidence/pull-the-plug.txt).
- [Public sample app](https://github.com/mukul-srv/hour-zero-sample-app) · [sample dashboard](https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero-sample-app) · [PR outcomes and evidence](FINAL-STATUS.md).

## Owner checklist

- [ ] Confirm every team member registered and the repository was public during the event. Check public access to the evidence and a passing Hour Zero `main` gate before submitting.
- [ ] Record and link a [demo](DEMO.md) **≤3 minutes**. Show the project working, Tirion fixes, Omega workflow and agents, passing Sonar `main` and PR checks, the six-hour log, separate restart proof and final report. Use saved evidence; do not relaunch. Test the video link signed out.
- [ ] Complete the **required short feedback form** for both Tirion and Omega using [these answers](drafts/feedback.md).
- [ ] Submit the project description, tool disclosure, repository, evidence and video through the event page. Save confirmation.

Optional: publish on both [X and LinkedIn](drafts/social.md) for the social challenge. Starring Omega for the prize draw is separate and optional.
