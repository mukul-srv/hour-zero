import { runDueOmegaDurableTaskSchedules } from '@future-agi/omega-core';
import type { OmegaDurableTaskSchedule } from '@future-agi/omega-core';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Recipe 41 in TypeScript: due plans go to a file-backed queue that refuses a repeated scheduleRunKey. */
export function schedulesFor(heartbeatMinutes: number, scribeMinutes: number, lastRunAt: string): OmegaDurableTaskSchedule[] {
  return [
    { scheduleId: 'watcher-heartbeat', taskId: 'heartbeat', cadence: 'interval', intervalMs: heartbeatMinutes * 60_000, lastRunAt },
    { scheduleId: 'scribe-hourly', taskId: 'scribe-tick', cadence: 'interval', intervalMs: scribeMinutes * 60_000, lastRunAt },
  ];
}

/** Returns the task ids that are due and not yet queued at `now`. */
export async function dueTasks(queueFile: string, schedules: OmegaDurableTaskSchedule[], now: string): Promise<string[]> {
  const seen: string[] = existsSync(queueFile) ? (JSON.parse(readFileSync(queueFile, 'utf8')) as string[]) : [];
  const queued: string[] = [];
  await runDueOmegaDurableTaskSchedules({
    schedules,
    now,
    queue: {
      queueDueTask: (plan, ctx) => {
        if (seen.includes(ctx.scheduleRunKey)) return Promise.resolve(false);
        seen.push(ctx.scheduleRunKey);
        queued.push(plan.taskId);
        return Promise.resolve(true);
      },
    },
  });
  writeFileSync(queueFile, JSON.stringify(seen));
  return queued;
}
