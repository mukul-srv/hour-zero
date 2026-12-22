import { runDueOmegaDurableTaskSchedules } from '@future-agi/omega-core';
import type { OmegaDurableTaskSchedule } from '@future-agi/omega-core';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** Recipe 41 in TypeScript: due plans go to a file-backed queue that refuses a repeated scheduleRunKey. */
export function schedulesFor(heartbeatMinutes: number, scribeMinutes: number, lastRunAt: string): OmegaDurableTaskSchedule[] {
  return [
    { scheduleId: 'watcher-heartbeat', taskId: 'heartbeat', cadence: 'interval', intervalMs: heartbeatMinutes * 60_000, lastRunAt },
    { scheduleId: 'scribe-hourly', taskId: 'scribe-tick', cadence: 'interval', intervalMs: scribeMinutes * 60_000, lastRunAt },
  ];
}

interface QueueFile {
  /** scheduleRunKeys already queued. */
  seen: string[];
  /** Last queued time per scheduleId, so the next interval counts from it. */
  lastRunAt: Record<string, string>;
}

function readQueue(file: string): QueueFile {
  if (!existsSync(file)) return { seen: [], lastRunAt: {} };
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (Array.isArray(raw)) return { seen: raw as string[], lastRunAt: {} }; // older format: keys only
  const q = raw as Partial<QueueFile>;
  return { seen: q.seen ?? [], lastRunAt: q.lastRunAt ?? {} };
}

/**
 * Returns the task ids that are due and not yet queued at `now`.
 * The last run time of each schedule is kept in the queue file; without it an interval
 * schedule would be due only once, because its lastRunAt would never move.
 */
export async function dueTasks(queueFile: string, schedules: OmegaDurableTaskSchedule[], now: string): Promise<string[]> {
  const q = readQueue(queueFile);
  const queued: string[] = [];
  await runDueOmegaDurableTaskSchedules({
    schedules: schedules.map((s) => {
      const last = q.lastRunAt[s.scheduleId];
      return last === undefined ? s : { ...s, lastRunAt: last };
    }),
    now,
    queue: {
      queueDueTask: (plan, ctx) => {
        if (q.seen.includes(ctx.scheduleRunKey)) return Promise.resolve(false);
        q.seen.push(ctx.scheduleRunKey);
        q.lastRunAt[plan.scheduleId] = now;
        queued.push(plan.taskId);
        return Promise.resolve(true);
      },
    },
  });
  const tmpFile = `${queueFile}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(q));
  renameSync(tmpFile, queueFile);
  return queued;
}
