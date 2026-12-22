// Supervisor for the unattended run: starts the crew and restarts it with the same run id if it dies.
// The crew writes the resume entry itself (openRun) when it finds state for the run id.
// Never asks anything, never answers the agents. Keep-awake lives only as long as this process.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, openSync } from 'node:fs';
import { join, resolve } from 'node:path';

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

/** Keeps Windows awake while this process lives: the helper exits when its parent is gone. Changes no power setting. */
export function keepAwake(): ChildProcess | undefined {
  if (process.platform !== 'win32') return undefined;
  const script = [
    "Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
    `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { [void][W.P]::SetThreadExecutionState(0x80000001); Start-Sleep -Seconds 30 }`,
    '[void][W.P]::SetThreadExecutionState(0x80000000)',
  ].join('; ');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', windowsHide: true });
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  const arg = (name: string, d: string): string => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? (process.argv[i + 1] ?? d) : d;
  };
  const runsDir = resolve(arg('runs-dir', process.env['HZ_RUNS_DIR'] ?? 'runs'));
  const runId = arg('run-id', process.env['RUN_ID'] ?? `run-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`);
  keepAwake();
  process.exitCode = await supervise({ runsDir, runId, runDir: join(runsDir, runId), log: (m) => console.log(m) });
}
