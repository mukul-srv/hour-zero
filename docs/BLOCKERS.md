# Blockers (human-only steps)

None block the unattended run.

## Resolved on 22 Dec 2026

- B1 GitHub CLI login, B4 sample repo published and set in the config.
- B2 `SONAR_TOKEN` is in the local `.env`.
- B5 the sample app is in SonarQube Cloud (automatic analysis, no workflow needed). The gate read `OK` within 38 s of opening a PR, and for all 5 PRs of the publishing dry run.

## Closed by decision

- B3 `GROQ_API_KEY`: the owner skipped Groq. That Fixer rung stays off and is tested with a fake binary only.
