import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { join } from 'node:path';
import type { HzConfig } from '../config.js';
import type { ExposureReport, FixResult, LedgerEntry } from '../contracts/types.js';
import { runAdvisory } from './omega-workflow.js';
import { dueOffsetMs, pendingItems } from '../feed/replay.js';
import { Ledger, type NewEntry } from '../ledger/chain.js';
import { toAdvisory, type Seed, type SeedItem } from '../seed.js';
import { openRun } from '../state/resume.js';
import { StateStore, type RunState } from '../state/store.js';
import { analyseAll } from './archaeologist.js';
import { proposeFix } from './fixer.js';
import { appendSummary, scribeTick } from './scribe.js';
import { mergeFix, verifyFix } from './verifier.js';
import { dueTasks, schedulesFor } from './schedule.js';
import { heartbeat, watch } from './watcher.js';

export interface CrewOptions {
  runDir: string;
  runId: string;
  config: HzConfig;
  seed: Seed;
  /** Pause after every recorded step. Lets pull-the-plug find a moment to kill the process. */
  stepDelayMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function runCrew(opts: CrewOptions): Promise<{ resumed: boolean; state: RunState }> {
  const { runDir, config, seed } = opts;
  const now = opts.now ?? ((): Date => new Date());
  const sleep = opts.sleep ?? realSleep;
  mkdirSync(runDir, { recursive: true });
  const logPath = join(runDir, 'steps.log');
  const log = (m: string): void => {
    appendFileSync(logPath, `${now().toISOString()} ${m}\n`);
    opts.log?.(m);
  };
  const ledger = new Ledger(join(runDir, 'ledger.jsonl'), opts.runId, now);
  const store = new StateStore(join(runDir, 'state.json'));
  const { state, resumed } = openRun(store, ledger, now());
  log(resumed ? `resume #${state.resumes}: ${state.delivered.length} items already delivered` : `start run ${opts.runId} t0=${state.t0}`);

  /** Appends once per step key. A resumed step that already reached the ledger is skipped. */
  const record = async (key: string, entry: NewEntry): Promise<LedgerEntry | undefined> => {
    if (ledger.find((e) => e.payload['step'] === key) !== undefined) return undefined;
    const written = ledger.append({ ...entry, payload: { step: key, ...entry.payload } });
    log(`${entry.actor} ${entry.type} ${key}`);
    if (opts.stepDelayMs !== undefined) await sleep(opts.stepDelayMs);
    return written;
  };

  const processItem = async (item: SeedItem): Promise<void> => {
    const advisory = toAdvisory(item);
    const earlier = ledger.find((e) => e.type === 'awareness' && e.payload['feedItemId'] === item.feedItemId);
    let canonicalId: string;
    if (earlier !== undefined) {
      canonicalId = earlier.advisoryId ?? advisory.canonicalId; // resumed after the awareness write
      for (const alias of [canonicalId, ...advisory.aliases]) state.aliasIndex[alias] = canonicalId;
    } else if (ledger.find((e) => e.payload['step'] === `dup:${item.feedItemId}`) !== undefined) {
      return;
    } else {
      const result = watch(advisory, ledger, state);
      store.save(state);
      log(`watcher ${result.kind} ${result.canonicalId} (${item.deliveredAs})`);
      if (opts.stepDelayMs !== undefined) await sleep(opts.stepDelayMs);
      if (result.kind === 'duplicate') return;
      canonicalId = result.canonicalId;
    }
    // Exposure runs as an Omega workflow (recipe 39): checkpoint written after every superstep.
    // After a restart mid-item the saved checkpoint resumes the workflow instead of starting it again.
    const cpFile = join(runDir, 'workflow-checkpoint.json');
    const saved = existsSync(cpFile) ? (JSON.parse(readFileSync(cpFile, 'utf8')) as { feedItemId?: string; checkpoint?: AgentWorkflowCheckpoint }) : undefined;
    const resumeFrom = saved?.feedItemId === item.feedItemId ? saved.checkpoint : undefined;
    const save = (c: AgentWorkflowCheckpoint): void => {
      const tmpFile = `${cpFile}.tmp`;
      writeFileSync(tmpFile, JSON.stringify({ feedItemId: item.feedItemId, checkpoint: c }));
      renameSync(tmpFile, cpFile);
    };
    const run = await runAdvisory(item.feedItemId, config.tags, save, resumeFrom, { ...advisory, canonicalId });
    const out = run.output as { exposures?: ExposureReport[] } | null;
    const exposures = out?.exposures ?? analyseAll({ ...advisory, canonicalId }, config.tags);
    for (const exposure of exposures) {
      await record(`exposure:${canonicalId}:${exposure.tag}`, { actor: 'archaeologist', type: 'exposure', advisoryId: canonicalId, payload: { ...exposure } });
    }
    for (const exposure of exposures) {
      const open = ledger.entries().filter((e) => e.type === 'fix' && e.advisoryId !== canonicalId).map((e) => e.payload as unknown as FixResult);
      const fix = proposeFix(exposure, advisory.package.name, open);
      if (fix === undefined) continue;
      await record(`fix:${canonicalId}:${exposure.tag}`, { actor: 'fixer', type: 'fix', advisoryId: canonicalId, payload: { ...fix } });
      const gate = await verifyFix(fix, now());
      await record(`gate:${canonicalId}:${exposure.tag}`, { actor: 'verifier', type: 'gate', advisoryId: canonicalId, payload: { tag: exposure.tag, ...gate } });
      if (gate.mergeAllowed && ledger.find((e) => e.payload['step'] === `merge:${canonicalId}:${exposure.tag}`) === undefined) {
        const merged = mergeFix(fix, gate);
        await record(`merge:${canonicalId}:${exposure.tag}`, { actor: 'verifier', type: 'merge', advisoryId: canonicalId, payload: { tag: exposure.tag, prRef: gate.prRef, mergeAllowed: true, ...merged } });
      }
    }
  };

  const heartbeatMs = (config.heartbeatMinutes * 60_000) / config.replaySpeedup;
  const t0 = Date.parse(state.t0);
  // Recipe 41: Omega decides what is due; the queue file makes each tick run once, also across restarts.
  const schedules = schedulesFor(config.heartbeatMinutes / config.replaySpeedup, config.scribeMinutes / config.replaySpeedup, state.t0);
  const queueFile = join(runDir, 'schedule-queue.json');

  for (const item of pendingItems(seed.items, state.delivered)) {
    const due = t0 + dueOffsetMs(item, config.replaySpeedup);
    while (now().getTime() < due) {
      await sleep(Math.max(1, Math.min(due - now().getTime(), heartbeatMs)));
      const dueNow = await dueTasks(queueFile, schedules, now().toISOString());
      if (dueNow.includes('heartbeat') && now().getTime() < due) {
        heartbeat(ledger, { waitingFor: item.feedItemId });
        log(`watcher heartbeat (waiting for ${item.feedItemId})`);
      }
      if (dueNow.includes('scribe-tick')) {
        scribeTick(ledger, runDir, config, now());
        log('scribe hourly tick');
      }
    }
    await processItem(item);
    store.update((s) => {
      s.delivered.push(item.feedItemId);
      s.completed.push(`item:${item.feedItemId}`);
      Object.assign(s.aliasIndex, state.aliasIndex);
    });
    state.delivered.push(item.feedItemId);
  }
  const verdict = scribeTick(ledger, runDir, config, now());
  await appendSummary(ledger, runDir, config, now());
  log(`scribe final tick: chain ${verdict.ok ? 'valid' : 'INVALID'}`);
  return { resumed, state };
}
