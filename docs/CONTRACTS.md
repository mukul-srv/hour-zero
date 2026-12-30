# Contracts

Copied verbatim from section 3 of docs/hz-pack/01-Hour-Zero-Repo-Layout-and-Contracts.md.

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
  affected: Array<{ introduced: string; fixed?: string; lastAffected?: string; limit?: string }>; // inclusive start; exclusive fixed/limit or inclusive lastAffected
  versions?: string[];                       // exact npm versions, unioned with ranges
  unsupportedEvidence?: string[];            // no negative version verdict while incomplete
  revision?: string;                         // live package evidence digest; alias changes affect feedItemId only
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
  // Optional static signals. None of them changes status or fixHint. See docs/LIMITS.md.
  reachability?: { signal: 'imported' | 'not-imported' | 'unknown'; files: string[]; note: string };   // import signal, not call-graph proof
  vendored?: { result: 'found' | 'none-found' | 'unknown'; copies: Array<{ path: string; version: string }>; note: string };  // no automatic fix
  baseImages?: { result: 'listed' | 'unknown'; images: Array<{ dockerfile: string; image: string; pinned: boolean }>; note: string };  // inventory, not a CVE scan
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
  headSha?: string; // Tested commit; required for GitHub merges, including on resume.
  verification?: {
    base: string; branch: string; baseline: string; candidate: string; policySha256: string;
    name: string; from: string; to: string; decision: string;
  };
  testsPassed: boolean;
  sonarGate: 'OK' | 'ERROR' | 'NONE';
  mergeAllowed: boolean;                     // Real PRs require opt-in + isolated VERIFIED + exact SHA Sonar OK + no hold.
  checkedAt: ISO;
}
```

Rules for every module: pure-ish (take input JSON, return output JSON), no hidden state outside `state/store.ts`, safe to call twice with the same input (idempotent, because resume may replay a step).

