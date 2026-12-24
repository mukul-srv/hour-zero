import { createHash } from 'node:crypto';
import type { Case, Report } from './types.js';

type Entry = Case;

function cspHash(source: string): string {
  return `'sha256-${createHash('sha256').update(source).digest('base64')}'`;
}

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const labels = { review: 'Awaiting review', blocked: 'Blocked', approved: 'Approved', rejected: 'Rejected' };
function status(item: Entry): keyof typeof labels {
  const value = item.review?.decision ?? item.proposal.status;
  return Object.hasOwn(labels, value) ? value : 'blocked';
}

function decision({ key, review, proposal }: Entry): string {
  if (review) return `<p>${labels[review.decision]} by <strong>${escape(review.reviewer)}</strong> · ${escape(review.at)}</p>`;
  if (proposal.status === 'blocked') return '<p>Resolve the blocker before review.</p>';
  // HTML escaping alone would not protect a command pasted into a shell.
  if (!key || !/^[a-f0-9]{24}$/.test(key)) return '<p>Review key unavailable.</p>';
  return `<p>Replace &lt;reviewer&gt; with your name. Run one command in the project directory.</p>
    <code>npm run platform -- review ${key} approved &lt;reviewer&gt;</code>
    <code>npm run platform -- review ${key} rejected &lt;reviewer&gt;</code>`;
}

