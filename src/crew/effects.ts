import { parentPort, Worker, workerData } from 'node:worker_threads';
import { proposeFix } from './fixer.js';
import { isMerged, mergeFix, verifyFix } from './verifier.js';

/** What the crew does outside its run directory. */
export const effects = { proposeFix, verifyFix, mergeFix, isMerged };

type Name = keyof typeof effects;
export type Effects = { [K in Name]: (...args: Parameters<(typeof effects)[K]>) => ReturnType<(typeof effects)[K]> | Promise<Awaited<ReturnType<(typeof effects)[K]>>> };

/**
 * The same effects, each in a thread of its own. They wait for git, gh and tests with spawnSync, which would stop the
 * heartbeats of a Stepwell worker for longer than its lease. An abort ends the thread once its current command returns.
 */
export function inThreads(signal: () => AbortSignal): Effects {
  const call = async (name: Name, args: unknown[]): Promise<never> => {
    const stop = signal();
    stop.throwIfAborted();
    const thread = new Worker(new URL(import.meta.url), { workerData: { hzEffect: name, args } });
    const terminate = (): void => void thread.terminate();
    stop.addEventListener('abort', terminate, { once: true });
    try {
      return await new Promise<never>((resolve, reject) => {
        thread.once('message', resolve);
        thread.once('error', reject);
        thread.once('exit', () => reject(new Error(`${name} was stopped`)));
      });
    } finally {
      stop.removeEventListener('abort', terminate);
    }
  };
  return {
    proposeFix: (...args) => call('proposeFix', args),
    verifyFix: (...args) => call('verifyFix', args),
    mergeFix: (...args) => call('mergeFix', args),
    isMerged: (...args) => call('isMerged', args),
  };
}

const job = workerData as { hzEffect?: Name; args: never[] } | null;
if (job?.hzEffect !== undefined) {
  const run = effects[job.hzEffect] as (...args: never[]) => unknown;
  parentPort?.postMessage(await run(...job.args));
}
