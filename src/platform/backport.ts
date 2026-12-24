import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

// This is an operator-only command. Never invoke it from a scan or a public request.
export function backport(repo: string, base: string, fix: string | { patch: string }, check: string) {
  const ids = typeof fix === 'string' ? [base, fix] : [base];
  if (!ids.every(id => /^[a-f0-9]{40}$/.test(id))) throw new Error('Use full commit IDs');
  const source = realpathSync(repo);
  const harness = realpathSync(check);
  const dir = mkdtempSync(join(tmpdir(), 'hz-backport-'));
  const cwd = join(dir, 'candidate');
  const windows = process.platform === 'win32';
  const gitBin = windows ? 'C:/Program Files/Git/cmd/git.exe' : '/usr/bin/git';
  const env: NodeJS.ProcessEnv = { HOME: dir, USERPROFILE: dir,
    PATH: windows ? 'C:\\Program Files\\Git\\cmd;C:\\Windows\\System32' : '/usr/bin:/bin',
    SystemRoot: process.env.SystemRoot, TEMP: dir, TMP: dir, TMPDIR: dir,
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file',
    npm_config_ignore_scripts: 'true', npm_config_offline: 'true' };
  const git = (args: string[], location = cwd, input?: string) => {
    const result = spawnSync(gitBin, ['-c', 'core.autocrlf=false', '-c', `core.hooksPath=${join(dir, 'no-hooks')}`, ...args],
      { cwd: location, env, input, encoding: 'utf8', timeout: 60_000 });
    if (result.status !== 0) throw new Error(`Backport blocked at git ${args[0]}; check revisions and conflicts`);
    return result.stdout;
  };
  try {
    git(['clone', '--no-local', '--no-checkout', '--', source, cwd], dir);
    git(['checkout', '--detach', base]);
    const original = git(['write-tree']).trim();
    if (typeof fix === 'string') git(['cherry-pick', '--no-commit', fix]);
    else git(['apply', '--index', '-'], cwd, readFileSync(fix.patch, 'utf8'));
    const candidate = git(['write-tree']).trim();
    if (candidate === original) throw new Error('No source change to review');
    const patch = git(['diff', '--cached', '--binary', '--full-index', '--no-color', '--no-ext-diff', base]);
    git(['apply', '--index', '--reverse', '-'], cwd, patch);
    if (git(['write-tree']).trim() !== original) throw new Error('Rollback differs from base');
    // Reject ignored files too: test artifacts must not influence the second run.
    const runTree = (tree: string, expected: number, stage: string) => {
      const home = mkdtempSync(join(dir, 'check-'));
      const checkEnv = { ...env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home };
      const run = spawnSync(process.execPath, [harness], { cwd, env: checkEnv, timeout: 60_000 });
      if (run.status !== expected) throw new Error(`${stage} regression check: expected exit ${expected}, got ${run.status ?? 'execution error'}`);
      if (git(['write-tree']).trim() !== tree || git(['diff', '--name-only']) || git(['ls-files', '--others'])) {
        throw new Error('Regression check changed the checkout');
      }
    };
    runTree(original, 10, 'Baseline');
    git(['apply', '--index', '-'], cwd, patch);
    if (git(['write-tree']).trim() !== candidate) throw new Error('Patch differs from candidate');
    runTree(candidate, 0, 'Candidate');
    return { base, fix, candidate, patch, rollback: 'git apply --reverse --index fix.patch' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { patch: { type: 'string' }, repo: { type: 'string' }, base: { type: 'string' }, fix: { type: 'string' }, 'trusted-check': { type: 'string' } } });
  const { repo, base, fix, 'trusted-check': check } = values;
  if (!repo || !base || !check || !!fix === !!values.patch) {
    throw new Error('Expected --repo PATH --base SHA (--fix SHA or --patch PATH) --trusted-check FILE');
  }
  const { patch } = backport(repo, base, fix || { patch: values.patch! }, check);
  process.stdout.write(patch);
}
