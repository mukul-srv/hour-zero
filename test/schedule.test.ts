import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dueTasks, schedulesFor } from '../src/crew/schedule.js';
import { tmp } from './helpers.js';

describe('recipe 41 schedule', () => {
  it('queues a due task once and not before it is due', async () => {
    const q = join(tmp(), 'q.json');
    const s = schedulesFor(10, 60, '2026-12-22T00:00:00.000Z');
    expect(await dueTasks(q, s, '2026-12-22T00:05:00.000Z')).toEqual([]);
    expect(await dueTasks(q, s, '2026-12-22T00:10:30.000Z')).toEqual(['heartbeat']);
    expect(await dueTasks(q, s, '2026-12-22T00:10:40.000Z')).toEqual([]);
    expect(await dueTasks(q, s, '2026-12-22T01:00:30.000Z')).toContain('scribe-tick');
  });

  it('keeps firing every interval, not only the first time', async () => {
    const q = join(tmp(), 'q.json');
    const s = schedulesFor(10, 60, '2026-12-22T00:00:00.000Z');
    const beats: string[] = [];
    for (let m = 1; m <= 130; m++) {
      const at = new Date(Date.parse('2026-12-22T00:00:00.000Z') + m * 60_000).toISOString();
      for (const task of await dueTasks(q, s, at)) beats.push(`${task}@${m}`);
    }
    expect(beats.filter((b) => b.startsWith('heartbeat@'))).toEqual(['heartbeat@10', 'heartbeat@20', 'heartbeat@30', 'heartbeat@40', 'heartbeat@50', 'heartbeat@60', 'heartbeat@70', 'heartbeat@80', 'heartbeat@90', 'heartbeat@100', 'heartbeat@110', 'heartbeat@120', 'heartbeat@130']);
    expect(beats.filter((b) => b.startsWith('scribe-tick@'))).toEqual(['scribe-tick@60', 'scribe-tick@120']);
  });

  it('reads the older queue file format (keys only)', async () => {
    const q = join(tmp(), 'q.json');
    writeFileSync(q, JSON.stringify([]));
    const s = schedulesFor(10, 60, '2026-12-22T00:00:00.000Z');
    expect(await dueTasks(q, s, '2026-12-22T00:10:30.000Z')).toEqual(['heartbeat']);
  });
});
