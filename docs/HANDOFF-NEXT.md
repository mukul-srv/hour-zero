# Handoff: state on 22 Dec and what is left

> SUPERSEDED by `docs/FINAL-STATUS.md`. Kept for history; the gaps and steps below are out of date.

For Person A (and anyone picking this up). Read with `03-HANDOFF-for-teammate.md` section 9 (unattended run) and section 11 (submission checklist).

## Where things stand

Person B's modules are done and on `main` (PRs #4 to #9): Archaeologist on real lockfiles, Tirion wrapper, Fixer (git worktrees, draft PRs), Verifier (tests in a worktree, Sonar gate, merge guard), docs. PR #3 (live feeds, Omega workflow, schedule, Ollama summary) is merged too.

Checked on `main` + PR #10:

| Check | Result |
|---|---|
| typecheck, lint | clean |
| vitest | 81 passed, 2 skipped (Linux-only gh tests; they pass in CI) |
| `scripts/pull-the-plug.sh` | I1 to I5 pass |
| SonarQube Cloud gate on `main` | OK |
| Archaeologist vs seed `expected.perRelease` | matches for all 10 items, decoys and duplicate included |
| Replay at speedup 120 (390 min of feed) | heartbeat every 10 min, Scribe tick every hour, chain valid |

Section 7 acceptance checks: all met in code and tests. "Fixer opens a real PR" and "Verifier merges on a real gate" are tested only against a local sample repo and fake `gh`, because the sample app is not on GitHub yet (see below).

## Open PRs

- **#10 Fix repeating schedule ticks and Omega workflow input.** Merge first. Without it a run writes one heartbeat and one Scribe tick in total, and live mode fails in the Omega workflow. CI and gate green.
- **This PR** (handoff doc only).

## What is left, in order

### 1. Publish the sample app (Person B or whoever has the account), about 20 min

```bash
bash scripts/build-sample-repo.sh ../hour-zero-sample-app
cd ../hour-zero-sample-app
gh repo create <owner>/hour-zero-sample-app --public --source . --push
git push origin --tags --all
```

Then in SonarQube Cloud: import `hour-zero-sample-app`, turn on PR analysis (automatic analysis or a GitHub Actions workflow), and note the project key.

Fill `.env` (gitignored, copy from `.env.example`):

```
SONAR_TOKEN=...
SAMPLE_REPO=<owner>/hour-zero-sample-app
SONAR_SAMPLE_PROJECT_KEY=<owner>_hour-zero-sample-app
HZ_SAMPLE_DIR=<path to a clone of the sample app>
HZ_PUBLISH=1
```

Do not run `npm ci` or `npm install` on tag `v0.9.0`. The scripts never do; the sample app also ships `.npmrc` with `ignore-scripts=true`.

### 2. Measure the Sonar wait (10 min)

Open one fix PR by hand on the sample app and time how long until SonarQube Cloud shows a gate for its head commit. Set `HZ_SONAR_WAIT_MS` a bit above that. The default is 0: the gate is read once, with no wait. Poll interval is `HZ_SONAR_POLL_MS` (default 30 s). The Verifier only trusts a gate for the exact commit it tested, so a too-short wait means "NONE" and no merge (safe, but nothing merges).

### 3. Real Tirion (optional)

`HZ_TIRION=real` runs `tirion --prompt`. Measured by A: `qwen2.5:3b` via Ollama bumps a pin in about 42 s but reformats files. The Fixer rejects any change outside `package.json`/`package-lock.json` or a wrong pin and flags `needsHuman`, so a bad edit cannot merge. If it keeps failing, leave `HZ_TIRION` unset: the deterministic editor makes the same pin change, and the README says which path ran.

### 4. Dry run (30 min)

```bash
HZ_REPLAY_SPEEDUP=12 npm run start -- replay
```

Check `steps.log`: awareness, exposure per tag, fix, gate, merge, heartbeats, hourly Scribe ticks. Check `morning-report.html`. With `HZ_PUBLISH=1`, check draft PRs appear on the sample app and only gate-OK ones are merged. v1.0.0 vite (major bump) must show under "Needs a human" and stay unmerged. v0.9.0 (end of support) gets an exposure report and no fix PR.

### 5. The unattended run (section 9 of the original handoff)

Not done yet. `runs/unattended-demo/` is a 2-second compressed run, not the 6 h 40 min run the submission needs.

1. All PRs merged, `main` gate OK, `.env` filled, `HZ_MODE=replay`, `HZ_REPLAY_SPEEDUP=1`.
2. `git tag unattended-run-1 && git push --tags`
3. `scripts/start-unattended.sh`
4. Do not touch it. If it dies, the restart logic must bring it back; note the time.
5. After at least 6 h 40 min: `npm run build && node dist/index.js verify-ledger` prints OK. Commit `runs/<runId>/` and push.

Record the pull-the-plug test separately (`bash scripts/pull-the-plug.sh`), outside that window.

### 6. Submission (section 11)

- [ ] README final pass (setup, how to run, how it works, limits, replay disclosure, AI tools incl. Tirion). Most of it is there.
- [ ] SonarQube Cloud project link in README, gate OK on `main`
- [ ] `runs/` with the 6 h 40 min unattended log
- [ ] Demo video, 3:00 cap (storyboard in `docs/DEMO.md`)
- [ ] Feedback form on Tirion and Omega
- [ ] Optional: social posts, star the Omega repo

## Known gaps (say them, do not hide them)

- Omega agents in `src/crew/omega.ts` are a stub: no model runs. The deterministic orchestrator does the work; exposure analysis runs through an Omega workflow (recipe 39) and ticks through Omega schedules (recipe 41). `docs/LIMITS.md` and `docs/OPEN-QUESTIONS.md` list the rest.
- Live mode (`HZ_MODE=live`) is unit-tested only, not run against the network.
- Not covered: vendored code, base images, reachability.
- 24 h / 72 h deadline template not checked against current official guidance. Agents never file anything; they draft.

## Where things are

| Need | File |
|---|---|
| Plan B phases | `docs/PLAN-B.md` |
| Env switches | `README.md` (sample-app section), `.env.example` |
| Merge rule | `src/crew/verifier.ts` (`mergeAllowed`) |
| Gate read | `src/sonar/gate.ts` |
| Fix branches and PRs | `src/crew/fixer.ts` |
| Tirion call and safety rules | `src/tirion/run.ts` |
| Status and future scope | `docs/STATUS.md` |
