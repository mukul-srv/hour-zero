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
});
