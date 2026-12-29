import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FixResult, GateResult } from '../src/contracts/types.js';
import { analyseAll } from '../src/crew/archaeologist.js';
import { proposeFix } from '../src/crew/fixer.js';
import { isMerged, mergeAllowed, mergeFix, verifyFix } from '../src/crew/verifier.js';
import * as commands from '../src/sample/git.js';
import { gitSource } from '../src/sample/source.js';
import { prNumber, readQualityGate } from '../src/sonar/gate.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import * as sandbox from '../src/verification/runner.js';
import { approveSample } from './gate-fixture.js';
import { buildSampleRepo, tmp } from './helpers.js';

const { git } = commands;
const seed = loadSeed();

/** Fake SonarQube Cloud: answers project_status with the given status and records requests. */
async function fakeSonar(status: string | number, analysed: { sha?: string } = {}): Promise<{ url: string; seen: string[]; close: () => void }> {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.authorization}`);
    if (req.url?.startsWith('/api/project_pull_requests/list') === true) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pullRequests: [{ key: '12', commit: { sha: analysed.sha } }] }));
      return;
    }
    if (typeof status === 'number') {
      res.writeHead(status).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ projectStatus: { status } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() };
}

const PR = 'https://github.com/o/hour-zero-sample-app/pull/12';
const sonarEnv = (url: string) => ({ SONAR_TOKEN: 't0k', SONAR_SAMPLE_PROJECT_KEY: 'o_sample', SONAR_HOST_URL: url });

describe('sonar gate', () => {
  it('parses PR numbers', () => {
    expect(prNumber(PR)).toBe('12');
    expect(prNumber('hz/fix-vite-v1.1.0')).toBeUndefined();
  });

  it('reads project_status for the PR with the bearer token', async () => {
    const s = await fakeSonar('OK');
    try {
      expect(await readQualityGate(PR, { env: sonarEnv(s.url) })).toBe('OK');
      expect(s.seen[0]).toBe('/api/qualitygates/project_status?projectKey=o_sample&pullRequest=12 Bearer t0k');
    } finally {
      s.close();
    }
  });

  it('ERROR, HTTP errors and missing config never read as OK', async () => {
    const bad = await fakeSonar('ERROR');
    const down = await fakeSonar(500);
    try {
      expect(await readQualityGate(PR, { env: sonarEnv(bad.url) })).toBe('ERROR');
      expect(await readQualityGate(PR, { env: sonarEnv(down.url) })).toBe('NONE');
      expect(await readQualityGate(PR, { env: { SONAR_SAMPLE_PROJECT_KEY: 'k' } })).toBe('NONE');
      expect(await readQualityGate('hz/fix-x', { env: sonarEnv(bad.url) })).toBe('NONE');
      expect(await readQualityGate(PR, { env: sonarEnv('http://127.0.0.1:1') })).toBe('NONE');
    } finally {
      bad.close();
      down.close();
    }
  });

  it('timeout reads NONE (never OK) and the poll delay doubles', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    const delays: number[] = [];
    const env = { ...sonarEnv('http://x'), HZ_SONAR_WAIT_MS: '50', HZ_SONAR_POLL_MS: '1' };
    const sleep = async (ms: number): Promise<void> => {
      delays.push(ms);
      await new Promise((r) => setTimeout(r, ms));
    };
    expect(await readQualityGate(PR, { env, fetchImpl, sleep })).toBe('NONE');
    expect(delays.length).toBeGreaterThan(2);
    expect(delays.slice(0, 3)).toEqual([1, 2, 4]);
  });

  it.each(['abc', '-5', '', 'Infinity'])('an invalid wait or poll value (%s) falls back to the default and ends as NONE', async (bad) => {
    const fetchImpl = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    let sleeps = 0;
    const sleep = async (): Promise<void> => {
      if (++sleeps > 3) throw new Error('polling never ends');
    };
    const env = { ...sonarEnv('http://x'), HZ_SONAR_WAIT_MS: bad, HZ_SONAR_POLL_MS: bad };
    expect(await readQualityGate(PR, { env, fetchImpl, sleep })).toBe('NONE');
    expect(sleeps).toBe(0);
  });

  it('checks again at the deadline when the next backoff would overshoot it', async () => {
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const env = { ...sonarEnv('http://x'), HZ_SONAR_WAIT_MS: '180000', HZ_SONAR_POLL_MS: '15000' };
      const fetchImpl = async () => Response.json(now >= 150000 ? { projectStatus: { status: 'OK' } } : {});
      const sleep = async (ms: number) => { now += ms; };
      expect(await readQualityGate(PR, { env, fetchImpl, sleep })).toBe('OK');
      expect(now).toBe(180000);
    } finally {
      clock.mockRestore();
    }
  });

  it('polls while the analysis is missing, up to HZ_SONAR_WAIT_MS', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(JSON.stringify(calls < 3 ? {} : { projectStatus: { status: 'OK' } }), { status: 200 });
    }) as typeof fetch;
    const env = { ...sonarEnv('http://x'), HZ_SONAR_WAIT_MS: '1000', HZ_SONAR_POLL_MS: '1' };
    expect(await readQualityGate(PR, { env, fetchImpl, sleep: async () => {} })).toBe('OK');
    expect(calls).toBe(3);
  });

  it('rejects a moving analysis even if project_status said OK', async () => {
    let calls = 0;
    const fetchImpl = async () => Response.json(++calls === 2 ? { projectStatus: { status: 'OK' } } :
      { pullRequests: [{ key: '12', commit: { sha: calls === 1 ? 'head' : 'other' } }] });
    expect(await readQualityGate(PR, { env: sonarEnv('https://sonar.invalid'), headSha: 'head', fetchImpl })).toBe('NONE');
  });
});

describe('verifier', () => {
  it('merge rule: tests AND gate OK AND no human', () => {
    expect(mergeAllowed(true, 'OK', false)).toBe(true);
    expect(mergeAllowed(false, 'OK', false)).toBe(false);
    expect(mergeAllowed(true, 'ERROR', false)).toBe(false);
    expect(mergeAllowed(true, 'NONE', false)).toBe(false);
    expect(mergeAllowed(true, 'OK', true)).toBe(false);
  });

  let repo: string, head: string, base: string, tree: string, fix: FixResult;
  const marker = join(tmp(), 'host-test');
  const env = { ...sonarEnv('https://sonar.invalid'), HZ_PUBLISH: '1', HZ_AUTO_MERGE: '1', SAMPLE_REPO: 'o/hour-zero-sample-app',
    HZ_TEST_CMD: `node -e require('node:fs').writeFileSync('${marker.replaceAll('\\', '/')}',process.env.SONAR_TOKEN)` };
  beforeAll(() => {
    repo = buildSampleRepo();
    base = approveSample(repo);
    const exposure = analyseAll(toAdvisory(seed.items.find(i => i.deliveredAs === 'CVE-2021-21315')!), ['v1.0.0'], { source: gitSource(repo) })[0]!;
    fix = { ...proposeFix(exposure, 'systeminformation', [], { env: {}, sampleDir: repo, workDir: tmp() })!, prUrl: PR };
    head = git(repo, ['rev-parse', fix.branch]);
    tree = git(repo, ['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('worktree ')).at(-1)!.slice(9);
  }, 60_000);
  afterEach(() => { vi.restoreAllMocks(); });

  function runner(mode = 'pass') {
    const close = vi.fn();
    let attempt = 0;
    const create = vi.spyOn(sandbox, 'createRunner').mockImplementation(() => Object.assign(
      (side: string, check: { id: string }) => ({
        exit: check.id === 'repair' && (side === 'baseline' || mode === 'ineffective') ? 10 : 0,
        stdout: mode === 'flaky' ? String(++attempt) : mode === 'regression' ? side : 'ok',
      }), { close }));
    return { create, close };
  }
  function verify(overrides: Partial<FixResult> = {}, sha = head) {
    const fetchImpl = async (url: RequestInfo | URL) => Response.json(String(url).includes('project_status') ?
      { projectStatus: { status: 'OK' } } : { pullRequests: [{ key: '12', commit: { sha } }] });
    return verifyFix({ ...fix, ...overrides }, new Date(), { sampleDir: repo, env, fetchImpl });
  }

  it('defaults to proposals, never executing a host command or even launching the sandbox', async () => {
    const { create } = runner();
    for (const opts of [{ ...env, HZ_AUTO_MERGE: '' }, { ...env, HZ_PUBLISH: '' }, { ...env, SAMPLE_REPO: 'other/app' }, { HZ_TEST_CMD: 'npm ci' }]) {
      expect(await verifyFix(fix, new Date(), { sampleDir: repo, env: opts })).toMatchObject({ testsPassed: false, sonarGate: 'NONE', mergeAllowed: false });
    }
    expect((await verify({ prUrl: undefined })).mergeAllowed).toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect(existsSync(marker)).toBe(false);
  });

  it('binds policy, inventory, isolated probes and Sonar to both revisions; retains the human hold', async () => {
    const { close } = runner();
    expect(await verify()).toMatchObject({ headSha: head, verification: { candidate: head, baseline: base, decision: 'VERIFIED', to: '5.3.1' },
      testsPassed: true, sonarGate: 'OK', mergeAllowed: true });
    expect((await verify({ needsHuman: true })).mergeAllowed).toBe(false);
    expect(await verify({}, base)).toMatchObject({ testsPassed: true, sonarGate: 'NONE', mergeAllowed: false });
    expect(close).toHaveBeenCalledTimes(3);
    expect(existsSync(marker)).toBe(false);
  }, 20_000);

  it.each([['regression', 'REGRESSION'], ['flaky', 'INCONCLUSIVE'], ['ineffective', 'INEFFECTIVE']])('blocks %s', async (mode, decision) => {
    runner(mode);
    expect(await verify()).toMatchObject({ testsPassed: false, verification: { decision }, mergeAllowed: false });
  });

  it('fails closed if the sandbox cannot start', async () => {
    vi.spyOn(sandbox, 'createRunner').mockImplementation(() => { throw new Error('offline'); });
    expect((await verify()).mergeAllowed).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  it('keeps mock drills offline; refuses a blocked gate, a human hold and a legacy green gate', async () => {
    const mock = { ...fix, prUrl: 'mock://pull/b' };
    const gate = await verify(mock);
    expect(mergeFix(mock, gate)).toEqual({ merged: true, how: 'mock' });
    expect(() => mergeFix(mock, { ...gate, mergeAllowed: false })).toThrow(/refused/);
    expect(() => mergeFix({ ...mock, needsHuman: true }, gate)).toThrow(/refused/);
    const legacy: GateResult = { ...gate, prRef: PR, headSha: head };
    const gh = vi.spyOn(commands, 'cmd').mockImplementation(() => { throw new Error('unexpected gh'); });
    for (const opts of [{}, { HZ_PUBLISH: '1' }, env]) {
      expect(mergeFix(fix, legacy, { env: opts, cwd: repo })).toMatchObject({ merged: false, how: 'not-published' });
    }
    expect(() => isMerged(legacy, { env })).toThrow(/unverified/);
    expect(gh).not.toHaveBeenCalled();
  });

  function github(mode = 'normal') {
    const pr = { url: PR, state: 'OPEN', isDraft: true, isCrossRepository: false, headRefName: fix.branch,
      headRefOid: head, baseRefName: 'release/1.0', baseRefOid: base };
    const calls: string[] = [];
    vi.spyOn(commands, 'cmd').mockImplementation((bin, args) => {
      expect(bin).toBe('gh');
      calls.push(args.join(' '));
      const verb = args[1];
      if (verb === 'ready') {
        pr.isDraft = false;
        if (mode === 'moved') pr.headRefOid = base;
      }
      if (verb === 'merge' && mode !== 'pending') pr.state = 'MERGED';
      return { ok: mode !== 'offline' && !(mode === 'lost' && verb === 'merge') && !(mode === 'refused' && verb === 'ready'),
        stdout: mode === 'malformed' ? 'MERGED' : JSON.stringify(pr), stderr: '' };
    });
    return { calls, pr, opts: { cwd: repo, env } };
  }

  it.each(['normal', 'lost'])('readies and squash-merges exactly once; reconciles %s acknowledgement', async mode => {
    runner();
    const gate = await verify();
    const { opts, calls } = github(mode);
    expect(isMerged(gate, opts)).toBe(false);
    expect(mergeFix(fix, gate, opts)).toMatchObject({ merged: true, how: 'github', status: 'confirmed' });
    expect(isMerged(gate, opts)).toBe(true);
    expect(mergeFix(fix, gate, opts)).toMatchObject({ merged: true, how: 'already-merged' });
    expect(calls.filter(c => c.startsWith('pr ready'))).toHaveLength(1);
    expect(calls.filter(c => c.startsWith('pr merge'))).toEqual([`pr merge ${PR} --squash --match-head-commit ${head} --delete-branch=false`]);
  }, 15_000);

  it('does not authorize a saved green decision after opt-out or a changed pin, SHA, policy, PR or remote base', async () => {
    runner();
    const gate = await verify();
    const { opts, calls, pr } = github();
    expect(mergeFix(fix, gate, { ...opts, env: { ...env, HZ_AUTO_MERGE: '' } }).merged).toBe(false);
    expect(mergeFix(fix, { ...gate, headSha: base }, opts).merged).toBe(false);
    expect(mergeFix({ ...fix, prUrl: PR + '3' }, gate, opts).merged).toBe(false);
    expect(calls).toHaveLength(0);
    for (const change of [{ to: '5.3.2' }, { policySha256: 'f'.repeat(64) }]) {
      expect(mergeFix(fix, { ...gate, verification: { ...gate.verification!, ...change } }, opts).merged).toBe(false);
    }
    const original = { ...pr };
    for (const change of [{ state: 'CLOSED' }, { baseRefOid: head }, { url: PR + '2' }, { isCrossRepository: true },
      { headRefName: 'another' }, { state: 'MERGED', headRefOid: base }]) {
      Object.assign(pr, original, change);
      expect(() => isMerged(gate, opts)).toThrow(/reconcile/);
      expect(mergeFix(fix, gate, opts).merged).toBe(false);
    }
    expect(calls.every(c => c.startsWith('pr view'))).toBe(true);
  }, 20_000);

  it.each(['offline', 'malformed', 'moved', 'refused', 'pending'])('does not guess or retry when %s', async mode => {
    runner();
    const gate = await verify();
    const { opts, calls } = github(mode);
    expect(mergeFix(fix, gate, opts)).toMatchObject({ merged: false, status: 'uncertain' });
    if (['offline', 'malformed', 'moved'].includes(mode)) expect(() => isMerged(gate, opts)).toThrow(/reconcile/);
    expect(calls.filter(c => c.startsWith('pr merge'))).toHaveLength(mode === 'pending' ? 1 : 0);
    if (['offline', 'malformed'].includes(mode)) expect(calls.every(c => c.startsWith('pr view'))).toBe(true);
  }, 15_000);

  it.each(['old', 'nested', 'duplicate', 'alias', 'future'])('re-inventories committed lock paths on resume: %s', async mode => {
    const { create } = runner();
    const gate = await verify();
    const path = join(tree, 'package-lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as { lockfileVersion: number; packages: Record<string, { version: string; name?: string }> };
    const name = 'systeminformation';
    if (mode === 'future') lock.lockfileVersion = 4;
    else if (mode === 'old') lock.packages[`node_modules/${name}`]!.version = '5.0.4';
    else if (mode === 'alias') lock.packages['node_modules/alias'] = { name, version: '5.3.1' };
    else lock.packages[`node_modules/x/node_modules/${name}`] = { version: mode === 'nested' ? '5.0.4' : '5.3.1' };
    try {
      writeFileSync(path, JSON.stringify(lock));
      git(tree, ['commit', '-qam', 'broken candidate']);
      expect((await verify()).mergeAllowed).toBe(false);
      const { opts, calls } = github();
      expect(mergeFix(fix, gate, opts).merged).toBe(false);
      expect(calls.every(c => c.startsWith('pr view'))).toBe(true);
      expect(create).toHaveBeenCalledTimes(1);
    } finally { git(tree, ['reset', '--hard', head]); }
  }, 20_000);
});
