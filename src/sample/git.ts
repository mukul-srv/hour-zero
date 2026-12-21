// Thin git/gh helpers for the Fixer and Verifier. Every call has a timeout; none of them installs anything.
import { spawnSync } from 'node:child_process';
import { resolveBin } from './bin.js';

export interface CmdResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** `shell` is only for Windows .cmd shims (npm); the resolved path is quoted because it may contain spaces. */
export function cmd(bin: string, args: string[], cwd?: string, timeoutMs = 120_000, env?: NodeJS.ProcessEnv, shell = false): CmdResult {
  const path = resolveBin(bin, env ?? process.env);
  const r = spawnSync(shell && path.includes(' ') ? `"${path}"` : path, args, {
    cwd,
    shell,
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...(env ?? process.env), npm_config_ignore_scripts: 'true', GIT_TERMINAL_PROMPT: '0' },
  });
  return { ok: r.status === 0, stdout: (r.stdout ?? '').trim(), stderr: (r.stderr ?? '').trim() + (r.error === undefined ? '' : ` ${r.error.message}`) };
}

export function git(cwd: string, args: string[], timeoutMs?: number): string {
  const r = cmd('git', args, cwd, timeoutMs);
  if (!r.ok) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

export const gitOk = (cwd: string, args: string[]): boolean => cmd('git', args, cwd).ok;

/** Release branch for a supported tag: v1.0.0 -> release/1.0. */
export const releaseBranchFor = (tag: string): string => {
  const [major = '0', minor = '0'] = tag.replace(/^v/, '').split('.');
  return `release/${major}.${minor}`;
};
