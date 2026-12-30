import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, GENESIS, Ledger } from '../src/ledger/chain.js';
import { deadlinesFor, hoursLeft } from '../src/ledger/clock.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { exclusive } from '../src/state/exclusive.js';
import { openRun } from '../src/state/resume.js';
import { StateStore } from '../src/state/store.js';
import { tmp } from './helpers.js';

function sample(): { path: string; ledger: Ledger } {
  const path = join(tmp(), 'ledger.jsonl');
  const ledger = new Ledger(path, 'r1');
  for (let i = 0; i < 4; i++) ledger.append({ actor: 'watcher', type: 'note', payload: { i } });
  return { path, ledger };
}

const lines = (path: string): string[] => readFileSync(path, 'utf8').trimEnd().split('\n');
const save = (path: string, l: string[]): void => writeFileSync(path, `${l.join('\n')}\n`);

describe('chain', () => {
  it('canonical JSON ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('links entries from GENESIS and verifies', () => {
    const { path, ledger } = sample();
    const all = ledger.entries();
    expect(all[0]?.prevHash).toBe(GENESIS);
    expect(all[1]?.prevHash).toBe(all[0]?.hash);
    expect(verifyLedger(path).ok).toBe(true);
  });

  it('preserves a complete final line and recovers only a staged successor', () => {
    const { path, ledger } = sample();
    const head = readFileSync(`${path}.head`);
    const entry = ledger.append({ actor: 'watcher', type: 'heartbeat', payload: {} });
    writeFileSync(path, lines(path).join('\n'));
    writeFileSync(`${path}.head`, head);
    const store = new StateStore(`${path}.state`);
    expect(() => openRun(store, ledger)).toThrow(/Incomplete/);
    expect(lines(path)).toHaveLength(5);
    writeFileSync(`${path}.head.tmp`, JSON.stringify({ seq: entry.seq, hash: entry.hash }));
    openRun(store, ledger);
    expect(verifyLedger(path)).toMatchObject({ ok: true, entries: 5 });
  });

  it('drops a torn final line', () => {
    const { path, ledger } = sample();
    writeFileSync(path, readFileSync(path, 'utf8') + '{"seq":4,"rec');
    expect(ledger.repairTornTail()).toBe(true);
    expect(verifyLedger(path).ok).toBe(true);
  });
});

describe('verify (I5)', () => {
  it.each(['{', '{}', 'null', '{"seq":-1,"hash":"bad"}'])('refuses damaged head %s before resume', (head) => {
    const { path, ledger } = sample();
    save(path, lines(path).slice(0, -1));
    writeFileSync(`${path}.head`, head);
    expect(verifyLedger(path).ok).toBe(false);
    expect(() => openRun(new StateStore(`${path}.state`), ledger)).toThrow(/head/);
    expect(readFileSync(`${path}.head`, 'utf8')).toBe(head);
  });

  it('rejects unanchored evidence, mixed identities, duplicate steps and unsupported merges', () => {
    const { path, ledger } = sample();
    const copy = join(tmp(), 'copy');
    save(copy, lines(path));
    expect(verifyLedger(copy).ok).toBe(false);
    expect(verifyLedger(path, 'other').ok).toBe(false);
    ledger.append({ actor: 'verifier', type: 'merge', payload: { step: 'merge:a:b', mergeAllowed: true } });
    new Ledger(path, 'other').append({ actor: 'watcher', type: 'note', payload: { step: 'merge:a:b' } });
    expect(verifyLedger(path).problems.filter(p => p.code === 'invariant')).toHaveLength(3);
  });

  it('rebuilds aliases after a duplicate was logged before checkpointing', () => {
    const dir = tmp();
    const store = new StateStore(join(dir, 'state.json'));
    const ledger = new Ledger(join(dir, 'ledger.jsonl'), 'r');
    openRun(store, ledger);
    ledger.append({ actor: 'watcher', type: 'note', advisoryId: 'A', payload: { event: 'duplicate-delivery', aliases: ['B'] } });
    expect(openRun(store, ledger).state.aliasIndex['B']).toBe('A');
  });

  it('rejects concurrent writers and releases the lock after failure', async () => {
    const dir = tmp();
    await expect(exclusive(dir, () => exclusive(dir, async () => 1))).rejects.toThrow(/locked/);
    expect(await exclusive(dir, async () => 2)).toBe(2);
  });
  it('detects an edited entry', () => {
    const { path } = sample();
    const l = lines(path);
    l[1] = l[1]!.replace('"i":1', '"i":99');
    save(path, l);
    expect(verifyLedger(path).problems.some((p) => p.code === 'edited')).toBe(true);
  });

  it('detects a deleted entry', () => {
    const { path } = sample();
    const l = lines(path);
    l.splice(1, 1);
    save(path, l);
    expect(verifyLedger(path).problems.some((p) => p.code === 'deleted')).toBe(true);
  });

  it('detects a deleted tail entry through the head file', () => {
    const { path } = sample();
    save(path, lines(path).slice(0, -1));
    expect(verifyLedger(path).problems.some((p) => p.code === 'deleted')).toBe(true);
  });

  it('detects reordered entries', () => {
    const { path } = sample();
    const l = lines(path);
    [l[1], l[2]] = [l[2]!, l[1]!];
    save(path, l);
    expect(verifyLedger(path).problems.some((p) => p.code === 'reordered')).toBe(true);
  });
});

describe('clock (I2)', () => {
  const template = { deadlines: [{ id: 'a', label: 'A', hours: 24 }, { id: 'b', label: 'B', hours: 72 }] };
  it('adds template hours to awareness', () => {
    const d = deadlinesFor('2026-12-22T10:00:00.000Z', template);
    expect(d.map((x) => x.dueAt)).toEqual(['2026-12-23T10:00:00.000Z', '2026-12-25T10:00:00.000Z']);
  });
  it('reports hours left, negative when overdue', () => {
    expect(hoursLeft('2026-12-23T10:00:00.000Z', new Date('2026-12-23T04:00:00.000Z'))).toBe(6);
    expect(hoursLeft('2026-12-23T10:00:00.000Z', new Date('2026-12-23T12:00:00.000Z'))).toBe(-2);
  });
  it('rejects a bad timestamp', () => {
    expect(() => deadlinesFor('nope', template)).toThrow();
  });
});

describe('I4', () => {
  it('only the verifier may write merge, and only with mergeAllowed', () => {
    const { ledger } = sample();
    expect(() => ledger.append({ actor: 'fixer', type: 'merge', payload: { mergeAllowed: true } })).toThrow(/I4/);
    expect(() => ledger.append({ actor: 'verifier', type: 'merge', payload: { mergeAllowed: false } })).toThrow(/I4/);
    expect(ledger.append({ actor: 'verifier', type: 'merge', payload: { mergeAllowed: true } }).type).toBe('merge');
  });
  it('verify flags a forged merge entry', () => {
    const { path, ledger } = sample();
    ledger.append({ actor: 'verifier', type: 'merge', payload: { mergeAllowed: true } });
    const l = lines(path);
    l[4] = l[4]!.replace('"actor":"verifier"', '"actor":"fixer"');
    save(path, l);
    expect(verifyLedger(path).ok).toBe(false);
  });
});
