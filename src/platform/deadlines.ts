import { loadConfig } from '../config.js';
import { deadlinesFor } from '../ledger/clock.js';

function timestamp(value: string, flag: string): string {
  const format = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
  const instant = Date.parse(value);
  // Date.parse rolls impossible dates forward. Check the local date before applying its offset.
  const date = value.slice(0, 10);
  if (!format.test(value) || !Number.isFinite(instant) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid --${flag}: expected an ISO timestamp with seconds and Z or ±HH:MM`);
  }
  return new Date(instant).toISOString();
}

export function draftDeadlines(awareness: string, measure?: string) {
  const awarenessAt = timestamp(awareness, 'awareness');
  const measureAvailableAt = measure === undefined ? null : timestamp(measure, 'measure');
  return {
    status: 'DRAFT ONLY — indicative dates, not legal advice or a compliance determination. Nothing filed.',
    scope: 'CRA Article 14(2): actively exploited vulnerabilities in products in scope only',
    awarenessAt,
    indicativeDeadlines: deadlinesFor(awarenessAt, loadConfig().clockTemplate),
    finalReport: {
      basis: '14 days after a corrective or mitigating measure becomes available. Supply --measure to calculate.',
      measureAvailableAt,
      dueAt: measureAvailableAt === null ? null : new Date(Date.parse(measureAvailableAt) + 14 * 86_400_000).toISOString(),
    },
  };
}
