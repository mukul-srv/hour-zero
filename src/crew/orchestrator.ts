import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { join } from 'node:path';
import type { HzConfig } from '../config.js';
import type { Advisory, ExposureReport, FixResult, GateResult, LedgerEntry } from '../contracts/types.js';
import { factsFor, omegaFromEnv, runCrewTeam, type OmegaSettings } from './omega.js';
import { runAdvisory } from './omega-workflow.js';
import { dueOffsetMs, pendingItems } from '../feed/replay.js';
import { Ledger, type NewEntry } from '../ledger/chain.js';
import { toAdvisory, type Seed, type SeedItem } from '../seed.js';
import { exclusive } from '../state/exclusive.js';
import { openRun } from '../state/resume.js';
import { StateStore, type RunState } from '../state/store.js';
import { analyseAll } from './archaeologist.js';
import { effects as direct, type Effects } from './effects.js';
import { appendSummary, scribeTick } from './scribe.js';
import type { MergeOutcome } from './verifier.js';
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
  /** Model team that comments on each advisory. Default from HZ_OMEGA_MODEL; null or unset env = off. */
  omega?: OmegaSettings | null;
}

/** Records each step of a run outside this process. Without one, the ledger alone says what is done. */
export interface Engine {
  /**
   * Returns the recorded result if there is one. The names and order of the steps may depend only on the options of the
   * crew and on results of earlier steps. `check` runs instead before a step that may already have had its effect:
   * undefined = it had none.
   */
  step<T>(name: string, run: () => Promise<T> | T, check?: () => Promise<T | undefined>): Promise<T>;
  sleep(ms: number): Promise<void>;
  /** The recorded time. Only for code between steps: how often the crew waits depends on it. */
  now(): Date;
  effects: Effects;
}

export interface Crew {
  resumed: boolean;
  state: RunState;
  log: (message: string) => void;
  run: (engine?: Engine) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function runCrew(opts: CrewOptions): Promise<{ resumed: boolean; state: RunState }> {
  return exclusive(opts.runDir, async () => {
    const { resumed, state, run } = openCrew(opts);
    await run();
    return { resumed, state };
  });
}

/** Opens the run directory. `run` works through the feed; with an engine it can be called again to replay. */
export function openCrew(opts: CrewOptions): Crew {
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
    if (ledger.step(key) !== undefined) return undefined;
    const written = ledger.append({ ...entry, payload: { step: key, ...entry.payload } });
    log(`${entry.actor} ${entry.type} ${key}`);
    if (opts.stepDelayMs !== undefined) await sleep(opts.stepDelayMs);
    return written;
  };

