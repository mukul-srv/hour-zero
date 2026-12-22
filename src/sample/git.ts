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

export interface TreeFile {
  path: string;
  text: string;
}

/**
 * Text of every file at `commit` that `wanted` picks (`ls-tree` + `cat-file --batch`, no checkout, symlinks and
 * submodules skipped). undefined = the tree could not be read completely.
 */
export function readTree(repoDir: string, commit: string, wanted: (path: string) => boolean): TreeFile[] | undefined {
  const run = (args: string[], input?: string): Buffer | undefined => {
    const r = spawnSync(resolveBin('git'), ['-C', repoDir, ...args], {
      input,
      timeout: 60_000,
      maxBuffer: 256 * 1024 * 1024,
      // A partial clone must not fetch missing blobs: no network.
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    });
    return r.status === 0 ? r.stdout : undefined;
  };
  const listing = run(['ls-tree', '-r', '-z', '--full-tree', commit]);
  if (listing === undefined) return undefined;
  const blobs = listing
    .toString('utf8')
    .split('\0')
    .flatMap((line) => {
      const [, sha, path] = /^100\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(line) ?? [];
      return sha !== undefined && path !== undefined && wanted(path) ? [{ sha, path }] : [];
    });
  const out = run(['cat-file', '--batch'], blobs.map((b) => `${b.sha}\n`).join(''));
  if (out === undefined) return undefined;
  const files: TreeFile[] = [];
  let at = 0;
  for (const { path } of blobs) {
    const eol = out.indexOf(10, at);
    const size = Number(/^\S+ blob (\d+)$/.exec(out.toString('utf8', at, eol))?.[1] ?? NaN);
    if (eol < 0 || Number.isNaN(size)) return undefined;
    files.push({ path, text: out.toString('utf8', eol + 1, eol + 1 + size) });
    at = eol + size + 2;
  }
  return files;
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
