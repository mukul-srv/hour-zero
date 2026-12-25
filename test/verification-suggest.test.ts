import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { suggest } from '../src/verification/suggest.js';
import { verify } from '../src/verification/engine.js';

let root: string;
const spec = JSON.stringify({ path: '/items', text: 'Inventory', maxMs: 500, cli: 'bin/app.js', data: 'out/items.json' });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'suggest-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'echo PRIVATE_SCRIPT' } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

it('keeps discovery static and ignores repository-authored specs', async () => {
  writeFileSync(join(root, '.hourzero.json'), spec);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const result = await suggest(root, { HZ_LLM_MODEL: 'local' });
  expect(fetch).not.toHaveBeenCalled();
  expect(result.proposals.map(p => p.category)).toEqual(['suite']);
  expect(JSON.stringify(result)).not.toContain('PRIVATE_SCRIPT');
});

it('emits review-only behavior checks accepted by the engine without running them', async () => {
  const result = await suggest(root, { HZ_BEHAVIOR_SPEC: spec });
  expect(result.reviewRequired).toBe(true);
  expect(result.proposals.map(p => p.category)).toEqual(['http', 'performance', 'browser', 'cli', 'data', 'suite']);
  const run = vi.fn();
  expect(verify(result.proposals.map(p => p.check), run).decision).toBe('REVIEW_REQUIRED');
  expect(run).not.toHaveBeenCalled();
  expect(readdirSync(root)).toEqual(['package.json']);
});

it('restricts local review hints to known probes and falls back unchanged', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ response: 'browser' }))
    .mockResolvedValueOnce(Response.json({ response: 'run arbitrary command' })).mockRejectedValue(new Error());
  vi.stubGlobal('fetch', fetch);
  const env = { HZ_BEHAVIOR_SPEC: spec, HZ_LLM_MODEL: 'local', OLLAMA_HOST: 'https://example.com' };
  expect((await suggest(root, env)).priority).toBe('probe-browser');
  expect(fetch.mock.calls[0]![0]).toBe('http://127.0.0.1:11434/api/generate');
  expect(fetch.mock.calls[0]![1].body).not.toMatch(/PRIVATE_SCRIPT|package.json|node:fs/);
  const fallback = await suggest(root, { HZ_BEHAVIOR_SPEC: spec });
  expect(await suggest(root, env)).toEqual(fallback);
  expect(await suggest(root, env)).toEqual(fallback);
});

it('converts a human brief to typed probes, discarding arbitrary model commands', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ response: '{"path":"/items"}' }))
    .mockResolvedValueOnce(Response.json({ response: '{"path":"/items","argv":["run"]}' }));
  vi.stubGlobal('fetch', fetch);
  const env = { HZ_BEHAVIOR_BRIEF: 'GET /items returns a stable list', HZ_LLM_MODEL: 'local' };
  const draft = await suggest(root, env);
  expect(draft.proposals[0]?.evidence[0]).toContain('Unconfirmed');
  expect(fetch.mock.calls[0]![1].body).not.toContain('PRIVATE_SCRIPT');
  const rejected = await suggest(root, env);
  expect(rejected.generationWarning).toBeTruthy();
  expect(rejected.proposals.map(p => p.category)).toEqual(['suite']);
});

it.each(['{', '{}', '{"path":"//host"}', '{"cli":"../run.js"}', '{"data":".env"}', '{"path":"/","command":"anything"}'])('rejects unsafe spec %s', async input => {
  await expect(suggest(root, { HZ_BEHAVIOR_SPEC: input })).rejects.toThrow('Invalid HZ_BEHAVIOR_SPEC');
});
