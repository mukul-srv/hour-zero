# ![Hour Zero — Overnight vulnerability response](docs/hour-zero.svg)

<p align="center">
  <strong><a href="https://mukul-srv.github.io/hour-zero/">Try First Light</a></strong> &nbsp; · &nbsp;
  <a href="runs/unattended-2/morning-report.md">Morning Report</a> &nbsp; · &nbsp;
  <a href="#quickstart">Quickstart</a> &nbsp; · &nbsp;
  <a href="#how-the-crew-works">Architecture</a> &nbsp; · &nbsp;
  <a href="runs/unattended-2/steps.log">Run log</a> &nbsp; · &nbsp;
  <a href="https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero">Quality gate</a>
</p>

When a vulnerability lands overnight, **Hour Zero** checks which releases shipped it. Omega coordinates the work, Tirion prepares patches, and the verifier checks each commit against tests, SonarQube and release policy. By morning, maintainers can see what changed and what still needs their judgment.

## Five fixes passed. Four merged.

On 23 December 2026, Hour Zero replayed historical CISA KEV and OSV advisories against three releases of [Halcyon Status](https://github.com/mukul-srv/hour-zero-sample-app). The pull requests, checks and merges were real.

[![Release decisions: v1.0 merged #7 and #8 but held #10 for review. v1.1 merged #9 and #11. All five passed tests and SonarQube.](docs/shift.svg)](runs/unattended-2/morning-report.md)

> **Why [#10](https://github.com/mukul-srv/hour-zero-sample-app/pull/10) stayed in draft**
>
> Vite had no backport for release 1.0. The proposed major upgrade passed every check, but only a maintainer could accept the breaking change.

The crew ran **6 h 50 min 40 s** without a restart. It identified 9 distinct advisories across 10 deliveries and checked 27 advisory–release pairs. [#7](https://github.com/mukul-srv/hour-zero-sample-app/pull/7), [#8](https://github.com/mukul-srv/hour-zero-sample-app/pull/8), [#9](https://github.com/mukul-srv/hour-zero-sample-app/pull/9) and [#11](https://github.com/mukul-srv/hour-zero-sample-app/pull/11) merged. Tirion needed a retry on #9.

[103 verified ledger entries](runs/unattended-2/ledger.jsonl) · [Timestamps and outcomes](docs/evidence/verify-ledger-final.txt) · [All run artifacts](runs/unattended-2/)

## Quickstart

Use Node.js **22.18+** in a fresh clone. No `.env`, model, or GitHub account is needed for the fixture replay.

```sh
git clone https://github.com/mukul-srv/hour-zero.git
cd hour-zero
npm ci --ignore-scripts
npm run start -- verify-ledger runs/unattended-2/ledger.jsonl
npm run start -- replay --speedup 600 --run-id quickstart
```

**Verify the original.** Expect `ledger OK: 103 entries`. The run used tag `unattended-run-2` (`a49fbc7`); the evidence was committed afterwards.

**Inspect your replay.** After about 40 seconds, open `runs/quickstart/morning-report.html` and compare it with the [published report](runs/unattended-2/morning-report.md). This replay uses fixture lockfiles, simulated fixes and checks, and no model commentary. It publishes nothing.

Omega may print `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`. Without a tool journal, a tool call can run again after a crash. Hour Zero uses its own ledger step keys to avoid recording completed work twice. The drill below checks that protection.

### Pull the plug

```sh
node scripts/restart-drill.mjs
```

The drill stops a real crew process mid-job and lets the supervisor restart it with the same run ID. It uses mock publishing. In the [long drill](docs/evidence/restart-long.md), all 49 earlier ledger entries survived, 51 step keys were unique, and all ten deliveries completed. This is separate from the uninterrupted shift.

To resume your own interrupted replay, repeat its command with the same `--run-id`. Choose a fresh ID to start over. **Never reuse `unattended-2`** or publish another replay to the sample release branches: the run already changed them.

## Choose a mode

`replay` changes the feed, **not** write permissions. The CLI prints the mode before processing. Start with a fresh run ID and no credentials.

| Mode | Data and permissions | Execution and output |
| --- | --- | --- |
| Fixture replay | Saved deliveries, no `HZ_SAMPLE_DIR` | Local simulation, ledger and morning reports |
| Live crew | Public KEV and OSV reads; same write settings as replay | Package revisions share an advisory clock. Check `live-coverage.json` and the report before clearing a release. |
| Checkout | `HZ_SAMPLE_DIR` set, publishing off | Git and optional fixer tools run on the host and can modify local branches and worktrees. |
| Publish | `HZ_PUBLISH=1` and authenticated GitHub CLI | Pushes branches and opens drafts. Merging also requires `HZ_AUTO_MERGE=1`, Sonar and the [isolated verification policy](docs/VERIFICATION.md#release-crew-merge-policy). |
| Stepwell | Engine URL and token when required | Same crew permissions; replay uses frozen input. Start a new run for a new feed snapshot. |
| Platform | Synthetic pilot or configured targets and catalog | Separate state directories. Local evidence and review only unless production delivery is explicitly requested. |

## How the crew works

![Watcher records awareness, Archaeologist checks releases, Fixer asks Tirion for a patch, and Verifier checks tests, SonarQube and review policy. Scribe reports both merges and holds.](docs/crew.svg)

[Explore the architecture](docs/ARCHITECTURE.md) · [Inspect the data contracts](docs/CONTRACTS.md) · [Review the limits](docs/LIMITS.md)

| Role | What it does | Where to inspect it |
| --- | --- | --- |
| Watcher | Connects aliases so a duplicate advisory cannot reset the awareness clock. | [Watcher](src/crew/watcher.ts) |
| Archaeologist | Reads lockfiles at each tag without installing packages. Reports exposure, support status, imports, vendored copies and base images. | [Analysis](src/crew/archaeologist.ts) |
| Fixer | Asks Tirion for an exact pin on a supported release. Rejects unrelated edits and unexpected commits. | [Fixer](src/crew/fixer.ts) |
| Verifier | Tests the proposed commit and checks its PR gate. Only this role can merge. | [Verifier](src/crew/verifier.ts) |
| Scribe | Turns the ledger into Markdown and HTML with deadlines, PRs and decisions left to a human. | [Report](src/report/morning-report.ts) |

**Omega runs the workflow.** The [orchestrator](src/crew/orchestrator.ts) uses checkpoints for exposure analysis and scheduled heartbeats and report updates. The [five Omega agents](src/crew/omega.ts) review advisories in a fixed order when a model is configured. All five participated on [9 of 9 advisories](docs/evidence/omega-agents.txt). Their notes can be wrong, so code decides exposure and merge eligibility.

**Tirion edits; SonarQube gates.** All five published fixes came through Tirion. The [local model trials](docs/evidence/tirion-local.txt) included 12 successful pins with retries allowed and a separate 7B run. A deterministic fallback requires human review. Failed tests, missing analysis, or a gate other than `OK` block merging. The [sample PR project](https://sonarcloud.io/dashboard?id=mukul-srv_hour-zero-sample-app) is separate from Hour Zero’s own main-branch gate.

## First Light · Interactive demo

Explore five synthetic incidents, review a proposed backport, and see why two changes stay blocked. Try Slack, Teams and Jira previews without connecting any accounts. Decisions live only in your browser tab. The separate scan panel shows verified totals from the root npm lockfile on `main`, not the fictional incidents.

The [landing page](demo/index.html) compares a merged fix with one held for review. Choose **Try the scanner** or bookmark [First Light](demo/dashboard.html) directly. To run it locally, serve only the `demo` directory with `python -m http.server 8000 --bind 127.0.0.1 --directory demo` and open the address printed by Python. Scan totals are unavailable locally unless you supply `metrics.json`; the hosted monitor generates it after each complete assessment.

Operator tools: [verified backports](docs/platform-remediation.md) · [GitHub review check](docs/review-check.md) · [draft reporting clocks](docs/platform-deadlines.md) · [scope and limits](docs/STATUS.md)

## Local platform pilot

After setup, run `npm run platform -- pilot` and open the printed dashboard path. The pilot uses two synthetic repositories and five ecosystems. It generates review-only pin changes, regression checks, rollback instructions, a CycloneDX inventory and a regulatory draft. It never publishes changes or contacts external services.

[Run the pilot and verify evidence](docs/PLATFORM.md) · [Supported manifests](docs/platform-inventory.md) · [Optional team delivery](docs/platform-delivery.md)

This is a post-event extension. The December 23 run above used the original npm crew.

## Verify application behavior

Use the [repository-owned verification workflow](docs/VERIFICATION.md) to compare clean baseline and candidate revisions in offline containers. Review generated probes before adopting them. A passing result covers the approved checks only; the workflow never merges changes.

## Run modes

| Goal | Command |
| --- | --- |
| Replay at original spacing (6½ hours) | `npm run start -- replay` |
| Run under the restart supervisor | `npm run unattended` |
| Check the newest 50 CISA KEV entries against OSV for npm matches | `HZ_MODE=live npm run start -- start` (POSIX shell; [network evidence](docs/evidence/live-mode.txt)) |
| Run the crew as a [Stepwell](https://github.com/mukul-srv/stepwell) workflow (Node 24; [how](docs/ARCHITECTURE.md#stepwell-optional)) | `HZ_STEPWELL_URL=http://127.0.0.1:7233 HZ_STEPWELL_TOKEN=... npm run start -- replay` |
| Check the project | `npm run typecheck && npm run lint && npm test` |

<details>
<summary><strong>Enable local agents, real edits, or publishing</strong></summary>

Start from [.env.example](.env.example). The supervisor reads `.env`; for direct CLI commands export variables in the shell. Keep credentials out of Git.

1. **Local review:** start Ollama with `qwen2.5:3b` available and set `HZ_OMEGA_MODEL=qwen2.5:3b`. Run `npm run start -- replay` with a fresh run ID. Look for `note` entries in the ledger. `HZ_OMEGA_HANDOFF=model` enables experimental model-selected routing, which proved less reliable than fixed order.
2. **Real repository:** use a disposable clone you control with the expected tags and release branches. `bash scripts/build-sample-repo.sh ../hour-zero-sample-app` builds a local sample. Set `HZ_SAMPLE_DIR` to its absolute path and optionally `HZ_WORK_DIR` for worktrees. Never install dependencies from the sample lockfiles.
3. **Real edits:** install Tirion, set `HZ_TIRION=real` and point `HZ_TIRION_BIN` at the executable. The default provider/model is `ollama` / `qwen2.5:3b`; override with `HZ_TIRION_PROVIDER` and `HZ_TIRION_MODEL`. The optional 7B rung requires `OLLAMA_CONTEXT_LENGTH=4096` and measured `HZ_FIXER_7B_TPS` of at least 8. Groq was not used in the shift.
4. **Publishing changes a repository.** Only on your own test remote, authenticate `gh` and set `HZ_PUBLISH=1` for pushes and draft PRs. Real targets remain proposal-only, including on resume. Merging additionally requires the [explicit, repository-bound verification policy](docs/VERIFICATION.md#release-crew-merge-policy); the historical sample has no such policy.

</details>

## Scope and credits

The [deadline template](config/hourzero.config.json) helps teams prepare a response. Hour Zero never files a regulatory report. Static import and vendoring signals are not proof of runtime reachability. See [limits](docs/LIMITS.md), [contracts](docs/CONTRACTS.md) and [verification results](docs/FINAL-STATUS.md).

Built for [WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift). Tirion was the primary coding agent for planning, implementation, tests and documentation. We also used Claude through Tirion and Claude Code (Opus 5.5) for release analysis, fixes, verification and sample fixtures. Runtime tooling: `@future-agi/omega-*`, Ollama with Qwen 2.5 (3B and 7B trials), GitHub CLI and SonarQube Cloud.
