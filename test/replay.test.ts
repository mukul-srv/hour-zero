import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dueOffsetMs, pendingItems } from '../src/feed/replay.js';
import { loadSeed } from '../src/seed.js';
import { runFast, tmp } from './helpers.js';

const seed = loadSeed();

describe('replay feed', () => {
  it('divides the offset by the speedup', () => {
    expect(dueOffsetMs({ replayOffsetMin: 90 }, 1)).toBe(90 * 60_000);
    expect(dueOffsetMs({ replayOffsetMin: 90 }, 60)).toBe(90_000);
  });

  it('skips delivered items and orders by offset', () => {
    const pending = pendingItems(seed.items, ['replay-01', 'replay-02']);
    expect(pending[0]?.feedItemId).toBe('replay-03');
    expect(pending).toHaveLength(seed.items.length - 2);
  });

  it('persists progress: a finished run redelivers nothing on restart', async () => {
    const dir = tmp();
    await runFast(dir);
    const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as { delivered: string[] };
    expect(state.delivered).toHaveLength(seed.items.length);
    const second = await runFast(dir);
    expect(second.resumed).toBe(true);
    expect(readFileSync(join(dir, 'steps.log'), 'utf8')).not.toMatch(/watcher (new|duplicate).*\n[\s\S]*resume #1: 10 items[\s\S]*watcher (new|duplicate)/);
  });
});

describe('end to end at speedup 60 timing', () => {
  it('writes the Morning Report with every advisory, and flags humans', async () => {
    const dir = tmp();
    await runFast(dir, 'e2e', 1_000_000);
    expect(existsSync(join(dir, 'morning-report.html'))).toBe(true);
    const md = readFileSync(join(dir, 'morning-report.md'), 'utf8');
    for (const id of ['CVE-2020-11023', 'CVE-2025-31125', 'CVE-2026-140097']) expect(md).toContain(id);
    expect(md).toMatch(/major bump/);
    expect(md).toContain('Clock board');
    const html = readFileSync(join(dir, 'morning-report.html'), 'utf8');
    expect(html).toContain('<table>');
    expect(html).not.toContain('{{BODY}}');
  });
});
