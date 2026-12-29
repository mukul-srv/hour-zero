import { createHash } from 'node:crypto';
import { brand, escape, fontNotice, theme, themeButton, uiScript, when } from '../report/theme.js';
import { caseReference } from './delivery.js';
import type { Case, Report } from './types.js';

type Entry = Case;

function cspHash(source: string): string {
  return `'sha256-${createHash('sha256').update(source).digest('base64')}'`;
}

const labels = { review: 'Awaiting review', blocked: 'Blocked', approved: 'Approved', rejected: 'Rejected' };
const actions = { review: 'Review', blocked: 'See blocker', approved: 'Details', rejected: 'Details' };
function status(item: Entry): keyof typeof labels {
  const value = item.review?.decision ?? item.proposal.status;
  return Object.hasOwn(labels, value) ? value : 'blocked';
}

// The whole value stays in the page, so selecting the clipped text copies all of it.
function hash(value: string): string {
  return value.length > 12 ? `<span class="hash" tabindex="0" title="${escape(value)}">${escape(value)}</span>` : escape(value);
}

// The copy button needs the script, so it starts hidden.
function command(label: string, line: string): string {
  return `<div class="cmd"><strong>${label}</strong><button type="button" class="copy" hidden><span>Copy</span><span class="sr"> ${label.toLowerCase()} command</span></button><code>${line}</code></div>`;
}

function decision({ key, review, proposal }: Entry): string {
  if (review) return `<p>${labels[review.decision]} by <strong>${escape(review.reviewer)}</strong> · ${when(review.at)}</p>`;
  if (proposal.status === 'blocked') return '<p>Resolve the blocker before review.</p>';
  // HTML escaping alone would not protect a command pasted into a shell.
  if (!key || !/^[a-f0-9]{24}$/.test(key)) return '<p>Review key unavailable.</p>';
  return `<p>Replace &lt;reviewer&gt; with your name. Run one command in the project directory.</p>
    ${command('Approve', `npm run platform -- review ${key} approved &lt;reviewer&gt;`)}
    ${command('Reject', `npm run platform -- review ${key} rejected &lt;reviewer&gt;`)}
    <p class="sr" role="status"></p>`;
}

function row(item: Entry): string {
  const { proposal, deadline } = item;
  const state = status(item);
  const due = Date.parse(deadline);
  return `<details data-repo="${escape(item.repo)}" data-status="${state}">
    <summary>
      <span class="who"><strong class="big">${escape(item.name).replace(/[/.:]/g, '$&<wbr>')}</strong> ${escape(item.version)}<small>${escape(item.id)} · Case ${caseReference(item)}</small></span>
      <span><b>${escape(item.summary)}</b>${escape(item.repo)}<small>${escape(item.ref)}</small></span>
      <span><span class="state">${labels[state]}</span>${Number.isFinite(due) ? when(deadline, ` data-due="${due}"`) : 'Unknown deadline'}</span>
      <span class="go">${actions[state]}</span>
    </summary>
    <div class="body">
      <h3>${escape(item.id)} · ${escape(item.ecosystem)}</h3>
      <dl><dt>Source</dt><dd>${escape(item.path)} · ${hash(item.revision)}</dd>
      <dt>First seen</dt><dd>${when(item.firstSeen)}</dd><dt>Deadline</dt><dd>${when(deadline)}</dd>
      <dt>Known fixes</dt><dd>${escape(item.fixes.join(', ') || 'None listed')}</dd>
      <dt>Remediation</dt><dd>${proposal.target ? `Target ${escape(proposal.target)} · ` : ''}${escape(proposal.reason)}</dd>
      <dt>Rollback</dt><dd>${escape(proposal.rollback)}</dd></dl>
      ${proposal.patch && /^[a-f0-9]{24}$/.test(item.key) ? `<p>Inspect the private bundle: ${item.key}.patch and ${item.key}.check.cjs</p>` : ''}
      <h3>Human review</h3>${decision(item)}
    </div>
  </details>`;
}

