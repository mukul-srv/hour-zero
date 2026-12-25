import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { FixResult, GateResult } from '../src/contracts/types.js';
import { analyseAll } from '../src/crew/archaeologist.js';
import { proposeFix } from '../src/crew/fixer.js';
import { isMerged, mergeAllowed, mergeFix, verifyFix } from '../src/crew/verifier.js';
import { git } from '../src/sample/git.js';
import { gitSource } from '../src/sample/source.js';
import { prNumber, readQualityGate } from '../src/sonar/gate.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import { buildSampleRepo, tmp } from './helpers.js';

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
});

describe('verifier', () => {
  it('merge rule: tests AND gate OK AND no human', () => {
    expect(mergeAllowed(true, 'OK', false)).toBe(true);
    expect(mergeAllowed(false, 'OK', false)).toBe(false);
    expect(mergeAllowed(true, 'ERROR', false)).toBe(false);
    expect(mergeAllowed(true, 'NONE', false)).toBe(false);
    expect(mergeAllowed(true, 'OK', true)).toBe(false);
  });

  it('runs the sample app tests on the fix branch, then reads the gate', async () => {
    const repo = buildSampleRepo();
    const workDir = join(tmp(), 'work');
    const exposure = analyseAll(toAdvisory(seed.items.find((i) => i.deliveredAs === 'CVE-2021-21315')!), ['v1.0.0'], { source: gitSource(repo) })[0]!;
    const fix = proposeFix(exposure, 'systeminformation', [], { env: {}, sampleDir: repo, workDir })!;
    const s = await fakeSonar('OK', { sha: git(repo, ['rev-parse', fix.branch]) });
    try {
      const env = { ...process.env, ...sonarEnv(s.url) };
      const local = await verifyFix(fix, new Date(), { env, sampleDir: repo, workDir });
      expect(local).toMatchObject({ prRef: fix.branch, testsPassed: true, sonarGate: 'NONE', mergeAllowed: false }); // no PR = no gate
      const published = await verifyFix({ ...fix, prUrl: PR }, new Date(), { env, sampleDir: repo, workDir });
      expect(published).toMatchObject({ headSha: git(repo, ['rev-parse', fix.branch]), testsPassed: true, sonarGate: 'OK', mergeAllowed: true });
      const human = await verifyFix({ ...fix, prUrl: PR, needsHuman: true }, new Date(), { env, sampleDir: repo, workDir });
      expect(human.mergeAllowed).toBe(false);
    } finally {
      s.close();
    }
  }, 60_000);

  it('a gate from an analysis of an older commit is stale and blocks the merge', async () => {
    const repo = buildSampleRepo();
    const workDir = join(tmp(), 'work');
    const exposure = analyseAll(toAdvisory(seed.items.find((i) => i.deliveredAs === 'CVE-2021-21315')!), ['v1.0.0'], { source: gitSource(repo) })[0]!;
    const fix = proposeFix(exposure, 'systeminformation', [], { env: {}, sampleDir: repo, workDir })!;
    const s = await fakeSonar('OK', { sha: git(repo, ['rev-parse', 'release/1.0']) });
    try {
      const gate = await verifyFix({ ...fix, prUrl: PR }, new Date(), { env: { ...process.env, ...sonarEnv(s.url) }, sampleDir: repo, workDir });
      expect(gate).toMatchObject({ testsPassed: true, sonarGate: 'NONE', mergeAllowed: false });
    } finally {
      s.close();
    }
  }, 60_000);

  it('failing tests block the merge', async () => {
    const repo = buildSampleRepo();
    const workDir = join(tmp(), 'work');
    const exposure = analyseAll(toAdvisory(seed.items.find((i) => i.deliveredAs === 'CVE-2021-21315')!), ['v1.0.0'], { source: gitSource(repo) })[0]!;
    const fix = proposeFix(exposure, 'systeminformation', [], { env: {}, sampleDir: repo, workDir })!;
    const env = { ...process.env, HZ_TEST_CMD: "node -e process.exit(1)" };
    const gate = await verifyFix({ ...fix, prUrl: 'mock://pull/x' }, new Date(), { env, sampleDir: repo, workDir });
    expect(gate.testsPassed).toBe(true); // mock:// refs stay on the mock path
    const real = await verifyFix(fix, new Date(), { env, sampleDir: repo, workDir });
    expect(real.testsPassed).toBe(false);
    expect(real.mergeAllowed).toBe(false);
  }, 60_000);

  it('refuses a test command that installs', async () => {
    const repo = buildSampleRepo();
    const workDir = join(tmp(), 'work');
    const exposure = analyseAll(toAdvisory(seed.items.find((i) => i.deliveredAs === 'CVE-2021-21315')!), ['v1.0.0'], { source: gitSource(repo) })[0]!;
    const fix = proposeFix(exposure, 'systeminformation', [], { env: {}, sampleDir: repo, workDir })!;
    const gate = await verifyFix(fix, new Date(), { env: { HZ_TEST_CMD: 'npm ci' }, sampleDir: repo, workDir });
    expect(gate.testsPassed).toBe(false);
  }, 60_000);

  it('mergeFix refuses unless mergeAllowed, and does not touch GitHub without HZ_PUBLISH=1', () => {
    const fix: FixResult = { advisoryId: 'X', tag: 'v1.0.0', branch: 'b', tirionRunId: 't', diffStat: '', needsHuman: false, prUrl: PR };
    const gate: GateResult = { prRef: PR, testsPassed: true, sonarGate: 'OK', mergeAllowed: true, checkedAt: new Date().toISOString() };
    expect(() => mergeFix(fix, { ...gate, mergeAllowed: false })).toThrow(/refused/);
    expect(() => mergeFix({ ...fix, needsHuman: true }, gate)).toThrow(/refused/);
    expect(mergeFix(fix, gate, { env: { HZ_PUBLISH: '1' } })).toMatchObject({ merged: false, how: 'not-published' });
    expect(mergeFix(fix, gate, { env: {} })).toMatchObject({ merged: false, how: 'not-published' });
    expect(mergeFix({ ...fix, prUrl: 'mock://pull/b' }, { ...gate, prRef: 'mock://pull/b' })).toEqual({ merged: true, how: 'mock' });
  });
});

