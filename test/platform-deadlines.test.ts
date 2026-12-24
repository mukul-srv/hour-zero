import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { platform } from '../src/platform/cli.js';
import { draftDeadlines } from '../src/platform/deadlines.js';

const awareness = '2028-02-29T01:30:00+02:00';

it('prints the awareness template in UTC without assuming a measure or opening platform state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hz-deadlines-'));
  const root = join(dir, 'state');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await platform(['deadlines', '--awareness', awareness], root);
    expect(existsSync(root)).toBe(false);
    expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
      status: expect.stringContaining('DRAFT ONLY'),
      awarenessAt: '2028-02-28T23:30:00.000Z',
      indicativeDeadlines: [
        { id: 'early-warning', dueAt: '2028-02-29T23:30:00.000Z' },
        { id: 'notification', dueAt: '2028-03-02T23:30:00.000Z' },
      ],
      finalReport: { measureAvailableAt: null, dueAt: null },
    });
  } finally {
    log.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('anchors the final report to measure availability, independent of awareness', () => {
  expect(draftDeadlines(awareness, '2028-12-28T22:00:00.123-05:00').finalReport).toMatchObject({
    measureAvailableAt: '2028-12-29T03:00:00.123Z', dueAt: '2029-01-12T03:00:00.123Z',
  });
});

it.each(['', 'today', '2028-01-01', '2028-01-01T12:00:00', '2027-02-29T00:00:00Z',
  '2028-04-31T10:30:00+02:00', '2028-01-01T24:00:00Z', '2028-01-01T00:00:00+25:00'])('rejects invalid timestamp %j', value => {
  expect(() => draftDeadlines(value)).toThrow('--awareness');
  expect(() => draftDeadlines(awareness, value)).toThrow('--measure');
});

it('rejects missing, duplicate and unrelated options', async () => {
  await expect(platform(['deadlines', '--measure', awareness])).rejects.toThrow('--awareness');
  for (const extra of [['--awareness', awareness], ['--measure', awareness, '--measure', awareness], ['--send'], ['extra']]) {
    await expect(platform(['deadlines', '--awareness', awareness, ...extra])).rejects.toThrow();
  }
});
