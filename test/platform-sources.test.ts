import { afterEach, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advisorySource, parseNotices } from '../src/platform/advisories.js';
import { githubSnapshot, installationToken, localSnapshot, validateTarget } from '../src/platform/snapshot.js';

const target = { repo: 'pilot/service', ref: 'release/1' };
const pkg = { ecosystem: 'PyPI' as const, name: 'demo', version: '1.0.0', path: 'requirements.txt' };
const temp = mkdtempSync(join(tmpdir(), 'hz-sources-'));
afterEach(() => { vi.unstubAllGlobals(); rmSync(temp, { recursive: true, force: true }); });

it('rejects malformed targets and only reads local manifests', () => {
  expect(() => validateTarget({ ...target, ref: 'main/../other' })).toThrow();
  mkdirSync(join(temp, 'lib'), { recursive: true });
  writeFileSync(join(temp, 'lib', pkg.path), 'demo==1.0.0');
  writeFileSync(join(temp, '.env'), 'private');
  const snapshot = localSnapshot(target, temp);
  expect(snapshot.files).toEqual({ 'lib/requirements.txt': 'demo==1.0.0' });
  expect(localSnapshot(target, temp).revision).toBe(snapshot.revision);
});

it('requests repository-restricted read access and reads a pinned tree, skipping links', async () => {
  mkdirSync(temp, { recursive: true });
  const key = join(temp, 'test.pem');
  writeFileSync(key, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const request = vi.fn().mockResolvedValueOnce(Response.json({ token: 'test' }))
    .mockResolvedValueOnce(Response.json({ sha: 'revision', commit: { tree: { sha: 'tree' } } }))
    .mockResolvedValueOnce(Response.json({ tree: [{ type: 'blob', path: pkg.path, sha: 'source', size: 3 }, { mode: '120000', path: 'link' }, { type: 'blob', path: '.env' }] }))
    .mockResolvedValueOnce(Response.json({ encoding: 'base64', content: 'YWJj' }));
  vi.stubGlobal('fetch', request);
  await expect(installationToken(target.repo, {})).rejects.toThrow();
  const token = await installationToken(target.repo, { HZ_APP_ID: '1', HZ_INSTALLATION_ID: '2', HZ_APP_KEY_FILE: key });
  expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual({ repositories: ['service'], permissions: { contents: 'read' } });
  const result = await githubSnapshot(target, token);
  expect(request.mock.calls[1]![0]).toContain('release%2F1');
  expect(result.files[pkg.path]).toBe('abc');
  expect(result.revision).toBe('revision');
  expect(result.warnings).toHaveLength(1);
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(githubSnapshot(target, token)).rejects.toThrow('403');
});

it('queries exact versions, paginates, filters unrelated and withdrawn fixes, caches within a scan', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ next_page_token: 'next', vulns: [
    { id: 'old', withdrawn: 'yesterday' }, { id: 'active', affected: [
      { package: pkg, ranges: [{ events: [{ fixed: '1.0.1' }] }, { type: 'GIT', events: [{ fixed: 'bad' }] }] },
      { package: { ...pkg, name: 'other' }, ranges: [{ events: [{ fixed: 'bad' }] }] },
    ] },
  ] })).mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', request);
  const lookup = advisorySource([], true);
  expect(await lookup(pkg)).toMatchObject([{ id: 'active', fixes: ['1.0.1'] }]);
  await lookup(pkg);
  await lookup({ ...pkg, ecosystem: 'OCI' });
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1]![1].body).page_token).toBe('next');
  request.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(advisorySource([], true)(pkg)).rejects.toThrow('429');
});

it('uses local exact matches without sending data', async () => {
  vi.stubGlobal('fetch', vi.fn());
  const source = advisorySource(parseNotices([{ ...pkg, id: 'PILOT', summary: 'test', fixes: [] }]), false);
  expect(await source(pkg)).toHaveLength(1);
  expect(await source({ ...pkg, version: '1.0.1' })).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
  expect(() => parseNotices({})).toThrow();
  expect(() => parseNotices([{ ...pkg, fixes: [4] }])).toThrow();
});