// Width is an SVG attribute because the policy blocks style attributes.
function meter(count: number, total: number, label: string, tone: string): string {
  return `<div class="meter ${tone}"><span><b class="big">${count}</b> ${label}</span>
    <svg aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none"><rect width="${total ? count / total * 100 : 0}" height="1"/></svg></div>`;
}

export function dashboard({ assessments, generatedAt, scope }: Report): string {
  const repos = [...new Set(assessments.map(a => a.repo))];
  const entries: Entry[] = assessments.flatMap(a => a.cases);
  const warnings = assessments.flatMap(a => {
    const notes = a.warnings.length || a.components.length ? a.warnings : ['No components inventoried.'];
    return notes.map(note => `<li data-repo="${escape(a.repo)}"><strong>${escape(a.repo)} · ${escape(a.ref)}</strong> — ${escape(note)}</li>`);
  });
  const pending = entries.filter(item => status(item) === 'review').length;
  const blocked = entries.filter(item => status(item) === 'blocked').length;
  const found = (n: number) => `${n} ${n === 1 ? 'finding' : 'findings'}`;
  // Only pending findings can be reviewed; blocked ones are named as blocked.
  const waiting = pending && blocked ? `${pending} to review, ${blocked} blocked`
    : pending ? `${found(pending)} to review`
    : blocked ? `${found(blocked)} blocked` : '';
  const verdict = !assessments.length ? 'Coverage unknown'
    : waiting || (warnings.length ? 'Coverage unknown' : entries.length ? 'All findings reviewed' : 'No findings');
  const css = theme() + styles;
  const js = uiScript() + script;
  return `<!doctype html>
<html lang="en">${fontNotice}<head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${cspHash(js)}; style-src ${cspHash(css)}; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hour Zero · Security dashboard</title><script>${js}</script><style>${css}</style></head>
<body><header class="top">${brand}
    <span>${escape(scope ?? 'Snapshot')} · ${when(generatedAt)}</span>${themeButton}</header>
  <div class="say"><p>Security briefing</p><h1>${verdict}</h1>${waiting && warnings.length ? '<p class="gap">Coverage is also unknown. See the inventory warnings below.</p>' : ''}</div>
<main>
  <section class="totals" aria-label="Totals">
    <p><span><b class="big">${repos.length}</b> Repositories</span><span><b class="big">${entries.length}</b> Findings</span></p>
    ${meter(pending, entries.length, 'Awaiting review', 'wait')}${meter(blocked, entries.length, 'Blocked', 'blk')}
  </section>
  <div class="bar"><h2>Review queue</h2>
    <label>Repository<select id="repo"><option value="">All repositories</option>${repos.map(repo => `<option value="${escape(repo)}">${escape(repo)}</option>`).join('')}</select></label>
    <label>Status<select id="status"><option value="">All statuses</option>${Object.entries(labels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
  </div>
  ${warnings.length ? `<aside><strong>Coverage unknown · Inventory warnings</strong><ul>${warnings.join('')}</ul></aside>` : ''}
  <p role="status" id="count">${entries.length} findings</p>
  <div class="columns" aria-hidden="true"${entries.length ? '' : ' hidden'}><span>Component</span><span>Finding and repository</span><span>Status and deadline</span><span>Action</span></div>
  ${entries.map(row).join('')}
  <p id="empty" ${entries.length ? 'hidden' : ''}>${assessments.length ? 'No findings match this view.' : 'No assessments. Coverage unknown.'}</p>
  ${assessments.some(a => a.provenance) ? '<p>Local refs are operator labels. A manifest digest does not verify a release.</p>' : ''}
  <footer>Local attestations are unauthenticated, not release authorization. They never merge changes. Deadlines use your device clock.</footer>
</main></body></html>`;
}

