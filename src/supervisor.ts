// Supervisor for the unattended run: starts the crew and restarts it with the same run id if it dies.
// The crew writes the resume entry itself (openRun) when it finds state for the run id.
// Never asks anything, never answers the agents. Keep-awake lives only as long as this process.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

export interface SupervisorOptions {
  runDir: string;
  runId: string;
  runsDir: string;
  /** Command that starts the crew. Default: this repo's CLI via tsx. */
  command?: { bin: string; args: string[] };
  restartDelayMs?: number;
  /** Give up after this many crashes in a row that each lived under quickMs. */
  maxQuickFailures?: number;
  quickMs?: number;
  log?: (m: string) => void;
}

export async function supervise(opts: SupervisorOptions): Promise<number> {
  mkdirSync(opts.runDir, { recursive: true });
  const logFile = join(opts.runDir, 'supervisor.log');
  const log = (m: string): void => {
    appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`);
    opts.log?.(m);
  };
  const cmd = opts.command ?? {
    bin: process.execPath,
    args: ['--env-file-if-exists=.env', '--import', 'tsx', 'src/index.ts', 'start', '--runs-dir', opts.runsDir, '--run-id', opts.runId],
  };
  const delay = opts.restartDelayMs ?? 5000;
  const maxQuick = opts.maxQuickFailures ?? 20;
  const quickMs = opts.quickMs ?? 30_000;
  const out = openSync(join(opts.runDir, 'console.log'), 'a');
  let quick = 0;
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    log(`supervisor: start crew (attempt ${attempt})`);
    const child: ChildProcess = spawn(cmd.bin, cmd.args, { stdio: ['ignore', out, out] });
    const code = await new Promise<number | null>((res) => {
      child.on('exit', (c) => res(c));
      child.on('error', () => res(null));
    });
    log(`supervisor: crew exited code=${String(code)} after ${Math.round((Date.now() - started) / 1000)}s`);
    if (code === 0) return 0;
    quick = Date.now() - started < quickMs ? quick + 1 : 0;
    if (quick >= maxQuick) {
      log(`supervisor: ${quick} quick failures in a row, giving up`);
      return 1;
    }
    await new Promise((r) => setTimeout(r, delay));
  }
}
