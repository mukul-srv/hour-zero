import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPrompt, changedFiles, EXACT_INSTRUCTIONS, fullPrompt, runTirion } from '../src/tirion/run.js';
import { buildSampleRepo, tmp } from './helpers.js';

const checkout = (repo: string, ref: string): void => {
  spawnSync('git', ['-C', repo, 'checkout', '-q', ref]);
};

/** A fake tirion: records argv and env, optionally bumps a pin, sleeps, or fails. */
function fakeTirion(behaviour: 'edit' | 'sleep' | 'fail'): string {
  const file = join(tmp(), 'fake-tirion.mjs');
  writeFileSync(
    file,
    `import { readFileSync, writeFileSync } from 'node:fs';
const prompt = process.argv[process.argv.indexOf('--prompt') + 1];
writeFileSync('.tirion-args.json', JSON.stringify({ prompt, ignoreScripts: process.env.npm_config_ignore_scripts, ci: process.env.CI }));
if (${JSON.stringify(behaviour)} === 'sleep') { await new Promise((r) => setTimeout(r, 10000)); }
if (${JSON.stringify(behaviour)} === 'fail') { console.error('cannot do it'); process.exit(3); }
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.dependencies.systeminformation = '5.3.1';
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\\n');
console.log('done. run id: tr_abc123');
`,
  );
  return file;
}

const req = (cwd?: string) => ({ advisoryId: 'CVE-2021-21315', tag: 'v1.0.0', branch: 'hz/x', prompt: 'Bump systeminformation to 5.3.1.', ...(cwd === undefined ? {} : { cwd }) });
const real = { HZ_TIRION: 'real' };

describe('tirion wrapper', () => {
  it('mock is deterministic without a working tree', () => {
    expect(runTirion(req(), { env: {} })).toEqual(runTirion(req(), { env: {} }));
    expect(runTirion(req(), { env: {} }).mode).toBe('mock');
  });

  it('mock applies the pin in a working tree and reports the real diff stat', () => {
    const repo = buildSampleRepo();
    checkout(repo, 'release/1.0');
    const run = runTirion({ ...req(repo), edit: { name: 'systeminformation', version: '5.3.1' } }, { env: {} });
    expect(changedFiles(repo).sort()).toEqual(['package-lock.json', 'package.json']);
    expect(run.diffStat).toMatch(/2 files changed/);
    const lock = JSON.parse(readFileSync(join(repo, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version: string }> };
    expect(lock.packages['node_modules/systeminformation']!.version).toBe('5.3.1');
  });

  it('real mode: headless args, ignore-scripts env, run id parsed, diff captured', () => {
    const repo = buildSampleRepo();
    checkout(repo, 'release/1.0');
    const run = runTirion(req(repo), { env: real, bin: process.execPath, prefixArgs: [fakeTirion('edit')] });
    expect(run).toMatchObject({ mode: 'real', exitCode: 0, timedOut: false, tirionRunId: 'tr_abc123' });
    expect(run.diffStat).toMatch(/package.json/);
    const seen = JSON.parse(readFileSync(join(repo, '.tirion-args.json'), 'utf8')) as { prompt: string; ignoreScripts: string; ci: string };
    expect(seen.ignoreScripts).toBe('true');
    expect(seen.ci).toBe('1');
    expect(seen.prompt).toBe(fullPrompt(req().prompt));
  });

  it('real mode: defaults to the local model, HZ_TIRION_* overrides, exact runs get the shell tool only', () => {
    const repo = buildSampleRepo();
    checkout(repo, 'release/1.0');
    const spy = join(tmp(), 'spy.mjs');
    writeFileSync(
      spy,
      `import { readFileSync, writeFileSync } from 'node:fs';
const argv = process.argv.slice(2);
const i = argv.indexOf('--instructions-file');
writeFileSync('.spy.json', JSON.stringify({ argv, instructions: i < 0 ? null : readFileSync(argv[i + 1], 'utf8'), provider: process.env.TIRION_BUILD_PROVIDER_PROFILE, model: process.env.TIRION_BUILD_BASE_MODEL }));
`,
    );
    const seen = (env: NodeJS.ProcessEnv, exact: boolean) => {
      runTirion({ ...req(repo), exact }, { env: { ...real, ...env }, bin: process.execPath, prefixArgs: [spy] });
      return JSON.parse(readFileSync(join(repo, '.spy.json'), 'utf8')) as { argv: string[]; instructions: string | null; provider: string; model: string };
    };
    const local = seen({}, true);
    expect(local).toMatchObject({ provider: 'ollama', model: 'qwen2.5:3b', instructions: EXACT_INSTRUCTIONS });
    expect(local.argv.join(' ')).toContain('--allow-tool shell');
    expect(local.argv).toContain('--no-subagents');
    expect(local.argv).not.toContain('--allow-network');
    expect(existsSync(local.argv[local.argv.indexOf('--instructions-file') + 1]!)).toBe(false);
    const over = seen({ HZ_TIRION_PROVIDER: 'groq', HZ_TIRION_MODEL: 'openai/gpt-oss-120b' }, false);
    expect(over).toMatchObject({ provider: 'groq', model: 'openai/gpt-oss-120b', instructions: null });
    expect(over.argv).toEqual(['--prompt', fullPrompt(req().prompt)]);
  });

  it('real mode: non-zero exit is reported with stderr', () => {
    const repo = buildSampleRepo();
    const run = runTirion(req(repo), { env: real, bin: process.execPath, prefixArgs: [fakeTirion('fail')] });
    expect(run.exitCode).toBe(3);
    expect(run.stderr).toMatch(/cannot do it/);
  });

  it('real mode: timeout kills the run', () => {
    const repo = buildSampleRepo();
    const run = runTirion(req(repo), { env: real, bin: process.execPath, prefixArgs: [fakeTirion('sleep')], timeoutMs: 500 });
    expect(run.timedOut).toBe(true);
    expect(run.exitCode).not.toBe(0);
  });

  it('real mode needs a working tree; missing binary is an error result, not a hang', () => {
    expect(() => runTirion(req(), { env: real })).toThrow(/cwd/);
    const run = runTirion(req(tmp()), { env: real, bin: 'definitely-not-tirion-xyz' });
    expect(run.exitCode).not.toBe(0);
  });

  it('refuses prompts that install without --ignore-scripts', () => {
    expect(() => checkPrompt('then run npm install vite')).toThrow(/ignore-scripts/);
    expect(() => checkPrompt('run npm ci')).toThrow();
    expect(() => checkPrompt('npm install --package-lock-only --ignore-scripts')).not.toThrow();
    expect(() => checkPrompt(fullPrompt('Bump vite to 6.2.4.'))).not.toThrow();
  });
});