function row(item: Entry): string {
  const { proposal, deadline } = item;
  const state = status(item);
  const due = Date.parse(deadline);
  return `<details data-repo="${escape(item.repo)}" data-status="${state}">
    <summary>
      <span><strong>${escape(item.name)}</strong> ${escape(item.version)}<small>${escape(item.id)}</small></span>
      <span>${escape(item.repo)}<small>${escape(item.ref)}</small></span>
      <span class="state">${labels[state]}</span>
      <span>${Number.isFinite(due) ? `<time data-due="${due}">${escape(deadline)}</time>` : 'Unknown deadline'}</span>
    </summary>
    <div class="body">
      <h3>${escape(item.id)} · ${escape(item.ecosystem)}</h3><p>${escape(item.summary)}</p>
      <dl><dt>Source</dt><dd>${escape(item.path)} · ${escape(item.revision)}</dd>
      <dt>First seen</dt><dd>${escape(item.firstSeen)}</dd><dt>Deadline</dt><dd>${escape(deadline)}</dd>
      <dt>Known fixes</dt><dd>${escape(item.fixes.join(', ') || 'None listed')}</dd>
      <dt>Remediation</dt><dd>${proposal.target ? `Target ${escape(proposal.target)} · ` : ''}${escape(proposal.reason)}</dd>
      <dt>Rollback</dt><dd>${escape(proposal.rollback)}</dd></dl>
      ${proposal.patch && /^[a-f0-9]{24}$/.test(item.key) ? `<p>Inspect the private bundle: ${item.key}.patch and ${item.key}.check.cjs</p>` : ''}
      <h3>Human review</h3>${decision(item)}
    </div>
  </details>`;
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
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${cspHash(script)}; style-src ${cspHash(styles)}; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hour Zero · Security dashboard</title><style>${styles}</style></head>
<body><header><div class="wrap">
  <div class="brand"><svg aria-hidden="true" width="42" height="32" viewBox="0 0 42 32" fill="none" stroke="currentColor" stroke-width="2">
    <path d="M2 22h38M8 27h26M15 31h12M10 22a11 11 0 0 1 22 0M21 1v6M7 7l4 4m24-4-4 4"/></svg>Hour Zero</div>
  <h1>Security briefing</h1><p>${escape(scope ?? 'Snapshot')} · ${escape(generatedAt)}</p>
  <div class="totals"><span><b>${repos.length}</b> Repositories</span><span><b>${entries.length}</b> Findings</span>
    <span><b>${pending}</b> Awaiting review</span><span><b>${blocked}</b> Blocked</span></div>
</div></header>
<main class="wrap">
  <div class="bar"><h2>Review queue</h2>
    <label>Repository<select id="repo"><option value="">All repositories</option>${repos.map(repo => `<option value="${escape(repo)}">${escape(repo)}</option>`).join('')}</select></label>
    <label>Status<select id="status"><option value="">All statuses</option>${Object.entries(labels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
  </div>
  ${warnings.length ? `<aside><strong>Coverage unknown · Inventory warnings</strong><ul>${warnings.join('')}</ul></aside>` : ''}
  <p role="status" id="count">${entries.length} findings</p>
  <div class="columns" aria-hidden="true"><span>Component / Advisory</span><span>Repository / Ref</span><span>Status</span><span>Deadline</span></div>
  ${entries.map(row).join('')}
  <p id="empty" ${entries.length ? 'hidden' : ''}>${assessments.length ? 'No findings match this view.' : 'No assessments. Coverage unknown.'}</p>
  <footer>Decisions record human intent only. They never merge changes. Deadlines use your device clock.</footer>
</main><script>${script}</script></body></html>`;
}

const script = `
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
  document.querySelector('#count').textContent = shown + (shown === 1 ? ' finding' : ' findings');
}
repo.onchange = state.onchange = filter;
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
setInterval(clock, 15000);`;

const styles = `
* { box-sizing:border-box }
body { margin:0; background:#faf8f2; color:#102633; font:16px/1.5 system-ui,sans-serif; overflow-wrap:anywhere }
.wrap { width:min(1120px,92%); margin:auto }
header { color:#fff9eb; background:radial-gradient(ellipse at 87% 115%,#976144,#25404a 28%,transparent 58%),#07121f; padding:32px 0 24px }
.brand,.bar,.totals { display:flex; align-items:center; gap:16px; flex-wrap:wrap }
.brand { font:bold 21px Georgia,serif; color:#ffdda6; gap:12px }
h1,h2 { font:normal clamp(38px,5vw,62px)/1.1 Georgia,serif; letter-spacing:-.035em; margin:28px 0 0 }
h2 { font-size:34px; margin:0 auto 0 0 }
h3 { font-size:17px; margin:18px 0 6px }
p { margin:8px 0 16px }
header p,footer,#count,small { font-size:14px; color:#50616a }
header p { color:#ccd8db }
.totals { border-top:1px solid #ffffff42; margin-top:28px; padding-top:20px; gap:16px 5vw }
.totals span { display:flex; align-items:center; gap:12px }
b { color:#ffdda6; font:32px Georgia,serif }
.bar { margin:36px 0 20px; align-items:end }
label,.columns,dt { font-size:12px; letter-spacing:.07em; text-transform:uppercase; font-weight:650; color:#465966 }
label { max-width:100% }
select { display:block; margin-top:6px; font:15px system-ui; color:#102633; background:#fffefa; max-width:min(34vw,360px); padding:10px; border:1px solid #899599; border-radius:6px }
:focus-visible { outline:3px solid #21758b; outline-offset:3px }
aside { padding:16px 20px; background:#f9ebd3; border-left:3px solid #ab6222; color:#643a16 }
ul { margin:6px 0 0; padding-left:20px }
.columns,summary { display:grid; grid-template-columns:1.35fr 1.1fr 1fr 1fr 18px; align-items:center; gap:14px; padding:18px }
.columns { background:#eaeae3; padding-block:12px }
details { border-bottom:1px solid #d1d6d2; background:#fffefa }
summary { cursor:pointer; list-style:none }
summary::-webkit-details-marker { display:none }
summary:after { content:'+'; font:24px Georgia,serif; text-align:center }
[open] summary:after { content:'−' }
[open] summary { background:#eef2ee }
@media (hover:hover) { summary:hover { background:#f1f0e8 } }
small { display:block; margin-top:4px }
.state { font-weight:650; font-size:14px; color:#795018 }
.late,[data-status=blocked] .state,[data-status=rejected] .state { color:#a03325 }
[data-status=approved] .state { color:#17634c }
time { font-variant-numeric:tabular-nums; font-size:14px }
.body { padding:4px 24px 24px }
dl { display:grid; grid-template-columns:auto 1fr; gap:10px 24px; align-items:baseline }
dd { margin:0 }
pre,code { display:block; background:#102633; color:#fff3d1; padding:14px; white-space:pre-wrap; font:14px/1.6 Consolas,monospace; margin:6px 0 }
code { user-select:all }
footer { margin:24px 0 48px }
@media(max-width:760px) {
  .totals { display:grid; grid-template-columns:1fr 1fr; font-size:14px }
  .totals span { flex-direction:column; align-items:start; gap:0 }
  h2 { width:100% }
  label { width:calc(50% - 8px) }
  select { max-width:100%; width:100% }
  .columns { display:none }
  summary { grid-template-columns:1fr 1fr 16px; gap:12px; padding:14px }
  summary:after { grid-area:1/3/3/4 }
  dl { display:block }
  dt { margin-top:10px }
  .body { padding:4px 14px 18px }
}`;
