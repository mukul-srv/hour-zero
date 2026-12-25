import { mkdtempSync, rmSync, writeFileSync, linkSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRunner } from '../src/verification/runner.js';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawnSync: spawn }));
const image = `trusted@sha256:${'a'.repeat(64)}`;
const check = { id: 'test', argv: ['echo', '$(touch /tmp/pwn); foo'], cwd: 'src' };
let root: string;
let snapshots: string[][];
const commands = () => spawn.mock.calls.filter(([bin]) => /\/docker(?:\.exe)?$/.test(bin)).map(([, args]) => args as string[]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'runner-test-'));
  snapshots = [];
  spawn.mockReset().mockImplementation((bin, args) => {
    expect(bin).toMatch(/^(?:C:)?\//);
    const tar = /\/tar(?:\.exe)?$/.test(bin);
    if (tar) snapshots.push(readdirSync(args[3]));
    return { status: 0, stdout: Buffer.from(tar ? 'archive' : 'ok') };
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('requires a pinned image and rejects hard-linked files before starting Docker', () => {
  expect(() => createRunner(root, root, 'trusted:latest')).toThrow(/digest/);
  writeFileSync(join(root, 'source'), 'data');
  linkSync(join(root, 'source'), join(root, 'alias'));
  expect(() => createRunner(root, root, image)).toThrow(/Unsafe/);
  expect(spawn).not.toHaveBeenCalled();
});

it('copies filtered snapshots without mounts and reuses only the matching sandbox', () => {
  for (const file of ['.env.local', '.npmrc', 'key.pem', 'source']) writeFileSync(join(root, file), 'data');
  const run = createRunner(root, root, image);
  expect(snapshots).toEqual([['source'], ['source']]);
  const names = commands().filter(args => args[0] === 'run').map(args => {
    expect(args).toEqual(expect.arrayContaining(['--network=none', '--pull=never', '--cap-drop=ALL', '--read-only', image]));
    expect(args).not.toContain(root);
    return args[args.indexOf('--name') + 1];
  });
  expect(new Set(names).size).toBe(2);
  for (const side of ['baseline', 'candidate', 'baseline'] as const) {
    expect(run(side, check)).toEqual({ exit: 0, stdout: 'ok' });
    expect(commands().at(-1)).toEqual(['exec', '--workdir', '/work/src', names[side === 'baseline' ? 0 : 1], ...check.argv]);
  }
  run.close();
  run.close();
  expect(commands().filter(args => args[0] === 'rm')).toHaveLength(2);
});

it('preserves the UTF-8 BOM and literal replacement characters', () => {
  const run = createRunner(root, root, image);
  const stdout = '\uFEFF\uFFFD';
  spawn.mockReturnValueOnce({ status: 0, stdout: Buffer.from(stdout) });
  expect(run('baseline', check)).toEqual({ exit: 0, stdout });
  run.close();
});

it.each([0xfe, 0xff])('rejects invalid UTF-8 byte %i rather than substituting a replacement character', byte => {
  const run = createRunner(root, root, image);
  spawn.mockReturnValueOnce({ status: 0, stdout: Buffer.from([byte]) });
  expect(run('candidate', check)).toEqual({ exit: null, stdout: '', error: 'Docker stdout is not valid UTF-8' });
  expect(run('baseline', check).exit).toBeNull();
});

it('rejects traversal and destroys both containers on timeout', () => {
  const run = createRunner(root, root, image);
  spawn.mockClear();
  for (const cwd of ['../src', '/tmp', 'C:\\tmp', 'foo/../../bar']) {
    expect(run('baseline', { ...check, cwd }).error).toBeTruthy();
  }
  expect(spawn).not.toHaveBeenCalled();
  spawn.mockReturnValueOnce({ status: null, error: new Error('timeout') });
  expect(run('candidate', { ...check, timeoutMs: 123 }).error).toBe('timeout');
  expect(spawn.mock.calls[0]?.[2].timeout).toBe(123);
  expect(commands().slice(1).map(args => args[0])).toEqual(['rm', 'rm']);
  expect(run('baseline', check).exit).toBeNull();
});
