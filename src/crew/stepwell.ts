// Optional: the crew as a workflow of a Stepwell server (https://github.com/mukul-srv/stepwell). Only loaded when
// HZ_STEPWELL_URL is set. The ledger and the reports stay in the run directory, so each run has a queue of its own and
// only a process with that directory works on it.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { exclusive } from '../state/exclusive.js';
import { join } from 'node:path';
import { Client, Worker, type Context } from 'stepwell';
import { inThreads } from './effects.js';
import { openCrew, type CrewOptions } from './orchestrator.js';

const WORKFLOW = 'hour-zero-crew';
// The effects have their own, shorter limits. The retries match the supervisor, which gives up after 20 quick failures.
const LIMITS = { timeout: 6 * 3_600_000, retry: { attempts: 20, max: 30_000 } };

export async function runOnStepwell(opts: CrewOptions, server: { url: string; token?: string | undefined }): Promise<{ resumed: boolean }> {
  return exclusive(opts.runDir, () => runLocked(opts, server));
}

async function runLocked(opts: CrewOptions, server: { url: string; token?: string | undefined }) {
  // A restart must repeat the input of the run, also in live mode, where a new scan can find other items.
  const file = join(opts.runDir, 'stepwell.json');
  if (!existsSync(file)) {
    writeFileSync(`${file}.tmp`, JSON.stringify({ config: opts.config, seed: opts.seed }));
    renameSync(`${file}.tmp`, file);
  }
  const input = JSON.parse(readFileSync(file, 'utf8')) as Pick<CrewOptions, 'config' | 'seed'>;
  const crew = openCrew({ ...opts, ...input });

  // t0 tells two run directories with the same run id apart.
  const id = `hour-zero:${opts.runId}@${crew.state.t0}`;
  const client = new Client(server.url, server.token === undefined ? {} : { token: server.token });
  // One at a time: after a lost lease the new claim waits until the old one has stopped its effect.
  const worker = new Worker(client, { queue: id, concurrency: 1 });
  worker.register(WORKFLOW, async (c: Context) => {
    let signal = new AbortController().signal;
    await crew.run({
      step: (name, run, check) =>
        c.step(name, null, (_, step) => {
          signal = step.signal;
          return run();
        }, {
          ...LIMITS,
          ...(check !== undefined && {
            check: async (step) => {
              signal = step.signal;
              const found = await check();
              return found === undefined ? undefined : { result: found };
            },
          }),
        }),
      sleep: (ms) => c.sleep(ms),
      now: () => c.now(),
      effects: inThreads(() => signal),
    });
  });
  const run = await client.start(WORKFLOW, input, { queue: id, idempotencyKey: id });
  crew.log(`stepwell run ${run.id} ${run.status}`);
  // The key also finds a run that has given up. A restart continues it at the step that failed, as without Stepwell.
  if (run.status === 'dead' || run.status === 'blocked') await client.do('POST', `/v1/runs/${run.id}/retry`, {});
  const stop = new AbortController();
  const working = worker.run(stop.signal);
  try {
    await Promise.race([client.result(run.id), working]);
  } finally {
    stop.abort();
    await working;
  }
  return { resumed: crew.resumed };
}
