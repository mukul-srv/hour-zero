# Decisions

- 2026-12-22 12:20 IST: `.env` is blocked from reading by the tool policy, so env presence is checked through process env only. Reason: safest; no secret read.
- 2026-12-22 12:20 IST: Tests run through the CI lock wrapper (`node ~/.claude/hooks/ci-lock.js -- npm test`), required by a local hook.
- 2026-12-22 12:25 IST: gh auth is invalid, so network-side steps (sample repo publish, PRs, Sonar timing) are recorded in BLOCKERS.md and work continues on local code and tests.
