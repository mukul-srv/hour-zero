import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LedgerEntry } from '../contracts/types.js';
import { ROOT, type HzConfig } from '../config.js';
import { deadlinesFor, hoursLeft } from '../ledger/clock.js';
import { brand, fontNotice, theme, themeButton, uiScript, when } from './theme.js';

export interface AdvisoryRow {
  advisoryId: string;
  package: string;
  summary: string;
  awarenessAt: string;
  deadlines: Array<{ label: string; dueAt: string; hoursLeft: number }>;
  exposure: Array<{ tag: string; status: string; role?: string; resolvedVersion?: string; support?: string }>;
  fixes: Array<{ tag: string; prUrl?: string; needsHuman: boolean; reason?: string; supersedes?: string }>;
  gates: Array<{ tag: string; prRef: string; testsPassed: boolean; sonarGate: string; mergeAllowed: boolean; merged: boolean }>;
  coverage: Array<{ tag: string; reachability: string; vendored: string; baseImages: string }>;
  human: string[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null ? (v as Obj) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const few = (items: string[]): string => `${items.slice(0, 3).join(', ')}${items.length > 3 ? ` (+${items.length - 3} more)` : ''}`;

/** Table cells for the optional static signals; a ledger written before they existed yields no row. */
function coverageOf(p: Obj): AdvisoryRow['coverage'] {
  const reach = obj(p['reachability']);
  const vendored = obj(p['vendored']);
  const base = obj(p['baseImages']);
  if (reach === undefined && vendored === undefined && base === undefined) return [];
  const files = list(reach?.['files']).map(String);
  const copies = list(vendored?.['copies']).map((c) => `${String(obj(c)?.['path'])}@${String(obj(c)?.['version'])}`);
  const images = list(base?.['images']).map((i) => `${String(obj(i)?.['image'])}${obj(i)?.['pinned'] === true ? '' : ' (unpinned)'} in ${String(obj(i)?.['dockerfile'])}`);
  return [
    {
      tag: releaseLabel(p),
      reachability: [str(reach?.['signal']) ?? '-', few(files)].filter(Boolean).join(': '),
      vendored: copies.length > 0 ? few(copies) : (str(vendored?.['result']) ?? '-'),
      baseImages: images.length > 0 ? images.join(', ') : base?.['result'] === 'listed' ? 'none listed' : (str(base?.['result']) ?? '-'),
    },
  ];
}

const COVERAGE_HEAD = ['Release', 'Import signal', 'Vendored copies', 'Base images'];
const COVERAGE_NOTE = 'Static signals: the import signal is not call-graph proof, copies without package.json are not detected, base images are an inventory and not a CVE scan.';
const cells = (c: AdvisoryRow['coverage'][number]): string[] => [c.tag, c.reachability, c.vendored, c.baseImages];

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function releaseLabel(p: Obj): string {
  const tag = str(p['tag']) ?? '?';
  return p['revision'] ? `${tag} · ${p['package']} (${String(p['revision']).slice(0, 8)})` : tag;
}

export function buildRows(entries: readonly LedgerEntry[], config: HzConfig, now: Date): AdvisoryRow[] {
  const rows: AdvisoryRow[] = [];
  const grouped = new Map<string | undefined, LedgerEntry[]>();
  for (const e of entries) {
    const group = grouped.get(e.advisoryId);
    if (group) group.push(e);
    else grouped.set(e.advisoryId, [e]);
  }
  for (const aw of entries.filter((e) => e.type === 'awareness')) {
    const id = aw.advisoryId ?? '';
    const mine = grouped.get(aw.advisoryId)!;
    const merged = new Set(mine.filter((e) => e.type === 'merge' && e.payload['merged'] === true).map((e) => str(e.payload['prRef'])));
    const row: AdvisoryRow = {
      advisoryId: id,
      package: [...new Set(mine.map(e => str(e.payload['package'])).filter(Boolean))].join(', ') || '?',
      summary: str(aw.payload['summary']) ?? '',
      awarenessAt: aw.recordedAt,
      deadlines: deadlinesFor(aw.recordedAt, config.clockTemplate).map((d) => ({ label: d.label, dueAt: d.dueAt, hoursLeft: hoursLeft(d.dueAt, now) })),
      exposure: mine.filter((e) => e.type === 'exposure').map((e) => ({ tag: releaseLabel(e.payload), status: str(e.payload['status']) ?? '?', ...opt('role', e.payload['role']), ...opt('resolvedVersion', e.payload['resolvedVersion']), ...opt('support', e.payload['support']) })),
      fixes: mine.filter((e) => e.type === 'fix').map((e) => ({ tag: str(e.payload['tag']) ?? '?', ...opt('prUrl', e.payload['prUrl']), needsHuman: e.payload['needsHuman'] === true, ...opt('reason', e.payload['reason']), ...opt('supersedes', e.payload['supersedes']) })),
      gates: mine.filter((e) => e.type === 'gate').map((e) => ({ tag: str(e.payload['tag']) ?? '?', prRef: str(e.payload['prRef']) ?? '', testsPassed: e.payload['testsPassed'] === true, sonarGate: str(e.payload['sonarGate']) ?? 'NONE', mergeAllowed: e.payload['mergeAllowed'] === true, merged: merged.has(str(e.payload['prRef'])) })),
      coverage: mine.filter((e) => e.type === 'exposure').flatMap((e) => coverageOf(e.payload)),
      human: [],
    };
    for (const e of mine.filter((x) => x.type === 'exposure')) {
      const n = list(obj(e.payload['vendored'])?.['copies']).length;
      if (n > 0) row.human.push(`${str(e.payload['tag']) ?? '?'}: ${n} vendored ${n === 1 ? 'copy' : 'copies'} at an affected version, no automatic fix`);
    }
    for (const f of row.fixes) if (f.needsHuman) row.human.push(`${f.tag}: fix needs a human (${f.reason ?? 'unspecified'})`);
    for (const g of row.gates) if (!g.mergeAllowed) row.human.push(`${g.tag}: merge blocked (tests ${g.testsPassed ? 'pass' : 'fail'}, gate ${g.sonarGate})`);
    for (const g of row.gates) if (g.mergeAllowed && !g.merged) row.human.push(`${g.tag}: merge not confirmed; check ${g.prRef}`);
    for (const x of row.exposure) {
      if (x.status === 'unknown') row.human.push(`${x.tag}: exposure unknown; release owner must verify the deployed dependency`);
      if (x.status === 'exposed' && x.support === 'end-of-support') row.human.push(`${x.tag}: unsupported release; deployment owner must check usage and plan migration`);
    }
    for (const d of row.deadlines) if (d.hoursLeft < 0) row.human.push(overdueNote(d.label));
    rows.push(row);
  }
  return rows;
}

function opt<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  return typeof value === 'string' ? ({ [key]: value } as Record<K, string>) : {};
}

const overdue = (r: AdvisoryRow): AdvisoryRow['deadlines'] => r.deadlines.filter((d) => d.hoursLeft < 0);
const overdueNote = (label: string): string => `${label} is overdue; a human decides what to file`;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function coverageSummary(c: Obj): string {
  return `Live KEV: ${c['scanned']} of ${c['kevTotal']} scanned; ${c['skipped']} skipped, ${c['failed']} failed, ${c['stale']} stale, ${c['unresolved']} unresolved.` +
    (c['unresolved'] === 0 ? '' : ' Incomplete scan: release owner must investigate live-coverage.json before clearing releases.');
}

export function renderMarkdown(rows: readonly AdvisoryRow[], now: Date, coverage?: Obj): string {
  const out = ['# Hour Zero Morning Report', '', `Generated ${now.toISOString()}. Readiness tool: drafts only, no regulator filing, no compliance claim.`, ''];
  if (coverage) out.push(coverageSummary(coverage), '');
  out.push('## Clock board', '', '| Advisory | Awareness | Deadline | Due | Hours left |', '|---|---|---|---|---|');
  for (const r of rows) for (const d of r.deadlines) out.push(`| ${r.advisoryId} | ${r.awarenessAt} | ${d.label} | ${d.dueAt} | ${d.hoursLeft} |`);
  for (const r of rows) {
    out.push('', `## ${r.advisoryId} (${r.package})`, '', r.summary, '', `Awareness: ${r.awarenessAt}`, '');
    out.push('| Release | Exposure | Role | Resolved | Support |', '|---|---|---|---|---|');
    for (const x of r.exposure) out.push(`| ${x.tag} | ${x.status} | ${x.role ?? '-'} | ${x.resolvedVersion ?? '-'} | ${x.support ?? '-'} |`);
    if (r.coverage.length > 0) {
      out.push('', `| ${COVERAGE_HEAD.join(' | ')} |`, '|---|---|---|---|');
      for (const c of r.coverage) out.push(`| ${cells(c).map((v) => v.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')).join(' | ')} |`);
      out.push('', COVERAGE_NOTE);
    }
    out.push('', '| Fix PR | Tag | Needs human | Note |', '|---|---|---|---|');
    for (const f of r.fixes) out.push(`| ${f.prUrl ?? '-'} | ${f.tag} | ${f.needsHuman ? 'yes' : 'no'} | ${[f.reason, f.supersedes === undefined ? undefined : `supersedes ${f.supersedes}`].filter(Boolean).join('; ') || '-'} |`);
    out.push('', '| Gate | Tag | Tests | Sonar | Merge allowed | Merged |', '|---|---|---|---|---|---|');
    for (const g of r.gates) out.push(`| ${g.prRef} | ${g.tag} | ${g.testsPassed ? 'pass' : 'fail'} | ${g.sonarGate} | ${g.mergeAllowed ? 'yes' : 'no'} | ${g.merged ? 'yes' : 'no'} |`);
    out.push('', '**Needs a human:** ' + (r.human.length === 0 ? 'nothing' : ''), ...r.human.map((h) => `- ${h}`));
  }
  return out.join('\n') + '\n';
}

export function renderHtml(rows: readonly AdvisoryRow[], now: Date, root: string = ROOT, coverage?: Obj): string {
  const template = readFileSync(resolve(root, 'src/report/template.html'), 'utf8');
  // Columns in `folded` show as cells on wide screens and in print, and inside a fold on narrow screens.
  const table = (head: string[], body: string[][], none: string, folded: number[]): string => {
    const row = (r: string[]): string => {
      const shown = r.map((c, i) => `<td${folded.includes(i) ? ' class="extra"' : ''} data-h="${esc(head[i] ?? '')}">${c}</td>`).join('');
      const hidden = folded.map((i) => `<dt>${esc(head[i] ?? '')}</dt><dd>${r[i] ?? ''}</dd>`).join('');
      return `<tr>${shown}<td class="more"><details><summary>More<span class="sr"> about ${(r[0] ?? '').replace(/<[^<>]*>/g, ' ').trim()}</span></summary><dl>${hidden}</dl></details></td></tr>`;
    };
    return body.length === 0 ? `<p>${none}</p>` : `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${body.map(row).join('')}</table>`;
  };
  // Urgency is worded and boxed, so it does not rest on colour.
  const left = (hours: number): string =>
    hours < 0 ? `<span class="late">${-hours} h overdue</span>` : hours < 24 ? `<span class="soon">${hours} h, due soon</span>` : `<span>${hours}</span>`;
  const gauge = (from: string, due: string): string => {
    const span = Date.parse(due) - Date.parse(from);
    // A window with no length is either reached or not.
    const share = span > 0 ? (now.getTime() - Date.parse(from)) / span : Number(now.getTime() >= Date.parse(due));
    return `<svg class="gauge" aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none"><rect width="${Math.round(Math.min(Math.max(share || 0, 0), 1) * 100)}" height="1"/></svg>`;
  };
  // An overdue deadline is something for a human, listed once.
  const items = rows.map((r) => {
    const human = [...r.human, ...overdue(r).map((d) => overdueNote(d.label)).filter((note) => !r.human.includes(note))];
    const late = overdue(r).length;
    const blocked = r.fixes.some((f) => f.needsHuman) || r.gates.some((g) => !g.mergeAllowed);
    return { r, human, late, rank: late > 0 ? 0 : human.length > 0 ? 1 : 2, tone: blocked ? 'blk' : human.length > 0 ? 'wait' : 'ok' };
  }).sort((a, b) => a.rank - b.rank).map((item, i) => ({ ...item, anchor: `a${i}` }));
  type Item = (typeof items)[number];
  const open = items.filter((x) => x.human.length > 0);
  const clear = items.filter((x) => x.human.length === 0);
  const count = `${clear.length} clear ${clear.length === 1 ? 'advisory' : 'advisories'}`;
  const fold = (title: string, inner: string[]): string => `<details class="fold"><summary>${title}</summary>${inner.join('\n')}</details>`;
  const slab = ({ r, human, late, tone, anchor }: Item): string => {
    const action = human.length === 0 ? 'View details' : `Review ${human.length} ${human.length === 1 ? 'item' : 'items'}`;
    return `<a class="slab ${tone}" href="#${anchor}"><span class="big">${esc(r.advisoryId)}</span><span><b>${esc(r.package)}</b>${esc(r.summary)}${late > 0 ? `<br><span class="late">${late} overdue</span>` : ''}</span><span class="go">${action}</span></a>`;
  };
  const clock = (list: Item[]): string => table(['Advisory', 'Awareness', 'Deadline', 'Due', 'Hours left'], list.flatMap(({ r }) => r.deadlines.map((d) => [esc(r.advisoryId), when(r.awarenessAt), esc(d.label), when(d.dueAt), `${left(d.hoursLeft)}${gauge(r.awarenessAt, d.dueAt)}`])), 'No deadlines', [1]);
  const detail = ({ r, human, anchor }: Item): string => {
    const parts = [`<section id="${anchor}"><h2>${esc(r.advisoryId)} (${esc(r.package)})</h2><p>${esc(r.summary)}</p><p>Awareness: ${when(r.awarenessAt)}</p>`];
    parts.push(table(['Release', 'Exposure', 'Role', 'Resolved', 'Support'], r.exposure.map((x) => [esc(x.tag), esc(x.status), esc(x.role ?? '-'), esc(x.resolvedVersion ?? '-'), esc(x.support ?? '-')]), 'No exposure recorded', [2, 3, 4]));
    if (r.coverage.length > 0) parts.push(table(COVERAGE_HEAD, r.coverage.map((c) => cells(c).map(esc)), '', [1, 3]), `<p>${esc(COVERAGE_NOTE)}</p>`);
    parts.push(table(['Fix PR', 'Tag', 'Needs human', 'Note'], r.fixes.map((f) => [esc(f.prUrl ?? '-'), esc(f.tag), f.needsHuman ? '<span class="blk">yes</span>' : 'no', esc([f.reason, f.supersedes === undefined ? undefined : `supersedes ${f.supersedes}`].filter(Boolean).join('; ') || '-')]), 'No fix PR', [3]));
    parts.push(table(['Gate', 'Tag', 'Tests', 'Sonar', 'Merge allowed', 'Merged'], r.gates.map((g) => [esc(g.prRef), esc(g.tag), g.testsPassed ? 'pass' : 'fail', esc(g.sonarGate), g.mergeAllowed ? 'yes' : '<span class="blk">no</span>', g.merged ? 'yes' : 'no']), 'No gate result', [2, 3, 5]));
    parts.push(`<p><strong>Needs a human:</strong> ${human.length === 0 ? 'nothing' : ''}</p>${human.length === 0 ? '' : `<ul>${human.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`}</section>`);
    return parts.join('\n');
  };
  const parts: string[] = open.map(slab);
  if (coverage) parts.unshift(`<p>${esc(coverageSummary(coverage))}</p>`);
  if (clear.length > 0) parts.push(fold(count, clear.map(slab)));
  parts.push('<section><h2>Clock board</h2>');
  if (open.length > 0 || clear.length === 0) parts.push(clock(open));
  if (clear.length > 0) parts.push(fold(`Deadlines for ${count}`, [clock(clear)]));
  parts.push('</section>', ...open.map(detail));
  if (clear.length > 0) parts.push(fold(`Details for ${count}`, clear.map(detail)));
  const needing = open.length;
  const verdict = coverage && coverage['unresolved'] !== 0 ? 'Incomplete scan' : rows.length === 0 ? 'No advisories tracked' : needing === 0 ? 'Nothing needs a human' : `${needing} ${needing === 1 ? 'advisory needs' : 'advisories need'} a human`;
  const source = template.split('<style>')[1]!.split('</style>')[0]!;
  const css = source.replaceAll('\r\n', '\n').replace('{{THEME}}', () => theme(root));
  const hash = createHash('sha256').update(css).digest('base64');
  const stamp = now.toISOString();
  const js = uiScript(root);
  return template.replace(source, () => css).replace('{{STYLE_HASH}}', hash)
    .replace('{{SCRIPT_HASH}}', createHash('sha256').update(js).digest('base64')).replace('{{SCRIPT}}', () => js).replace('{{THEME_BUTTON}}', themeButton).replace('{{FONT_NOTICE}}', fontNotice).replace('{{BRAND}}', () => brand)
    .replace('{{STAMP}}', () => when(stamp))
    .replace('{{VERDICT}}', verdict).replace('{{GENERATED}}', () => when(stamp)).replace('{{BODY}}', () => parts.join('\n'));
}
