// Entry for `npm run unattended`: keep-awake + supervisor. Thin glue, excluded from coverage.
import { spawn, type ChildProcess } from 'node:child_process';
import { join, resolve } from 'node:path';
import { supervise } from './supervisor.js';

/** Keeps Windows awake while this process lives: the helper exits when its parent is gone. Changes no power setting. */
export function keepAwake(): ChildProcess | undefined {
  if (process.platform !== 'win32') return undefined;
  const script = [
    "Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
    `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { [void][W.P]::SetThreadExecutionState(0x80000001); Start-Sleep -Seconds 30 }`,
    '[void][W.P]::SetThreadExecutionState(0x80000000)',
  ].join('; ');
  return spawn(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', windowsHide: true });
}

{
  const arg = (name: string, d: string): string => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? (process.argv[i + 1] ?? d) : d;
  };
  const runsDir = resolve(arg('runs-dir', process.env['HZ_RUNS_DIR'] ?? 'runs'));
  const runId = arg('run-id', process.env['RUN_ID'] ?? `run-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`);
  // unref: the helper waits for this process to end, so it must not keep it alive.
  keepAwake()?.unref();
  process.exitCode = await supervise({ runsDir, runId, runDir: join(runsDir, runId), log: (m) => console.log(m) });
}
