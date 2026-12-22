# Blockers (human-only steps)

## B1. GitHub CLI token invalid (found 2026-12-22 12:17 IST)
`gh auth status` reports: the token for account mukul-srv is invalid. `GITHUB_TOKEN` is not set either.
Effect: the crew cannot push, open PRs or read PR state. The sample repo cannot be published, and no hour-zero PR can be opened or merged from here.
Steps:
1. In a terminal run `gh auth login -h github.com` and finish the browser flow (scopes: repo, workflow).
2. Check with `gh auth status`.
3. Optional for the run: set `GITHUB_TOKEN` in `.env` (never commit it).

## B2. SONAR_TOKEN missing
Effect: the Verifier reads gate NONE and blocks every merge ("gate unavailable, merge blocked"). This is the safe, honest behaviour.
Steps:
1. SonarQube Cloud (org mukul-srv): My Account > Security > generate a token.
2. Put it in `.env` as `SONAR_TOKEN=...` (never commit it).
3. Import `hour-zero-sample-app` as a project, note its key, set `SONAR_SAMPLE_PROJECT_KEY` in `.env`.
4. Add the repo secret `SONAR_TOKEN` to hour-zero-sample-app and an analysis workflow.

## B5. Sample app has no SonarQube workflow or project
PRs on hour-zero-sample-app get no gate, so the Verifier reads NONE (gate unavailable, merge blocked).
Steps: import hour-zero-sample-app in SonarQube Cloud; add repo secret SONAR_TOKEN to it; add a sonar workflow; set SONAR_SAMPLE_PROJECT_KEY in the local env file.

## B3. GROQ_API_KEY missing
Effect: Fixer rung 4 (Groq) is skipped. Optional. Set `GROQ_API_KEY` in `.env` to enable it.

## B4. SAMPLE_REPO not set
Config still holds the placeholder. Depends on B1 (publishing hour-zero-sample-app).
