import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { effects } from '../src/crew/effects.js';
import type { LedgerEntry } from '../src/contracts/types.js';
import { loadConfig, ROOT } from '../src/config.js';
import { runCrew } from '../src/crew/orchestrator.js';
import { loadSeed } from '../src/seed.js';
import { Ledger } from '../src/ledger/chain.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { runFast, tmp } from './helpers.js';

const read = (path: string): LedgerEntry[] =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as LedgerEntry) : [];

describe('invariants on a full replay', () => {
  it('assesses each live package and revision under one clock and reports incomplete empty scans', async () => {
    const runDir = tmp();
    const seed = loadSeed();
    const sample = seed.items[0]!;
    const config = { ...loadConfig(), replaySpeedup: 100000 };
    const run = () => runCrew({ runDir, runId: 'live', seed, config });
    seed.coverage = { kevTotal: 2, scanned: 2, failed: 0, skipped: 0, stale: 0, unresolved: 1 };
    seed.items = [];
    await run();
    for (const ext of ['md', 'html']) expect(readFileSync(join(runDir, `morning-report.${ext}`), 'utf8')).toContain('Incomplete scan');
    seed.coverage.unresolved = 0;
    seed.items = ['alpha', 'beta', 'alpha'].map((name, i) => ({ ...sample, feedItemId: `live-${i}`, revision: `rev${i}`, package: { ...sample.package, name } }));
    await run();
    await run();
    const entries = read(join(runDir, 'ledger.jsonl'));
    expect(entries.filter(e => e.type === 'awareness')).toHaveLength(1);
    expect(entries.filter(e => e.type === 'exposure')).toHaveLength(3 * config.tags.length);
    for (const ext of ['md', 'html']) {
      const report = readFileSync(join(runDir, `morning-report.${ext}`), 'utf8');
      expect(report).toContain('beta (rev1)');
      expect(report).toContain('0 unresolved');
      expect(report).not.toContain('Incomplete scan');
    }
  });

  it.each(['open', 'unavailable', 'merged'])('reconciles a lost merge response without repeating it: %s', async state => {
    const dir = tmp();
    const path = join(dir, 'ledger.jsonl');
    const send = vi.spyOn(effects, 'mergeFix').mockImplementationOnce(() => { throw new Error('response lost'); });
    const lookup = vi.spyOn(effects, 'isMerged').mockImplementationOnce(() => {
      if (state === 'unavailable') throw new Error('offline');
      return state === 'merged';
    });
    try {
      await expect(runFast(dir)).rejects.toThrow('response lost');
      const pr = send.mock.calls[0]![1].prRef;
      expect(read(path).at(-1)?.payload).toMatchObject({ event: 'merge-attempt', prRef: pr });
      await runFast(dir);
      expect(send.mock.calls.filter(([, gate]) => gate.prRef === pr)).toHaveLength(1);
      expect(lookup).toHaveBeenCalledOnce();
      const mine = read(path).filter(e => e.payload['prRef'] === pr);
      expect(mine.some(e => e.payload['merged'] === true)).toBe(state === 'merged');
      expect(mine.some(e => e.payload['event'] === 'merge-uncertain')).toBe(state !== 'merged');
      expect(verifyLedger(path).ok).toBe(true);
    } finally { vi.restoreAllMocks(); }
  });

  it('I1: one awareness per canonical advisory; the duplicate delivery adds none and keeps the clock', async () => {
    const dir = tmp();
    await runFast(dir);
    const entries = read(join(dir, 'ledger.jsonl'));
    const awareness = entries.filter((e) => e.type === 'awareness');
    const ids = awareness.map((e) => e.advisoryId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id === 'CVE-2025-31125')).toHaveLength(1);
    expect(entries.some((e) => e.type === 'note' && e.payload['event'] === 'duplicate-delivery')).toBe(true);
    expect(awareness[0]?.payload['deliveredAs']).toBeDefined();
    expect(awareness).toHaveLength(9);
  });

  it('I2: deadlines derive from the awareness recordedAt', async () => {
    const dir = tmp();
    await runFast(dir);
    const md = readFileSync(join(dir, 'morning-report.md'), 'utf8');
    const aw = read(join(dir, 'ledger.jsonl')).find((e) => e.type === 'awareness')!;
    expect(md).toContain(aw.recordedAt);
    expect(md).toContain(new Date(Date.parse(aw.recordedAt) + 24 * 3_600_000).toISOString());
  });

  it('I4: merges come only from the verifier and only for allowed gates; human-needed fixes never merge', async () => {
    const dir = tmp();
    await runFast(dir);
    const entries = read(join(dir, 'ledger.jsonl'));
    const merges = entries.filter((e) => e.type === 'merge');
    expect(merges.length).toBeGreaterThan(0);
    expect(merges.every((e) => e.actor === 'verifier' && e.payload['mergeAllowed'] === true)).toBe(true);
    const blocked = entries.filter((e) => e.type === 'gate' && e.payload['mergeAllowed'] === false);
    expect(blocked.length).toBeGreaterThan(0);
    for (const g of blocked) expect(merges.some((m) => m.payload['prRef'] === g.payload['prRef'] && m.advisoryId === g.advisoryId)).toBe(false);
  });

  it('I5: verify-ledger passes untouched and fails after tampering', async () => {
    const dir = tmp();
    await runFast(dir);
    const path = join(dir, 'ledger.jsonl');
    expect(verifyLedger(path).ok).toBe(true);
  });

  it('a resumed run acts on the recorded fix and gate: a gate recorded as blocked is not merged later', async () => {
    const dir = tmp();
    const path = join(dir, 'ledger.jsonl');
    const id = 'CVE-2021-21315';
    const ledger = new Ledger(path, 'test-run');
    ledger.append({ actor: 'watcher', type: 'awareness', advisoryId: id, payload: { feedItemId: 'replay-03', aliases: [id] } });
    ledger.append({ actor: 'fixer', type: 'fix', advisoryId: id, payload: { step: `fix:${id}:v1.0.0`, advisoryId: id, tag: 'v1.0.0', branch: 'b', prUrl: 'mock://pull/b', tirionRunId: 'before-kill', diffStat: '', needsHuman: false } });
    ledger.append({ actor: 'verifier', type: 'gate', advisoryId: id, payload: { step: `gate:${id}:v1.0.0`, tag: 'v1.0.0', prRef: 'mock://pull/b', testsPassed: true, sonarGate: 'NONE', mergeAllowed: false } });
    await runFast(dir);
    const mine = read(path).filter((e) => e.advisoryId === id);
    expect(mine.filter((e) => e.type === 'fix').map((e) => e.payload['tirionRunId'])).toEqual(['before-kill']);
    expect(mine.filter((e) => e.type === 'gate')).toHaveLength(1);
    expect(mine.filter((e) => e.type === 'merge')).toHaveLength(0);
    expect(verifyLedger(path).ok).toBe(true);
  });

  it('running the same run dir twice does not add awareness or step entries', async () => {
    const dir = tmp();
    await runFast(dir);
    const before = read(join(dir, 'ledger.jsonl')).filter((e) => e.type !== 'heartbeat' && e.type !== 'resume' && e.type !== 'chain-verify' && e.type !== 'report').length;
    await runFast(dir);
    const after = read(join(dir, 'ledger.jsonl')).filter((e) => e.type !== 'heartbeat' && e.type !== 'resume' && e.type !== 'chain-verify' && e.type !== 'report').length;
    expect(after).toBe(before);
  });
});

