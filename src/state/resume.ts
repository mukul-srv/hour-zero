import { existsSync } from 'node:fs';
import { commitHead, headPath, parseHead, readHead, readLedgerFile, type Ledger } from '../ledger/chain.js';
import { verifyEntries, verifyLedger } from '../ledger/verify.js';
import { StateStore, type RunState } from './store.js';

export interface Opened {
  state: RunState;
  resumed: boolean;
}

/**
 * Opens a run. Fresh run: writes state with t0. Existing state (restart after a kill): drops a torn ledger
 * tail, appends exactly one `resume` entry, and keeps t0, delivered and completed untouched (I3).
 */
export function openRun(store: StateStore, ledger: Ledger, now: Date = new Date()): Opened {
  const existing = store.load();
  const evidence = existsSync(ledger.path) || existsSync(headPath(ledger.path));
  if (existing?.runId !== undefined && existing.runId !== ledger.runId) throw new Error('Checkpoint belongs to another run');
  const repaired = evidence && ledger.repairTornTail();
  if (evidence) {
    // A kill after the append but before rename leaves both the old anchor and the staged successor.
    const pending = parseHead(`${headPath(ledger.path)}.tmp`);
    if (pending) {
      const head = readHead(ledger.path);
      const { entries, corrupt } = readLedgerFile(ledger.path);
      const last = entries.at(-1);
      const follows = head === undefined ? pending.seq === 0 : head && head.seq + 1 === pending.seq && head.hash === last?.prevHash;
      if (follows && last?.runId === ledger.runId && pending.seq === last.seq && pending.hash === last.hash &&
          !corrupt.length && !verifyEntries(entries).length) commitHead(ledger.path);
    }
    const result = verifyLedger(ledger.path, ledger.runId);
    if (!result.ok) throw new Error(`Cannot resume: ${result.problems[0]?.message}`);
  } else if (existing && (existing.delivered.length || existing.completed.length || Object.keys(existing.aliasIndex).length)) {
    throw new Error('Cannot resume: missing ledger for existing work');
  }
  if (existing === undefined) {
    const state: RunState = { runId: ledger.runId, t0: now.toISOString(), delivered: [], aliasIndex: {}, completed: [], resumes: 0 };
    store.save(state);
    return { state, resumed: false };
  }
  const state = store.update((s) => {
    for (const e of ledger.entries()) {
      if (!e.advisoryId || (e.type !== 'awareness' && e.payload['event'] !== 'duplicate-delivery')) continue;
      const aliases = e.payload['aliases'];
      for (const alias of [e.advisoryId, e.payload['deliveredAs'], ...(Array.isArray(aliases) ? aliases : [])]) {
        if (typeof alias === 'string') s.aliasIndex[alias] = e.advisoryId;
      }
    }
    s.resumes += 1;
  });
  ledger.append({
    actor: 'orchestrator',
    type: 'resume',
    payload: { resumes: state.resumes, completedSteps: state.completed.length, delivered: state.delivered.length, repairedTornTail: repaired },
  });
  return { state, resumed: true };
}
