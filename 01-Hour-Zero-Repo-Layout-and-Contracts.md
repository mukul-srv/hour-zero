# Hour Zero: Repo Layout and Contracts

Locked idea: an overnight Omega crew that handles the first 24 hours after a vulnerability is announced. It works out which released versions of a product are exposed, drafts verified fixes with Tirion, lets nothing merge until tests and the SonarQube gate pass, and keeps a tamper-evident ledger with a crash-safe "awareness" clock. A human files anything with a regulator. The crew only drafts.

Two repos:

| Repo | Purpose | Owner |
|---|---|---|
| `hour-zero` | The crew (the hackathon submission). Public, started during the event. | Person A |
| `hour-zero-sample-app` | The "product" the crew protects: 3 tagged releases, real lockfiles. Public, also connected to SonarQube Cloud. | Person B |

## 1. Layout of `hour-zero`

```
hour-zero/
├─ README.md                  setup, how to run, HOW IT WORKS, honest limits, AI tools used, "feed is a replay"
├─ .env.example               keys as placeholders only (never commit .env)
├─ .gitignore                 node_modules, .env, work/  (NOT runs/ : the run log is submission evidence)
├─ package.json  tsconfig.json  sonar-project.properties
├─ .github/workflows/sonar.yml
├─ docs/
│  ├─ PLAN.md                 written by Tirion before building
│  ├─ ARCHITECTURE.md
│  ├─ CONTRACTS.md            copy of section 3 below
│  ├─ LIMITS.md               vendored code, base images, reachability: not covered (say so)
│  ├─ OPEN-QUESTIONS.md       anything about Omega/Tirion/Sonar we could not verify
│  └─ DEMO.md                 3-minute storyboard
├─ config/
│  ├─ hourzero.config.json    sampleRepo, supported tags, clock template, mode, replaySpeedup
│  └─ support.json            tag -> supported | end-of-support
├─ data/advisories.seed.json  the replay feed (provided)
├─ contracts/                 *.schema.json for every type in section 3
├─ src/
│  ├─ index.ts                CLI: start | replay | verify-ledger | report
│  ├─ contracts/types.ts
│  ├─ crew/                   Omega agents, one file per role
│  │  ├─ orchestrator.ts      wires roles, handoffs, schedule, checkpoint/resume   (A)
│  │  ├─ watcher.ts           polls feed, dedupes by alias set, stamps awareness   (A)
│  │  ├─ archaeologist.ts     per-tag exposure from lockfiles                      (B)
│  │  ├─ fixer.ts             calls Tirion headless, opens PR on release branch    (B)
│  │  ├─ verifier.ts          tests + SonarQube gate, the ONLY role that may merge (B)
│  │  └─ scribe.ts            ledger, clock board, Morning Report                  (A)
│  ├─ ledger/                 chain.ts (append-only JSONL, SHA-256), clock.ts, verify.ts   (A)
│  ├─ state/                  store.ts (checkpoint to disk), resume.ts             (A)
│  ├─ feed/                   replay.ts (A), kev.ts + osv.ts (A, live mode, stretch)
│  ├─ tirion/run.ts           headless wrapper around `tirion --prompt`            (B)
│  ├─ sonar/gate.ts           reads quality-gate status for a PR                   (B)
│  └─ report/                 morning-report.ts + template.html                    (A)
├─ scripts/
│  ├─ pull-the-plug.sh        start, kill -9 mid-fix, restart, assert awareness ts unchanged
│  ├─ start-unattended.sh     one command for the 6h+ run (writes runs/<runId>/)
│  └─ mock-mode.sh            run the whole pipeline with mock B-modules
├─ test/                      unit + one end-to-end replay at speedup 60
└─ runs/                      COMMITTED. ledger.jsonl, steps.log, morning-report.html/.md, state snapshots
```

Mocks first: A ships mock versions of `archaeologist`, `fixer`, `verifier` that return contract-valid output from fixtures, so the pipeline runs end to end on day one. B replaces them one at a time without breaking A.

## 2. Crew and handoff flow

```
Watcher ─▶ Archaeologist ─▶ Fixer ─▶ Verifier ─▶ Scribe
  │ stamp awareness   │ per-tag      │ Tirion      │ tests +     │ ledger,
  │ (once per alias   │ exposure     │ headless    │ Sonar gate, │ clock board,
  │  set, ever)       │ + role       │ patch + PR  │ merge only  │ Morning Report
  ▼                   ▼              ▼             ▼ if OK       ▼
                      every step appends a hash-chained ledger entry
```

Heartbeats: the Watcher polls every 10 minutes (heartbeat entry); the Scribe re-verifies the whole chain and refreshes the Morning Report hourly. These make long quiet stretches visible in the run log.