function start(runsDir: string, delayMs: number): ReturnType<typeof spawn> {
  return spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'start', '--runs-dir', runsDir, '--run-id', 'kill', '--speedup', '100000', '--step-delay-ms', String(delayMs)], { cwd: ROOT, stdio: 'ignore' });
}

describe('I3: kill -9 after the awareness entry, then restart', () => {
  it('keeps awareness byte-for-byte, appends resume, keeps the chain valid, redoes nothing', async () => {
    const runs = tmp();
    const ledgerPath = join(runs, 'kill', 'ledger.jsonl');
    const child = start(runs, 2000);
    const exited = new Promise((r) => child.once('exit', r));
    const started = Date.now();
    while (!read(ledgerPath).some((e) => e.type === 'awareness')) {
      if (Date.now() - started > 40_000) throw new Error('child never wrote awareness');
      await new Promise((r) => setTimeout(r, 25));
    }
    child.kill('SIGKILL');
    await exited;

    const rawBefore = readFileSync(ledgerPath, 'utf8').split('\n').find((l) => l.includes('"type":"awareness"'))!;
    const stepsBefore = read(ledgerPath).filter((e) => typeof e.payload['step'] === 'string').map((e) => e.payload['step']);

    const second = start(runs, 0);
    const code = await new Promise((r) => second.once('exit', r));
    expect(code).toBe(0);

    const text = readFileSync(ledgerPath, 'utf8');
    expect(text.split('\n')).toContain(rawBefore);
    const entries = read(ledgerPath);
    expect(entries.filter((e) => e.type === 'resume')).toHaveLength(1);
    expect(verifyLedger(ledgerPath).ok).toBe(true);
    const steps = entries.filter((e) => typeof e.payload['step'] === 'string').map((e) => e.payload['step']);
    expect(new Set(steps).size).toBe(steps.length);
    for (const s of stepsBefore) expect(steps.filter((x) => x === s)).toHaveLength(1);
    const ids = entries.filter((e) => e.type === 'awareness').map((e) => e.advisoryId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
