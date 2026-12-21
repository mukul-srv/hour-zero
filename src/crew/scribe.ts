import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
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
  atomic(html, renderHtml(rows, now));
  atomic(md, renderMarkdown(rows, now));
  return { html, md };
}

/** Hourly Scribe tick: re-verify the whole chain, record the result, refresh the report. */
export function scribeTick(ledger: Ledger, runDir: string, config: HzConfig, now: Date): { ok: boolean } {
  const result = verifyLedger(ledger.path);
  ledger.append({ actor: 'scribe', type: 'chain-verify', payload: { ok: result.ok, entries: result.entries, problems: result.problems.length } });
  writeReport(ledger, runDir, config, now);
  ledger.append({ actor: 'scribe', type: 'report', payload: { files: ['morning-report.html', 'morning-report.md'] } });
  return { ok: result.ok };
}
