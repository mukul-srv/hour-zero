import { createHash } from 'node:crypto';
import { loadConfig } from '../config.js';
import { deadlinesFor } from '../ledger/clock.js';
import { advisorySource, type Notice } from './advisories.js';
import { inventory } from './inventory.js';
import { propose } from './remediation.js';
import { githubSnapshot, installationToken, localSnapshot, validateTarget, type Target } from './snapshot.js';
import type { Assessment, Case, Finding, Proposal, Report, Snapshot } from './types.js';

export interface History {
  firstSeen: Record<string, string>;
  reviews: Record<string, NonNullable<Case['review']>>;
}
export interface MonitorOptions {
  targets: Target[];
  catalog: Notice[];
  live: boolean;
  github: boolean;
}

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const template = loadConfig().clockTemplate;
type Lookup = ReturnType<typeof advisorySource>;

async function proposalFor(snapshot: Snapshot, finding: Finding, lookup: Lookup): Promise<Proposal> {
  const proposal = propose(snapshot, finding);
  if (!proposal.target) return proposal;
  const version = finding.ecosystem === 'Go' ? `v${proposal.target.replace(/^v/, '')}` : proposal.target;
  const remaining = await lookup({ ...finding, version });
  if (!remaining.length) return proposal;
  return { status: 'blocked', reason: 'Proposed version also has a matching advisory.', rollback: 'No change proposed.' };
}

async function assess(snapshot: Snapshot, history: History, lookup: Lookup, now: string): Promise<Assessment> {
  const { repo, ref, revision } = snapshot;
  const { components, warnings } = inventory(snapshot.files);
  warnings.push(...snapshot.warnings);
  const cases: Case[] = [];
  for (const component of components) {
    const matches = await lookup(component);
    if (component.ecosystem === 'OCI' && !matches.length) warnings.push(`Image inventory only: ${component.name} has no exact catalog match`);
    for (const { id, summary, fixes } of matches) {
      const firstSeen = history.firstSeen[JSON.stringify([repo, id])] ??= now;
      const finding = { ...component, id, summary, fixes, firstSeen };
      const proposal = await proposalFor(snapshot, finding, lookup);
      const key = digest(JSON.stringify([repo, ref, revision, finding, proposal])).slice(0, 24);
      cases.push({ ...finding, repo, ref, revision, proposal, key, review: history.reviews[key],
        deadline: deadlinesFor(firstSeen, template)[0]!.dueAt });
    }
  }
  return { repo, ref, revision, provenance: snapshot.provenance, components, warnings, cases };
}

export async function scan(options: MonitorOptions, history: History, now = new Date().toISOString()): Promise<Report> {
  const lookup = advisorySource(options.catalog, options.live);
  const assessments: Assessment[] = [];
  for (const target of options.targets) {
    validateTarget(target);
    if (!target.directory && !options.github) throw new Error('Remote targets require explicit --github');
    const snapshot = target.directory ? localSnapshot(target, target.directory) : await githubSnapshot(target, await installationToken(target.repo));
    assessments.push(await assess(snapshot, history, lookup, now));
  }
  return { generatedAt: now, assessments };
}

export function decide(report: Report, history: History, key: string, decision: string, reviewer: string): void {
  const match = report.assessments.flatMap(a => a.cases).find(c => c.key === key);
  if (!match || !/^[a-f0-9]{24}$/.test(key)) throw new Error('Unknown or stale review key');
  if (decision !== 'approved' && decision !== 'rejected') throw new Error('Use approved or rejected');
  if (decision === 'approved' && match.proposal.status !== 'review') throw new Error('No eligible patch to approve');
  if (!reviewer || !/^[\w.@-]{1,80}$/.test(reviewer)) throw new Error('Expected a reviewer handle');
  match.review = history.reviews[key] = { decision, reviewer, at: new Date().toISOString() };
}
