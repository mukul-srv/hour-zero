# Decisions

- 2026-12-22 12:20 IST: `.env` is blocked from reading by the tool policy, so env presence is checked through process env only. Reason: safest; no secret read.
- 2026-12-22 12:20 IST: Tests run through the CI lock wrapper (`node ~/.claude/hooks/ci-lock.js -- npm test`), required by a local hook.
- 2026-12-22 12:25 IST: gh auth is invalid, so network-side steps (sample repo publish, PRs, Sonar timing) are recorded in BLOCKERS.md and work continues on local code and tests.
- 2026-12-22 14:08 IST: published https://github.com/mukul-srv/hour-zero-sample-app (PUBLIC) from scripts/build-sample-repo.sh; tags v0.9.0 v1.0.0 v1.1.0 and branches main release/1.0 release/1.1 confirmed on remote. Config sampleRepo set. Nothing installed at v0.9.0.
