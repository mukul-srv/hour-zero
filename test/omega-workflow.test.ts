import { describe, expect, it } from 'vitest';
import { runAdvisory } from '../src/crew/omega-workflow.js';
import { loadSeed, toAdvisory } from '../src/seed.js';

describe('omega workflow', () => {
  it('runs keyless, checkpoints each superstep, and resumes without rerunning finished steps', async () => {
    const cps: Array<Parameters<Parameters<typeof runAdvisory>[2]>[0]> = [];
    const run = await runAdvisory('replay-01', ['v0.9.0', 'v1.0.0'], (c) => cps.push(c));
    expect(run.status).toBe('succeeded');
    expect(cps.length).toBeGreaterThanOrEqual(2);
    const mid = cps.find((c) => c.phase === 'after_superstep' && c.nextNodeIds.includes('final'));
    expect(mid).toBeDefined();
    const resumed = await runAdvisory('replay-01', ['v0.9.0', 'v1.0.0'], () => undefined, mid);
    expect(resumed.status).toBe('succeeded');
    expect(resumed.steps.filter((s) => s.nodeId === 'analyse').length).toBeLessThanOrEqual(1);
  });

  it('analyses an advisory passed in, under its canonical id, even when it is not in the seed', async () => {
    const item = loadSeed().items.find((i) => i.feedItemId === 'replay-01');
    if (item === undefined) throw new Error('seed changed');
    const advisory = { ...toAdvisory(item), canonicalId: 'CANON-1' };
    const run = await runAdvisory('live-not-in-seed', ['v1.0.0'], () => undefined, undefined, advisory);
    expect(run.status).toBe('succeeded');
    const out = run.output as { exposures: Array<{ advisoryId: string }> };
    expect(out.exposures.map((e) => e.advisoryId)).toEqual(['CANON-1']);
  });
});
