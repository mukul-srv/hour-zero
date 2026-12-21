import type { Ledger } from '../ledger/chain.js';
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
  if (existing === undefined) {
    const state: RunState = { runId: ledger.runId, t0: now.toISOString(), delivered: [], aliasIndex: {}, completed: [], resumes: 0 };
    store.save(state);
    return { state, resumed: false };
  }
  const repaired = ledger.repairTornTail();
  const state = store.update((s) => {
    s.resumes += 1;
  });
  ledger.append({
    actor: 'orchestrator',
    type: 'resume',
    payload: { resumes: state.resumes, completedSteps: state.completed.length, delivered: state.delivered.length, repairedTornTail: repaired },
  });
  return { state, resumed: true };
}
