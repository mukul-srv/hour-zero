import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { summarise } from '../llm/ollama.js';
import { join } from 'node:path';
import type { HzConfig } from '../config.js';
import type { Ledger } from '../ledger/chain.js';
import { verifyLedger } from '../ledger/verify.js';
import { buildRows, renderHtml, renderMarkdown } from '../report/morning-report.js';

const atomic = (path: string, text: string): void => {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
};

/** Writes morning-report.html and .md from the ledger. Pure function of ledger + clock: safe to repeat. */
export function writeReport(ledger: Ledger, runDir: string, config: HzConfig, now: Date): { html: string; md: string } {
  mkdirSync(runDir, { recursive: true });
  const rows = buildRows(ledger.entries(), config, now);
  const html = join(runDir, 'morning-report.html');
  const md = join(runDir, 'morning-report.md');
  const coverage = ledger.entries().findLast(e => e.type === 'note' && e.payload['event'] === 'feed-coverage')?.payload;
  atomic(html, renderHtml(rows, now, undefined, coverage));
  atomic(md, renderMarkdown(rows, now, coverage));
  return { html, md };
}

/** Appends a short model-written summary to the markdown report. Without HZ_LLM_MODEL it appends the plain fallback. */
export async function appendSummary(ledger: Ledger, runDir: string, config: HzConfig, now: Date): Promise<void> {
  const rows = buildRows(ledger.entries(), config, now);
  const facts = rows.map((r) => `${r.advisoryId} (${r.package}): ${r.exposure.filter((e) => e.status === 'exposed').length} exposed releases, ${r.human.length} items for a human`).join('\n');
  const text = await summarise(`Write a 3 sentence plain summary for a morning report. Facts only, no legal claims:\n${facts}`, `${rows.length} advisories tracked. ${rows.filter((r) => r.human.length > 0).length} need a human.`);
  appendFileSync(join(runDir, 'morning-report.md'), `\n## Summary\n\n${text}\n`);
}

/** Hourly Scribe tick: re-verify the whole chain, record the result, refresh the report. */
export function scribeTick(ledger: Ledger, runDir: string, config: HzConfig, now: Date): { ok: boolean } {
  const result = ledger.entries().length === 0 ? { ok: true, entries: 0, problems: [] } : verifyLedger(ledger.path, ledger.runId);
  if (!result.ok) throw new Error(`Cannot report: ${result.problems[0]?.message}`);
  ledger.append({ actor: 'scribe', type: 'chain-verify', payload: { ok: result.ok, entries: result.entries, problems: result.problems.length } });
  writeReport(ledger, runDir, config, now);
  ledger.append({ actor: 'scribe', type: 'report', payload: { files: ['morning-report.html', 'morning-report.md'] } });
  return { ok: result.ok };
}
