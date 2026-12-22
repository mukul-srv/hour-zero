// Contracts shared by the crew roles. Copied from docs/CONTRACTS.md; change only together with contracts/*.schema.json.
export type ISO = string; // UTC, e.g. "2026-12-22T10:31:07.123Z"

export interface Advisory {
  feedItemId: string;
  deliveredAs: string; // id as delivered (CVE or GHSA)
  canonicalId: string; // CVE if known
  aliases: string[];
  class: 'vulnerability' | 'malicious-version' | 'duplicate';
  package: { ecosystem: 'npm'; name: string };
  affected: Array<{ introduced: string; fixed?: string }>; // semver ranges
  summary: string;
  kev?: { dateAdded: string; dueDate: string; knownRansomwareCampaignUse: string; catalogName: string };
}

export type Actor = 'watcher' | 'archaeologist' | 'fixer' | 'verifier' | 'scribe' | 'orchestrator';
export type EntryType =
  | 'awareness'
  | 'exposure'
  | 'fix'
  | 'gate'
  | 'merge'
  | 'report'
  | 'heartbeat'
  | 'resume'
  | 'chain-verify'
  | 'note';

export interface LedgerEntry {
  seq: number;
  recordedAt: ISO; // when WE wrote it
  runId: string;
  actor: Actor;
  type: EntryType;
  advisoryId?: string; // canonicalId
  payload: Record<string, unknown>;
  prevHash: string; // "GENESIS" for seq 0
  hash: string; // sha256(canonical JSON of entry without hash)
}

// INVARIANTS (enforced by tests in test/invariants.test.ts)
// I1  exactly ONE `awareness` entry per canonical advisory, ever.
// I2  awareness.recordedAt is the clock start. Deadlines = recordedAt + clock template.
// I3  after kill -9 + restart: a `resume` entry is appended, chain stays valid, nothing finished is redone.
// I4  only `verifier` writes `merge` entries, and only when mergeAllowed === true.
// I5  `verify-ledger` fails loudly if any entry was edited, deleted or reordered.

export interface ExposureReport {
  advisoryId: string;
  tag: string; // e.g. "v1.0.0"
  status: 'exposed' | 'not-exposed' | 'unknown';
  role?: 'prod' | 'dev'; // dev = build tooling, not shipped in the artifact
  resolvedVersion?: string;
  evidence: { lockfilePath: string; commit: string; entryPath?: string; note?: string };
  support: 'supported' | 'end-of-support';
  fixHint?: { targetVersion: string; requiresMajor: boolean; noBackport?: boolean };
}

export interface FixResult {
  advisoryId: string;
  tag: string;
  branch: string;
  prUrl?: string;
  tirionRunId: string;
  diffStat: string;
  needsHuman: boolean;
  reason?: string; // e.g. major bump, no backport
  supersedes?: string; // id of an older open fix this one replaces
  how?: string; // Fixer ladder rung that produced the edit: tirion | tirion-retry | tirion-7b | tirion-groq | deterministic-fallback | mock
  tokenSpend?: number; // rough token estimate of a Groq rung
}

export interface GateResult {
  prRef: string;
  testsPassed: boolean;
  sonarGate: 'OK' | 'ERROR' | 'NONE';
  mergeAllowed: boolean; // testsPassed && sonarGate === 'OK' && !needsHuman
  checkedAt: ISO;
}
