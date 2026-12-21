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
  for (const entry of entries) {
    if (entry.type === 'awareness') {
      const key = entry.advisoryId ?? '';
      if (awareness.has(key)) problems.push({ code: 'invariant', seq: entry.seq, message: `I1: second awareness entry for ${key}` });
      awareness.add(key);
    }
    if (entry.type === 'merge' && (entry.actor !== 'verifier' || entry.payload['mergeAllowed'] !== true)) {
      problems.push({ code: 'invariant', seq: entry.seq, message: 'I4: merge entry not written by verifier with mergeAllowed' });
    }
  }
  return problems;
}

export function verifyLedger(path: string): VerifyResult {
  const { entries, corrupt } = readLedgerFile(path);
  const problems: VerifyProblem[] = corrupt.map((line) => ({ code: 'corrupt' as const, message: `line ${line} is not valid JSON` }));
  problems.push(...verifyEntries(entries));
  // The head file catches edits and deletions at the tail, which the chain alone cannot see.
  const head = readHead(path);
  if (head !== undefined) {
    const last = entries.at(-1);
    const atHead = entries.find((entry) => entry.seq === head.seq);
    if (last === undefined || last.seq < head.seq) {
      problems.push({ code: 'deleted', seq: head.seq, message: `ledger ends before the recorded head (seq ${head.seq})` });
    } else if (atHead !== undefined && atHead.hash !== head.hash) {
      problems.push({ code: 'edited', seq: head.seq, message: `entry seq ${head.seq} differs from the recorded head hash` });
    }
  }
  return { ok: problems.length === 0, entries: entries.length, problems };
}
