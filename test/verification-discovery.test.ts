import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { discover, suggestReviewPriority } from '../src/verification/discovery.js';

const roots: string[] = [];
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'discovery-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('keeps suggested argv separate from script bodies and builds across workspaces', () => {
  const profile = discover(fixture({
    'package.json': '{"packageManager":"pnpm@9","workspaces":["apps/*"]}',
    'apps/ui/package.json': '{"scripts":{"test:e2e":"PRIVATE","build":"PRIVATE","test;echo":"PRIVATE"}}',
    'apps/ui/app.spec.ts': '', 'api/go.mod': '', 'api/main.go': '', 'api/openapi.yaml': 'PRIVATE', 'compose.yml': 'PRIVATE',
  }));
  expect(profile.monorepo).toBe(true);
  expect(profile.languages).toEqual(['Go', 'TypeScript']);
  expect(profile.services).toEqual(['compose.yml']);
  expect(profile.contracts).toEqual(['api/openapi.yaml']);
  expect(profile.tests).toEqual(['apps/ui/app.spec.ts']);
  expect(profile.suggestedChecks.map(c => [c.cwd, c.argv])).toEqual([
    ['api', ['go', 'test', './...']], ['apps/ui', ['pnpm', 'run', 'test:e2e']],
  ]);
  expect(profile.projects.at(-1)?.buildCommands).toEqual([['pnpm', 'run', 'build']]);
  expect(JSON.stringify(profile)).not.toContain('PRIVATE');
});

it('recognises custom targets and mixed toolchains without copying recipes', () => {
  const profile = discover(fixture({
    Makefile: 'test:\n\techo PRIVATE\nbuild: deps\n', 'lib/Cargo.toml': '', 'app/pyproject.toml': '', 'app/uv.lock': '',
    'custom/smoke.sh': 'PRIVATE', 'server/pom.xml': '', 'web/App.csproj': '', 'broken/package.json': '{',
  }));
  expect(profile.suggestedChecks.map(c => c.argv[0])).toEqual(['make', 'uv', 'sh', 'cargo', 'mvn', 'dotnet']);
  expect(JSON.stringify(profile)).not.toContain('PRIVATE');
});

it('only accepts existing candidate IDs from optional local review', async () => {
  const profile = discover(fixture({ 'internal/test.sh': '' }));
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ response: 'sh injected' }))
    .mockResolvedValueOnce(Response.json({ response: 'behavior-1' }));
  vi.stubGlobal('fetch', fetch);
  try {
    const env = { HZ_LLM_MODEL: 'local' };
    expect(await suggestReviewPriority(profile, env)).toBeUndefined();
    expect(await suggestReviewPriority(profile, env)).toBe('behavior-1');
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('internal');
  } finally { vi.unstubAllGlobals(); }
});

it('skips links, ignored trees, secret files and oversized manifests', () => {
  const outside = fixture({ 'package.json': '{"scripts":{"test":"echo"}}' });
  const root = fixture({ 'package.json': ' '.repeat(131073), '.env': '', 'secrets/test.sh': '', 'node_modules/test.sh': '' });
  const link = join(root, 'linked');
  symlinkSync(outside, link, 'junction');
  expect(discover(root)).toMatchObject({ truncated: true, suggestedChecks: [] });
  expect(() => discover(link)).toThrow(/non-symlink/);
});