const script = `
addEventListener('DOMContentLoaded', () => {
const repo = document.querySelector('#repo');
const state = document.querySelector('#status');
function filter() {
  let shown = 0;
  for (const row of document.querySelectorAll('[data-repo]')) {
    const status = row.dataset.status;
    row.hidden = !!((repo.value && repo.value !== row.dataset.repo) || (status && state.value && state.value !== status));
    if (!row.hidden && status) shown++;
  }
  const warnings = document.querySelector('aside');
  if (warnings) warnings.hidden = !warnings.querySelector('li:not([hidden])');
  document.querySelector('#empty').hidden = shown !== 0;
  document.querySelector('.columns').hidden = shown === 0;
  document.querySelector('#count').textContent = shown + (shown === 1 ? ' finding' : ' findings');
}
// Rows are named only while filtering, so the theme wipe stays one piece.
let turn = 0;
function change() {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return filter();
  const rows = document.querySelectorAll('details[data-repo]');
  const named = rows.length > 40 ? [] : [document.querySelector('.top'), ...rows];
  named.forEach((element, index) => { element.style.viewTransitionName = 'v' + index; });
  const mine = ++turn;
  const transition = document.startViewTransition(filter);
  transition.ready?.catch(() => {});
  transition.finished.finally(() => {
    // A newer transition still needs the names.
    if (mine !== turn) return;
    for (const element of named) element.style.viewTransitionName = '';
  });
}
repo.onchange = state.onchange = change;
for (const button of document.querySelectorAll('.copy')) {
  const block = button.parentElement;
  const code = block.querySelector('code');
  const said = block.parentElement.querySelector('[role=status]');
  let timer;
  button.hidden = false;
  button.onclick = async () => {
    const name = block.querySelector('strong').textContent + ' command';
    let shown = 'Copied';
    let spoken = name + ' copied';
    said.textContent = '';
    try { await navigator.clipboard.writeText(code.textContent); }
    catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      shown = 'Selected';
      spoken = 'Copy was refused. ' + name + ' is selected; copy it with your keyboard or menu.';
    }
    button.firstElementChild.textContent = shown;
    said.textContent = spoken;
    clearTimeout(timer);
    timer = setTimeout(() => { button.firstElementChild.textContent = 'Copy'; }, 3000);
  };
}
filter();
function clock() {
  const now = Date.now();
  for (const time of document.querySelectorAll('[data-due]')) {
    const delta = Number(time.dataset.due) - now;
    const minutes = Math.ceil(Math.abs(delta) / 60000);
    time.classList.toggle('late', delta <= 0);
    time.textContent = Math.floor(minutes / 60) + 'h ' + minutes % 60 + (delta > 0 ? 'm left' : 'm overdue');
  }
}
clock();
setInterval(clock, 15000);
});`;