  // Model reviews run one at a time beside the crew and are only awaited before the final report, so a slow or
  // dead model never holds back awareness, exposure, fix, gate or merge. Nothing below reads their output.
  const omega = opts.omega === undefined ? omegaFromEnv() : opts.omega;
  const review = async (canonicalId: string): Promise<void> => {
    if (omega === null || omega === undefined) return;
    const key = `omega:${canonicalId}`;
    try {
      if (ledger.step(key) !== undefined) return;
      const note = await runCrewTeam(omega, factsFor(ledger.entries(), canonicalId));
      if (note.status !== 'ok') log(`omega team ${note.status} ${canonicalId}: ${note.error ?? `only ${note.agents.join(', ')} ran`}`);
      await record(key, { actor: 'orchestrator', type: 'note', advisoryId: canonicalId, payload: { event: 'omega-team', ...note } });
    } catch (e) {
      log(`omega team not recorded ${canonicalId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // A resumed run acts on the fix and gate already in the ledger: redoing them could open a second PR, or merge on a
  // result the ledger does not show.
  const recorded = <T>(step: string): T | undefined => ledger.step(step)?.payload as T | undefined;

  /** Stamps awareness. Returns the canonical id; null for a duplicate delivery. */
  const becomeAware = async (item: SeedItem, advisory: Advisory): Promise<string | null> => {
    const earlier = ledger.find((e) => e.type === 'awareness' && e.payload['feedItemId'] === item.feedItemId);
    if (earlier !== undefined) {
      const canonicalId = earlier.advisoryId ?? advisory.canonicalId; // resumed after the awareness write
      for (const alias of [canonicalId, ...advisory.aliases]) state.aliasIndex[alias] = canonicalId;
      return canonicalId;
    }
    const duplicate = ledger.step(`dup:${item.feedItemId}`);
    if (duplicate) return item.revision ? duplicate.advisoryId ?? null : null;
    const result = watch(advisory, ledger, state);
    store.save(state);
    log(`watcher ${result.kind} ${result.canonicalId} (${item.deliveredAs})`);
    if (opts.stepDelayMs !== undefined) await sleep(opts.stepDelayMs);
    return result.kind === 'duplicate' && !item.revision ? null : result.canonicalId;
  };

  const analyse = async (item: SeedItem, advisory: Advisory, canonicalId: string, assessment: string): Promise<ExposureReport[]> => {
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
      await record(`exposure:${assessment}:${exposure.tag}`, { actor: 'archaeologist', type: 'exposure', advisoryId: canonicalId, payload: { ...exposure, ...(item.revision && { package: item.package.name, revision: item.revision }) } });
    }
    return exposures;
  };

  const heartbeatMs = (config.heartbeatMinutes * 60_000) / config.replaySpeedup;
  const t0 = Date.parse(state.t0);
  // Recipe 41: Omega decides what is due; the queue file makes each tick run once, also across restarts.
  const schedules = schedulesFor(config.heartbeatMinutes / config.replaySpeedup, config.scribeMinutes / config.replaySpeedup, state.t0);
  const queueFile = join(runDir, 'schedule-queue.json');

  const run = async (engine?: Engine): Promise<void> => {
    const step: Engine['step'] = engine?.step ?? (async (_name, body) => body());
    const wait = engine?.sleep ?? sleep;
    const clock = engine?.now ?? now;
    const effects = engine?.effects ?? direct;

    /** Returns the canonical id it worked on; null for a duplicate delivery. */
    const processItem = async (item: SeedItem): Promise<string | null> => {
      const advisory = toAdvisory(item);
      const canonicalId = await step(`aware:${item.feedItemId}`, () => becomeAware(item, advisory));
      if (canonicalId === null) return null;
      // One awareness clock per CVE; the revision digest includes the package and its evidence, not aliases.
      const assessment = item.revision ? `${canonicalId}:${item.revision}` : canonicalId;
      const exposures = await step(`exposure:${assessment}`, () => analyse(item, advisory, canonicalId, assessment));
      for (const exposure of exposures) {
        const on = `${assessment}:${exposure.tag}`;
        // Safe to repeat: the branch name is the key, and the Fixer reuses the branch and its open PR.
        const fix = await step(`fix:${on}`, async () => {
          const open = ledger.entries().filter((e) => e.type === 'fix' && e.advisoryId !== canonicalId).map((e) => e.payload as unknown as FixResult);
          const made = recorded<FixResult>(`fix:${on}`) ?? (await effects.proposeFix(exposure, advisory.package.name, open));
          if (made === undefined) return null;
          await record(`fix:${on}`, { actor: 'fixer', type: 'fix', advisoryId: canonicalId, payload: { ...made } });
          return made;
        });
        if (fix === null) continue;
        const gate = await step(`gate:${on}`, async () => {
          const result = recorded<GateResult>(`gate:${on}`) ?? (await effects.verifyFix(fix, now()));
          await record(`gate:${on}`, { actor: 'verifier', type: 'gate', advisoryId: canonicalId, payload: { tag: exposure.tag, ...result } });
          return result;
        });
        if (!gate.mergeAllowed) continue;
        const merged = async (outcome: MergeOutcome): Promise<boolean> => {
          await record(`merge:${on}`, { actor: 'verifier', type: 'merge', advisoryId: canonicalId, payload: { tag: exposure.tag, prRef: gate.prRef, headSha: gate.headSha, mergeAllowed: true, ...outcome } });
          return outcome.merged;
        };
        const intent = `merge-intent:${on}`;
        const recover = async () => {
          const result = recorded<MergeOutcome>(`merge:${on}`);
          if (result) return result.merged;
          if (!recorded(intent)) return undefined;
          // A lost response is not permission to dispatch again, even if the PR still looks open.
          let confirmed = false;
          try { confirmed = await effects.isMerged(gate); }
          catch { log(`merge lookup failed: ${gate.prRef}`); }
          if (confirmed) return merged({ merged: true, how: 'already-merged' });
          await record(`unresolved:${on}`, { actor: 'verifier', type: 'note', advisoryId: canonicalId,
            payload: { event: 'merge-uncertain', prRef: gate.prRef, headSha: gate.headSha } });
          return false;
        };
        await step(`merge:${on}`, async () => {
          const prior = await recover();
          if (prior !== undefined) return prior;
          await record(intent, { actor: 'verifier', type: 'note', advisoryId: canonicalId,
            payload: { event: 'merge-attempt', prRef: gate.prRef, headSha: gate.headSha } });
          return merged(await effects.mergeFix(fix, gate));
        }, recover);
      }
      return canonicalId;
    };

    // Beside the crew without an engine. With one, a step for each before the final report.
    let reviews = Promise.resolve();
    const reviewed: string[] = [];
    const reviewLater = (canonicalId: string): void => {
      if (engine === undefined) reviews = reviews.then(() => review(canonicalId));
      else reviewed.push(canonicalId);
    };
    // A kill can land after an item was delivered but before its review was written.
    if (engine === undefined) {
      for (const e of ledger.entries()) {
        if (e.type === 'awareness' && e.advisoryId !== undefined && state.delivered.includes(String(e.payload['feedItemId']))) reviewLater(e.advisoryId);
      }
    }

    if (seed.coverage) {
      const coverage = seed.coverage;
      await step('feed-coverage', () => {
        ledger.append({ actor: 'watcher', type: 'note', payload: { event: 'feed-coverage', ...coverage } });
        return true;
      });
    }
    // An engine replays the whole feed and skips what it has recorded.
    for (const item of pendingItems(seed.items, engine === undefined ? state.delivered : [])) {
      const due = t0 + dueOffsetMs(item, config.replaySpeedup);
      while (clock().getTime() < due) {
        await wait(Math.max(1, Math.min(due - clock().getTime(), heartbeatMs)));
        await step(`tick:${item.feedItemId}`, async () => {
          const dueNow = await dueTasks(queueFile, schedules, now().toISOString());
          if (dueNow.includes('heartbeat') && now().getTime() < due) {
            heartbeat(ledger, { waitingFor: item.feedItemId });
            log(`watcher heartbeat (waiting for ${item.feedItemId})`);
          }
          if (dueNow.includes('scribe-tick')) {
            scribeTick(ledger, runDir, config, now());
            log('scribe hourly tick');
          }
        });
      }
      const canonicalId = await processItem(item);
      await step(`delivered:${item.feedItemId}`, () => {
        if (state.delivered.includes(item.feedItemId)) return;
        store.update((s) => {
          s.delivered.push(item.feedItemId);
          s.completed.push(`item:${item.feedItemId}`);
          Object.assign(s.aliasIndex, state.aliasIndex);
        });
        state.delivered.push(item.feedItemId);
      });
      if (canonicalId !== null) reviewLater(canonicalId);
    }
    await reviews;
    for (const canonicalId of reviewed) await step(`review:${canonicalId}`, () => review(canonicalId));
    await step('final-report', async () => {
      const verdict = scribeTick(ledger, runDir, config, now());
      await appendSummary(ledger, runDir, config, now());
      log(`scribe final tick: chain ${verdict.ok ? 'valid' : 'INVALID'}`);
    });
  };
  return { resumed, state, log, run };
}