describe('mergeFix on GitHub (fake gh)', () => {
  it.skipIf(process.platform === 'win32')('readies and squash-merges once; an already merged PR is a success', () => {
    const bin = join(tmp(), 'bin');
    const log = join(bin, 'gh.log');
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$2" = view ]; then [ -f "${bin}/merged" ] && echo MERGED || echo OPEN; fi\nif [ "$2" = merge ]; then touch "${bin}/merged"; fi\nexit 0\n`,
    );
    chmodSync(join(bin, 'gh'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}`, HZ_PUBLISH: '1' };
    const fix: FixResult = { advisoryId: 'X', tag: 'v1.0.0', branch: 'b', tirionRunId: 't', diffStat: '', needsHuman: false, prUrl: PR };
    const gate: GateResult = { prRef: PR, headSha: 'tested', testsPassed: true, sonarGate: 'OK', mergeAllowed: true, checkedAt: new Date().toISOString() };
    expect(isMerged(gate, { env, cwd: tmp() })).toBe(false);
    expect(mergeFix(fix, gate, { env, cwd: tmp() })).toEqual({ merged: true, how: 'github' });
    expect(isMerged(gate, { env, cwd: tmp() })).toBe(true);
    expect(mergeFix(fix, gate, { env, cwd: tmp() })).toEqual({ merged: true, how: 'already-merged' });
    const calls = readFileSync(log, 'utf8');
    expect(calls).toMatch(/pr ready/);
    expect(calls).toContain('--match-head-commit tested');
    expect(calls.match(/pr merge .* --squash/g)).toHaveLength(1);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n');
    expect(() => isMerged(gate, { env, cwd: tmp() })).toThrow(/cannot look up/);
  });
});
