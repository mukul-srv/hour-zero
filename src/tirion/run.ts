// Headless wrapper around Sonar's coding agent: `tirion --prompt "<text>"`.
// No TTY (stdin closed), hard timeout, stdout/stderr captured, exit code returned.
// Every child process runs with npm_config_ignore_scripts=true, and the prompt forbids installs without --ignore-scripts.
// HZ_TIRION=real runs the binary (HZ_TIRION_BIN, default "tirion"; HZ_TIRION_ENTRY = optional script arg for node-style bins).
// The model is HZ_TIRION_PROVIDER / HZ_TIRION_MODEL (default: local ollama qwen2.5:3b), passed as Tirion's TIRION_BUILD_* variables.
// Without them Tirion uses the user's saved Build model, which may be a paid cloud one.
// Anything else = deterministic mock.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveBin } from '../sample/bin.js';

export interface TirionRequest {
  advisoryId: string;
  tag: string;
  branch: string;
  prompt: string;
  /** Working tree Tirion edits. Without it the mock returns a canned diff stat and touches nothing. */
  cwd?: string;
  /** The pin change the prompt asks for. The mock applies it so the pipeline runs without Tirion. */
  edit?: { name: string; version: string };
  /** One exact command: send the prompt as is (the long safety rules confuse a 3B model), give it only the shell tool and a short system prompt. */
  exact?: boolean;
}

export interface TirionRun {
  tirionRunId: string;
  mode: 'real' | 'mock';
  exitCode: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  /** `git diff --stat` of the working tree after the run ('' when nothing changed). */
  diffStat: string;
}

export interface TirionOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Binary to run. Default HZ_TIRION_BIN or "tirion". */
  bin?: string;
  /** Arguments before `--prompt`, e.g. bin=node, prefixArgs=[<path to tirion's JS entry>] on Windows where npm shims are .cmd files. */
  prefixArgs?: string[];
}

export const SAFETY_RULES = [
  'Rules you must follow:',
  '- Change only the version pin of the named package in package.json and package-lock.json.',
  '- Never run `npm install` or `npm ci`. If the lockfile must be regenerated, run only `npm install --package-lock-only --ignore-scripts`.',
  '- Do not commit, push, open pull requests or merge. The caller does that.',
  '- Do not ask questions or for confirmation. If the change is impossible, explain why and exit.',
  '- Keep the file formatting exactly as it is: edit the one value in place, do not re-indent or rewrite the file.',
  '- Stop right after the edit. Do not offer to commit or push.',
].join('\n');

/** Rejects prompts that ask for an install without --ignore-scripts. */
export function checkPrompt(prompt: string): void {
  for (const line of prompt.split('\n')) {
    if (/\bnpm\s+(ci|install|i)\b/.test(line) && !line.includes('--ignore-scripts') && !/never run/i.test(line)) {
      throw new Error(`refusing Tirion prompt: install without --ignore-scripts: ${line.trim()}`);
    }
  }
}

export const fullPrompt = (prompt: string): string => `${prompt}\n\n${SAFETY_RULES}`;

/** Replaces Tirion's base instructions for an exact-command run: a small local model follows a short prompt far better. */
export const EXACT_INSTRUCTIONS = [
  'You run one shell command for an automated dependency bump.',
  'Call the shell tool exactly once, with exactly the command the user gives.',
  'Never create, edit or delete files yourself. Never commit or push.',
  'After the command ends, reply with only: RESULT: done',
].join('\n');

const MOCK_DIFF_STAT = ' package-lock.json | 4 ++--\n package.json      | 2 +-\n 2 files changed, 3 insertions(+), 3 deletions(-)';

export function gitDiffStat(cwd: string): string {
  const r = spawnSync(resolveBin('git'), ['-C', cwd, 'diff', '--stat', 'HEAD'], { encoding: 'utf8', timeout: 30_000 });
  return r.status === 0 ? r.stdout.trimEnd() : '';
}