const styles = `
.totals p { display:flex; flex-wrap:wrap; gap:8px 40px; align-items:baseline; margin:0; padding:16px 32px; border-bottom:4px solid var(--text); font-weight:800 }
.totals b { font-size:56px; margin-right:6px }
.meter { padding:14px 32px 18px; border-bottom:4px solid var(--text) }
.meter svg { display:block; width:100%; height:40px; margin-top:8px; border:3px solid var(--text) }
.meter rect { fill:var(--f); stroke:var(--text); stroke-width:3px; vector-effect:non-scaling-stroke }
.meter > span { display:flex; align-items:center; gap:14px; font-weight:800 }
.meter b { font-size:56px }
.bar { display:flex; flex-wrap:wrap; align-items:end; gap:16px; padding:28px 32px; border-bottom:4px solid var(--text) }
h2 { font-size:clamp(48px,6vw,72px); margin-right:auto }
label { max-width:100%; font-weight:800 }
select { display:block; margin-top:6px; min-height:48px; width:100%; max-width:min(360px,calc(100vw - 40px)); padding:8px 10px; font:600 17px Sofia,system-ui,sans-serif; color:var(--text); background:var(--bg); border:4px solid var(--text); border-radius:0 }
aside { padding:20px 32px; background:var(--wait); color:var(--ink); border-bottom:4px solid var(--text) }
ul { margin:6px 0 0; padding-left:20px }
#count { margin:0; padding:10px 32px; border-bottom:4px solid var(--text); font-weight:800 }
details { border-bottom:4px solid var(--text) }
[data-status=review] { --f:var(--wait) } [data-status=blocked] { --f:var(--blk) } [data-status=approved] { --f:var(--ok) } [data-status=rejected] { --f:var(--bad) }
summary { display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,1.3fr) minmax(0,.7fr) 180px; gap:24px; align-items:center; min-height:148px; padding:18px 32px; background:var(--f); color:var(--ink); cursor:pointer; list-style:none }
summary::-webkit-details-marker { display:none }
summary:focus-visible { outline-color:var(--ink); outline-offset:-8px }
.columns { display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,1.3fr) minmax(0,.7fr) 180px; gap:24px; padding:10px 32px; border-bottom:4px solid var(--text); font-weight:800 }
.hash { display:inline-block; max-width:14ch; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:bottom; user-select:all }
.hash:focus { max-width:100%; white-space:normal }
.who strong { display:block; font-size:clamp(38px,4.4vw,68px); margin-bottom:6px }
summary b { display:block; font-size:24px; font-weight:800; line-height:1.15; margin-bottom:6px }
small { display:block; font-size:15px; margin-top:2px }
.state { display:block; font-size:22px; font-weight:800 }
time { display:inline-block; font-variant-numeric:tabular-nums; font-weight:600 }
.go { display:flex; align-items:center; justify-content:center; min-height:56px; padding:6px 16px; background:var(--ink); color:#fff; font-weight:800; text-align:center }
.go::after { content:'+'; margin-left:8px }
[open] .go::after { content:'−' }
[open] summary { border-bottom:4px solid var(--text) }
.body { padding:12px 32px 28px; border-left:16px solid var(--f); box-shadow:inset 2px 0 var(--text) }
.cmd { display:flex; flex-wrap:wrap; align-items:end; justify-content:space-between; gap:0 12px; margin-top:14px }
.cmd code { flex-basis:100% }
.copy { min-width:96px; min-height:44px; padding:4px 14px; border:3px solid var(--text); border-radius:0; background:var(--bg); color:var(--text); font:800 16px Sofia,system-ui,sans-serif; cursor:pointer }
h3 { margin:18px 0 8px; font-size:22px; font-weight:800 }
p { margin:8px 0 16px }
dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px 24px; align-items:baseline }
dt { font-weight:800 }
dd { margin:0 }
.body p, li, dd { max-width:78ch }
code { display:block; margin:8px 0; padding:14px; background:#121212; color:#fff; border:2px solid var(--text); white-space:pre-wrap; font:15px/1.6 Consolas,monospace; user-select:all }
#empty { margin:0; padding:48px 32px; border-bottom:4px solid var(--text); background:repeating-linear-gradient(120deg,var(--wait) 0 18px,#ffe98a 18px 36px); color:#121212; font-size:26px; font-weight:800 }
footer { padding:24px 32px 48px }
@media (max-width:900px) {
  .columns { display:none }
  summary { grid-template-columns:minmax(0,1fr); gap:12px; padding:22px 20px }
  .totals p,.meter,.bar,aside,#count,.body,footer,#empty { padding-inline:20px }
  .bar h2 { width:100% }
  label { width:100% }
  select { max-width:100% }
  dl { display:block }
  dt { margin-top:10px }
}
@media screen and (min-width:901px) {
  .totals p { padding-block:6px }
  .totals b, .meter b { font-size:40px }
  .meter { padding-block:6px 10px }
  .meter svg { height:18px; margin-top:4px }
  .bar { padding-block:16px }
}
@media print {
  code, .late, .go { background:none; color:#121212; border:2px solid #121212 }
  .copy { display:none }
}`;
