import type { ISO } from '../contracts/types.js';

export interface DeadlineRule {
  id: string;
  label: string;
  hours: number;
}

/** A template, not legal advice: check current guidance before relying on the numbers. */
export interface ClockTemplate {
  /** Where the numbers come from, when they were checked, and their limits (including deadlines that do not run from awareness). */
  source?: string[];
  checkedOn?: string;
  notes?: string[];
  deadlines: DeadlineRule[];
}

export interface Deadline {
  id: string;
  label: string;
  dueAt: ISO;
}

export function deadlinesFor(awarenessAt: ISO, template: ClockTemplate): Deadline[] {
  const start = Date.parse(awarenessAt);
  if (Number.isNaN(start)) throw new Error(`invalid awareness timestamp: ${awarenessAt}`);
  return template.deadlines.map((rule) => ({
    id: rule.id,
    label: rule.label,
    dueAt: new Date(start + rule.hours * 3_600_000).toISOString(),
  }));
}

/** Hours until dueAt, one decimal. Negative means overdue. */
export function hoursLeft(dueAt: ISO, now: Date): number {
  return Math.round(((Date.parse(dueAt) - now.getTime()) / 3_600_000) * 10) / 10;
}
