import type { LedgerEntry } from '../contracts/types.js';
import { GENESIS, hashEntry, readHead, readLedgerFile } from './chain.js';

export type VerifyCode = 'edited' | 'deleted' | 'reordered' | 'corrupt' | 'invariant';

export interface VerifyProblem {
  code: VerifyCode;
  seq?: number;
  message: string;
}

export interface VerifyResult {
  ok: boolean;
  entries: number;
  problems: VerifyProblem[];
}

export function verifyEntries(entries: readonly LedgerEntry[]): VerifyProblem[] {
  const problems: VerifyProblem[] = [];
  let prevHash = GENESIS;
  entries.forEach((entry, index) => {
    const { hash, ...body } = entry;
    if (hashEntry(body) !== hash) {
      problems.push({ code: 'edited', seq: entry.seq, message: `entry at position ${index} (seq ${entry.seq}) does not match its hash` });
    }
    if (entry.seq !== index) {
      const code = entry.seq > index ? 'deleted' : 'reordered';
      problems.push({ code, seq: entry.seq, message: `position ${index} holds seq ${entry.seq}` });
    } else if (entry.prevHash !== prevHash) {
      problems.push({ code: 'reordered', seq: entry.seq, message: `seq ${entry.seq} does not link to the entry before it` });
    }
    prevHash = hash;
  });
  return [...problems, ...invariantProblems(entries)];
}

/** I1 and I4 read back from the ledger itself. */
function invariantProblems(entries: readonly LedgerEntry[]): VerifyProblem[] {
  const problems: VerifyProblem[] = [];
  const awareness = new Set<string>();
  const steps = new Map<string, LedgerEntry>();
  for (const entry of entries) {
    if (entry.runId !== entries[0]?.runId) problems.push({ code: 'invariant', seq: entry.seq, message: 'Mixed run IDs' });
    const step = entry.payload['step'];
    if (typeof step === 'string') {
      if (steps.has(step)) problems.push({ code: 'invariant', seq: entry.seq, message: `Repeated step ${step}` });
      steps.set(step, entry);
    }
    if (entry.type === 'awareness') {
      const key = entry.advisoryId ?? '';
      if (awareness.has(key)) problems.push({ code: 'invariant', seq: entry.seq, message: `I1: second awareness entry for ${key}` });
      awareness.add(key);
    }
    if (entry.type !== 'merge') continue;
    const gate = typeof step === 'string' && step.startsWith('merge:') ? steps.get(`gate:${step.slice(6)}`) : undefined;
    if (entry.actor !== 'verifier' || entry.payload['mergeAllowed'] !== true || gate?.type !== 'gate' || gate.actor !== 'verifier' ||
        !entry.advisoryId || gate.advisoryId !== entry.advisoryId || !entry.payload['tag'] || gate.payload['tag'] !== entry.payload['tag'] ||
        !entry.payload['prRef'] || gate.payload['prRef'] !== entry.payload['prRef'] || gate.payload['testsPassed'] !== true ||
        gate.payload['sonarGate'] !== 'OK' || gate.payload['mergeAllowed'] !== true ||
        (entry.payload['headSha'] !== undefined && entry.payload['headSha'] !== gate.payload['headSha'])) {
      problems.push({ code: 'invariant', seq: entry.seq, message: 'I4: merge requires a matching earlier passing verifier gate' });
    }
  }
  return problems;
}

export function verifyLedger(path: string, expectedRunId?: string): VerifyResult {
  const { entries, corrupt } = readLedgerFile(path);
  const problems: VerifyProblem[] = corrupt.map((line) => ({ code: 'corrupt' as const, message: `line ${line} is not a valid ledger entry` }));
  problems.push(...verifyEntries(entries));
  // The head file catches edits and deletions at the tail, which the chain alone cannot see.
  const head = readHead(path);
  if (expectedRunId !== undefined && entries.some(e => e.runId !== expectedRunId)) {
    problems.push({ code: 'invariant', message: 'Ledger does not belong to this run' });
  }
  if (head === null) {
    problems.push({ code: 'corrupt', message: 'Invalid ledger head' });
  } else if (head === undefined) {
    problems.push({ code: 'corrupt', message: 'Missing ledger head: unanchored evidence' });
  } else {
    const last = entries.at(-1);
    const atHead = entries.find((entry) => entry.seq === head.seq);
    if (last === undefined || last.seq < head.seq) {
      problems.push({ code: 'deleted', seq: head.seq, message: `ledger ends before the recorded head (seq ${head.seq})` });
    } else if (last.seq > head.seq) {
      problems.push({ code: 'corrupt', message: 'Incomplete ledger head update' });
    } else if (atHead !== undefined && atHead.hash !== head.hash) {
      problems.push({ code: 'edited', seq: head.seq, message: `entry seq ${head.seq} differs from the recorded head hash` });
    }
  }
  return { ok: problems.length === 0, entries: entries.length, problems };
}