## 3. Contracts (the ONLY thing A and B must agree on)

```ts
// src/contracts/types.ts
export type ISO = string; // UTC, e.g. "2026-12-22T10:31:07.123Z"

export interface Advisory {                  // one feed delivery (see data/advisories.seed.json)
  feedItemId: string;
  deliveredAs: string;                       // id as delivered (CVE or GHSA)
  canonicalId: string;                       // CVE if known
  aliases: string[];
  class: 'vulnerability' | 'malicious-version' | 'duplicate';
  package: { ecosystem: 'npm'; name: string };
  affected: Array<{ introduced: string; fixed?: string }>;   // semver ranges
  summary: string;
  kev?: { dateAdded: string; dueDate: string; knownRansomwareCampaignUse: string; catalogName: string };
}

export interface LedgerEntry {
  seq: number;
  recordedAt: ISO;                           // when WE wrote it
  runId: string;
  actor: 'watcher'|'archaeologist'|'fixer'|'verifier'|'scribe'|'orchestrator';
  type: 'awareness'|'exposure'|'fix'|'gate'|'merge'|'report'|'heartbeat'|'resume'|'chain-verify'|'note';
  advisoryId?: string;                       // canonicalId
  payload: Record<string, unknown>;
  prevHash: string;                          // "GENESIS" for seq 0
  hash: string;                              // sha256(canonical JSON of entry without hash)
}

// INVARIANTS (tests must enforce these)
// I1  exactly ONE `awareness` entry per canonical advisory, ever. Re-delivery under another alias,
//     a restart, or a resume must NOT create a second one and must NOT change the first one's timestamp.
// I2  awareness.recordedAt is the clock start. Deadlines = recordedAt + clock template (default 24h early
//     warning, 72h notification; verify against current guidance before the demo; it is a template).
// I3  after kill -9 + restart: a `resume` entry is appended, chain stays valid, nothing finished is redone.
// I4  only `verifier` writes `merge` entries, and only when mergeAllowed === true.
// I5  `verify-ledger` fails loudly if any entry was edited, deleted or reordered.

export interface ExposureReport {            // archaeologist -> fixer
  advisoryId: string;
  tag: string;                               // e.g. "v1.0.0"
  status: 'exposed' | 'not-exposed' | 'unknown';
  role?: 'prod' | 'dev';                     // dev = build tooling, not shipped in the artifact
  resolvedVersion?: string;
  evidence: { lockfilePath: string; commit: string; entryPath?: string; note?: string };
  support: 'supported' | 'end-of-support';
  fixHint?: { targetVersion: string; requiresMajor: boolean; noBackport?: boolean };
}

export interface FixResult {                 // fixer -> verifier
  advisoryId: string; tag: string;
  branch: string; prUrl?: string;
  tirionRunId: string; diffStat: string;
  needsHuman: boolean; reason?: string;      // e.g. major bump, no backport
  supersedes?: string;                       // id of an older open fix this one replaces
}

export interface GateResult {                // verifier -> scribe
  prRef: string;
  testsPassed: boolean;
  sonarGate: 'OK' | 'ERROR' | 'NONE';
  mergeAllowed: boolean;                     // testsPassed && sonarGate === 'OK' && !needsHuman
  checkedAt: ISO;
}
```

Rules for every module: pure-ish (take input JSON, return output JSON), no hidden state outside `state/store.ts`, safe to call twice with the same input (idempotent, because resume may replay a step).

## 4. Hard safety rules (apply to every prompt and every script)

1. NEVER run `npm ci` or `npm install` on tag `v0.9.0` of the sample app. Its lockfile is a hand-made fixture that pins `eslint-config-prettier@8.10.1`, a compromised version that has been removed from the registry. All analysis of it is static.
2. Every install anywhere uses `--ignore-scripts`.
3. Only install `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`, `@future-agi/omega` (CLI). NEVER anything from the `@omega` scope.
4. No employer code, data or secrets. Secrets only in `.env` (gitignored). Run `git grep -nI -E "(api[_-]?key|secret|token)"` before every push.
5. Agents never file anything with a regulator. They draft; a human files.

## 5. Not yet verified (check in the first spike, write answers in docs/OPEN-QUESTIONS.md)

- Exact Omega APIs for crash-safe workflow, schedules and agent handoffs: follow cookbook 39, 41, 45, 46, 52 literally.
- Whether `tirion --prompt` can be run from an Omega worker and returns a usable exit status and diff.
- How to read the SonarQube Cloud quality-gate status for a PR (web API `api/qualitygates/project_status`, or the SonarQube MCP server). Do NOT depend on `sonar remediate`: it needs a paid plan.
- Current wording of the 24h/72h notification timelines in the Commission guidance.
