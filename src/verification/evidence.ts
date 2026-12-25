import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ledger } from '../ledger/chain.js';
import type { compare } from './compare.js';

export function saveEvidence(directory: string, report: ReturnType<typeof compare>) {
  mkdirSync(directory);
  const ledger = new Ledger(join(directory, 'verification.jsonl'), `verification-${report.candidate}`);
  const { evidence, ...identity } = report;
  const summary = [
    `## Hour Zero: ${report.decision}`,
    '', `Baseline: \`${report.baseline}\`  `, `Candidate: \`${report.candidate}\``, '',
    '| Policy check | Kind | Revision | Attempts (exit or failure) |', '|---|---|---|---|',
  ];
  for (const observation of evidence) {
    ledger.append({ actor: 'verifier', type: 'note', payload: observation });
    const attempts = observation.attempts.map(a => 'exit' in a ? a.exit : a.failure);
    summary.push(`| ${observation.index + 1} | ${observation.kind} | ${observation.side} | ${attempts.join(', ')} |`);
  }
  const gate = ledger.append({ actor: 'verifier', type: 'gate', payload: { ...identity, mergeAllowed: false } });
  summary.push('', `Ledger head: \`${gate.hash}\``, '', 'Evidence only. No merge authorized.');
  writeFileSync(join(directory, 'summary.md'), summary.join('\n') + '\n');
  writeFileSync(join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