/** Changed paths (tracked and untracked) relative to HEAD. */
export function changedFiles(cwd: string): string[] {
  const r = spawnSync(resolveBin('git'), ['-C', cwd, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').filter((l) => l.trim() !== '').map((l) => l.slice(3).trim());
}

/** What the mock "agent" does: set the pin in package.json and the lockfile root and node_modules entries. */
export function applyPin(cwd: string, name: string, version: string): void {
  const pkgPath = join(cwd, 'package.json');
  const lockPath = join(cwd, 'package-lock.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, Record<string, string> | undefined>;
  for (const field of ['dependencies', 'devDependencies'] as const) {
    if (pkg[field]?.[name] !== undefined) pkg[field][name] = version;
  }
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  if (!existsSync(lockPath)) return;
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as { packages: Record<string, Record<string, unknown>> };
  const root = lock.packages[''] as Record<string, Record<string, string> | undefined> | undefined;
  for (const field of ['dependencies', 'devDependencies'] as const) {
    if (root?.[field]?.[name] !== undefined) root[field][name] = version;
  }
  const entry = lock.packages[`node_modules/${name}`];
  if (entry !== undefined) {
    entry['version'] = version;
    entry['resolved'] = `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`;
    delete entry['integrity'];
  }
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}

const requestId = (request: TirionRequest): string =>
  createHash('sha256').update(JSON.stringify({ ...request, cwd: undefined })).digest('hex').slice(0, 12);

/** Deterministic for the same request in mock mode, so a replayed step is harmless. */
export function runTirion(request: TirionRequest, opts: TirionOptions = {}): TirionRun {
  const env = opts.env ?? process.env;
  checkPrompt(request.prompt);
  if (env['HZ_TIRION'] !== 'real') {
    if (request.cwd !== undefined && request.edit !== undefined) applyPin(request.cwd, request.edit.name, request.edit.version);
    return {
      tirionRunId: `mock-${requestId(request)}`,
      mode: 'mock',
      exitCode: 0,
      timedOut: false,
      stdout: 'mock tirion: pin applied',
      stderr: '',
      diffStat: request.cwd === undefined ? MOCK_DIFF_STAT : gitDiffStat(request.cwd),
    };
  }
  if (request.cwd === undefined) throw new Error('HZ_TIRION=real needs a working tree (cwd)');
  const bin = opts.bin ?? env['HZ_TIRION_BIN'] ?? 'tirion';
  const prefixArgs = opts.prefixArgs ?? (env['HZ_TIRION_ENTRY'] === undefined ? [] : [env['HZ_TIRION_ENTRY']]);
  const timeoutMs = opts.timeoutMs ?? Number(env['HZ_TIRION_TIMEOUT_MS'] ?? 15 * 60_000);
  const childEnv = {
    ...env,
    CI: '1',
    npm_config_ignore_scripts: 'true',
    NO_COLOR: '1',
    TIRION_BUILD_PROVIDER_PROFILE: env['HZ_TIRION_PROVIDER'] || env['TIRION_BUILD_PROVIDER_PROFILE'] || 'ollama',
    TIRION_BUILD_BASE_MODEL: env['HZ_TIRION_MODEL'] || env['TIRION_BUILD_BASE_MODEL'] || 'qwen2.5:3b',
  };
  // Outside the working tree, so it can never show up in the diff.
  const scratch = request.exact === true ? mkdtempSync(join(tmpdir(), 'hz-tirion-')) : undefined;
  let exactArgs: string[] = [];
  if (scratch !== undefined) {
    const file = join(scratch, 'instructions.md');
    writeFileSync(file, EXACT_INSTRUCTIONS);
    exactArgs = ['--no-subagents', '--no-memory-auto-save', '--allow-tool', 'shell', '--instructions-file', file];
  }
  const r = spawnSync(resolveBin(bin, env), [...prefixArgs, ...exactArgs, '--prompt', request.exact === true ? request.prompt : fullPrompt(request.prompt)], {
    cwd: request.cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
    env: childEnv,
  });
  if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  const stdout = r.stdout ?? '';
  const timedOut = r.error !== undefined && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
  const idFromOutput = /run[ _-]?id[:=\s]+([A-Za-z0-9_-]{6,})/i.exec(stdout)?.[1];
  return {
    tirionRunId: idFromOutput ?? `tirion-${requestId(request)}`,
    mode: 'real',
    exitCode: r.status ?? (timedOut ? 124 : 1),
    timedOut,
    stdout,
    stderr: (r.stderr ?? '') + (r.error !== undefined && !timedOut ? `\n${r.error.message}` : ''),
    diffStat: gitDiffStat(request.cwd),
  };
}
