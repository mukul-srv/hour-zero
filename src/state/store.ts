import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface RunState {
  runId: string;
  /** T0 of the replay: ISO time the run first started. Never changes after the first write. */
  t0: string;
  /** Feed item ids already delivered, so a restart does not redeliver. */
  delivered: string[];
  /** alias -> canonicalId, built by the watcher for alias-set dedupe. */
  aliasIndex: Record<string, string>;
  /** Step keys finished (checkpoint after every step). */
  completed: string[];
  /** Number of times this run was resumed. */
  resumes: number;
}

/** Write-through checkpoint file. tmp file + rename (recipe 39): a kill mid-write leaves the old file whole. */
export class StateStore {
  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  exists(): boolean {
    return existsSync(this.path);
  }

  load(): RunState | undefined {
    if (!this.exists()) return undefined;
    return JSON.parse(readFileSync(this.path, 'utf8')) as RunState;
  }

  save(state: RunState): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, this.path);
  }

  update(change: (state: RunState) => void): RunState {
    const state = this.load();
    if (state === undefined) throw new Error('no state to update');
    change(state);
    this.save(state);
    return state;
  }
}
