import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { platform } from '../src/platform/cli.js';
import { load } from '../src/platform/evidence.js';
import { decide, scan } from '../src/platform/monitor.js';
import { parseNotices } from '../src/platform/advisories.js';

let root: string;
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const latest = () => join(root, read(join(root, 'latest.json')).id);
const cases = () => load(root).report.assessments.flatMap(a => a.cases);
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No networking in pilot')));
  root = mkdtempSync(join(tmpdir(), 'hz-local-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('runs locally, exports evidence and preserves review decisions and awareness on repeat', async () => {
  await platform(['pilot'], root);
  const dir = latest();
  const items = cases();
  expect(items).toHaveLength(5);
  expect(items.filter(c => c.proposal.status === 'review')).toHaveLength(3);
  expect(read(join(dir, 'sbom.cdx.json')).components).toHaveLength(5);
  expect(read(join(dir, 'regulatory-draft.json')).observations[0].indicativeDeadlines).toHaveLength(2);
  const candidate = items.find(c => c.ecosystem === 'PyPI')!;
  expect(candidate.proposal.target).toBe('3.2.5');
  expect(existsSync(join(dir, `${candidate.key}.check.cjs`))).toBe(true);
  expect(existsSync(join(dir, `${candidate.key}.patch`))).toBe(true);
  expect(readFileSync(join(dir, 'dashboard.html'), 'utf8')).toContain('synthetic advisories');
  const blocked = items.find(c => c.ecosystem === 'OCI')!;
  await expect(platform(['review', blocked.key, 'approved', 'operator'], root)).rejects.toThrow('eligible');
  await expect(platform(['review', 'unknown', 'approved', 'operator'], root)).rejects.toThrow('stale');
  await platform(['review', candidate.key, 'approved', 'operator'], root);
  await platform(['pilot'], root);
  expect(cases().find(c => c.key === candidate.key)).toMatchObject({ firstSeen: candidate.firstSeen, review: { decision: 'approved', reviewer: 'operator' } });
  for (const file of ['sbom.cdx.json', 'regulatory-draft.json']) {
    const text = readFileSync(join(latest(), file), 'utf8');
    expect(text).not.toMatch(/operator|approved|reviewer/);
    expect(text).toContain('local-manifests');
  }
  expect(readFileSync(join(latest(), 'dashboard.html'), 'utf8')).toContain('not release authorization');
  expect(latest()).not.toBe(dir);
  await platform(['verify'], root);
  expect(fetch).not.toHaveBeenCalled();
});

it('checks integrity before a new scan, review or delivery', async () => {
  await platform(['pilot'], root);
  writeFileSync(join(latest(), 'report.json'), '{}');
  await expect(platform(['pilot'], root)).rejects.toThrow('changed');
  await expect(platform(['notify', '--send'], root)).rejects.toThrow('changed');
  expect(fetch).not.toHaveBeenCalled();
});

it('requires explicit switches, rejects invalid target lists and refuses accidental delivery', async () => {
  const file = join(root, 'targets.json');
  const args = ['scan', '--targets', file, '--catalog', 'fixtures/platform/advisories.json'];
  writeFileSync(file, JSON.stringify([{ repo: 'owner/repo', ref: 'main' }]));
  await expect(platform(args, root)).rejects.toThrow('--github');
  writeFileSync(file, '[]');
  await expect(platform(args, root)).rejects.toThrow('nonempty');
  await expect(platform(['notify'], root)).rejects.toThrow('--send');
  await expect(platform(['pilot', '--osv'], root)).rejects.toThrow();
  await expect(platform([...args, '--every', '1'], root)).rejects.toThrow('Interval');
  expect(fetch).not.toHaveBeenCalled();
});

it('blocks a proposed version with a matching advisory and resets approval on changed input', async () => {
  const options = { targets: [{ repo: 'pilot/test', ref: 'v1', directory: root }], github: false, live: false,
    catalog: parseNotices(['1.0.0', '1.0.1'].map(version => ({ name: 'sample', ecosystem: 'PyPI', version, id: 'TEST', summary: 'Synthetic', fixes: ['1.0.1'] }))) };
  writeFileSync(join(root, 'requirements.txt'), 'sample==1.0.0\n');
  const history = { firstSeen: {}, reviews: {} };
  const first = (await scan(options, history)).assessments[0]!.cases[0]!;
  expect(first.proposal.status).toBe('blocked');
  options.catalog.pop();
  const next = (await scan(options, history)).assessments[0]!.cases[0]!;
  expect(next.proposal.status).toBe('review');
  expect(next.key).not.toBe(first.key);
  const reviewed = await scan(options, history);
  decide(reviewed, history, next.key, 'approved', 'operator');
  const pinned = { ...options, targets: [{ ...options.targets[0]!, manifestSha256: next.revision }] };
  expect((await scan(pinned, history)).assessments[0]?.provenance).toBe('local-manifests-pinned');
  writeFileSync(join(root, 'requirements.txt'), '# changed\nsample==1.0.0\n');
  await expect(scan(pinned, history)).rejects.toThrow('digest mismatch');
  const changed = await scan(options, history);
  expect(changed.assessments[0]!.cases[0]!.review).toBeUndefined();
  expect(() => decide(changed, history, next.key, 'approved', 'operator')).toThrow('stale');
  expect(next.firstSeen).toBe(first.firstSeen);
  writeFileSync(join(root, 'requirements.txt'), '--index-url https://user:private@registry.invalid/\nsample==1.0.0\n');
  const sensitive = (await scan(options, history)).assessments[0]!.cases[0]!;
  expect(sensitive.proposal.status).toBe('blocked');
  expect(JSON.stringify(sensitive)).not.toContain('private@');
});
