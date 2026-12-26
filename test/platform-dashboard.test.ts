import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { dashboard } from '../src/platform/dashboard.js';
import type { Case, Report } from '../src/platform/types.js';

const repo = { repo: 'acme/store', ref: 'stable', revision: 'b920f4' };
const component = { ecosystem: 'npm' as const, name: 'sample', version: '1.0.0', path: 'package.json' };
const key = '0123456789abcdef01234567';
const finding = {
  ...repo, ...component, id: 'OSV-1', key, summary: 'Test finding', fixes: ['1.0.1'],
  firstSeen: '2026-12-01T00:00:00Z', deadline: '2026-12-02T00:00:00Z',
  proposal: { status: 'review', target: '1.0.1', reason: 'Patch available', rollback: 'Revert patch' },
} satisfies Case & { key: string };

function report(...cases: Case[]): Report {
  return { generatedAt: finding.firstSeen, assessments: [{ ...repo, components: [component], warnings: [], cases }] };
}

it('renders an offline queue with two selectable decisions and deadline data', () => {
  const page = dashboard(report(finding));
  expect(page).toContain(`<time datetime="${finding.deadline}" title="${finding.deadline}" data-due="${Date.parse(finding.deadline)}">2026-12-02 00:00 UTC</time>`);
  for (const decision of ['approved', 'rejected']) {
    expect(page).toContain(`npm run platform -- review ${key} ${decision} &lt;reviewer&gt;`);
  }
  expect(page).toContain('never merge');
  expect(page).toContain('Target 1.0.1');
  expect(page).not.toMatch(/<script[^>]+src=|https?:\/\//);
});

it('allows only the bundled script and stylesheet in the offline dashboard', () => {
  const html = dashboard(report(finding));
  expect(html).not.toContain('unsafe-inline');
  expect(html).toContain('font-src data:;');
  expect(html.match(/url\([^)]*\)/g)!.every(url => url.startsWith('url(data:font/woff2;'))).toBe(true);
  for (const tag of ['script', 'style']) {
    const source = html.split(`<${tag}>`)[1]!.split(`</${tag}>`)[0]!;
    const hash = createHash('sha256').update(source).digest('base64');
    expect(html).toContain(`${tag}-src 'sha256-${hash}'`);
  }
});

it('distinguishes human decisions and blocked fixes from pending reviews', () => {
  const reviewed = { ...finding, review: { decision: 'approved' as const, reviewer: 'A & B', at: finding.deadline } };
  const blocked = { ...finding, proposal: { ...finding.proposal, status: 'blocked' as const } };
  const page = dashboard(report(reviewed, blocked));
  expect(page).toContain('Approved by <strong>A &amp; B</strong>');
  expect(page).toContain('data-status="blocked"');
  expect(page).not.toContain('npm run platform');
});

it('preserves incomplete coverage even without findings', () => {
  const data = report();
  data.assessments[0]!.warnings.push('Lockfile missing');
  const page = dashboard(data);
  expect(page).toContain('Coverage unknown');
  expect(page).toContain('Lockfile missing');
  expect(page).not.toContain('No assessments');
  expect(dashboard({ ...data, assessments: [] })).toContain('No assessments');
});

const headline = (page: string) => /<h1>(.*?)<\/h1>/.exec(page)![1];
const approved = { ...finding, review: { decision: 'approved' as const, reviewer: 'r', at: finding.deadline } };
const stuck = { ...finding, proposal: { ...finding.proposal, status: 'blocked' as const } };

it('lets inventory warnings win the headline and keeps them visible while findings wait', () => {
  const done = report(approved);
  expect(headline(dashboard(done))).toBe('All findings reviewed');
  done.assessments[0]!.warnings.push('Lockfile missing');
  expect(headline(dashboard(done))).toBe('Coverage unknown');
  const open = report(finding);
  open.assessments[0]!.warnings.push('Lockfile missing');
  expect(headline(dashboard(open))).toBe('1 finding to review');
  expect(dashboard(open)).toContain('Coverage is also unknown');
});

it('does not count blocked findings as reviewable', () => {
  expect(headline(dashboard(report(stuck)))).toBe('1 finding blocked');
  expect(headline(dashboard(report(finding, stuck, stuck)))).toBe('1 to review, 2 blocked');
});

it('shortens long revisions without dropping them and credits the fonts', () => {
  const revision = 'b0c14212d8a8fc83f1b9babc303fa85c951b95f3';
  const page = dashboard(report({ ...finding, revision }));
  expect(page).toContain(`<span class="hash" tabindex="0" title="${revision}">${revision}</span>`);
  expect(page).toContain('SIL Open Font License');
});

it('keeps repository text, warnings and patch content inert and excludes shell metacharacters', () => {
  const hostile = `"><img src=x onerror=alert(1)></script><script>`;
  const entry = { ...finding, repo: hostile, key: 'x; whoami', proposal: { ...finding.proposal, patch: hostile } };
  const data = report(entry);
  Object.assign(data.assessments[0]!, { repo: hostile, warnings: [hostile] });
  const page = dashboard(data);
  expect(page).not.toContain('<img');
  expect(page).toContain('&quot;&gt;&lt;img');
  expect(page.match(/<script>/g)).toHaveLength(1);
  expect(page).not.toContain('whoami');
  expect(page).not.toContain('npm run platform');
});

it('keeps the demo styles, script and fonts identical to the ones the reports use', () => {
  for (const file of ['ui.css', 'ui.js']) expect(readFileSync(`demo/${file}`, 'utf8')).toBe(readFileSync(`src/report/${file}`, 'utf8'));
  for (const file of readdirSync('src/report/fonts')) {
    expect(readFileSync(`demo/fonts/${file}`).equals(readFileSync(`src/report/fonts/${file}`))).toBe(true);
  }
});

// Runs the page script against just enough DOM for filtering and copying.
function run(writeText: (value: string) => Promise<void>) {
  const js = dashboard(report(finding)).split('<script>')[1]!.split('</script>')[0]!;
  const element = () => ({ style: { viewTransitionName: '' }, dataset: {}, textContent: '', value: '', hidden: false, classList: { toggle: () => {} } });
  const repo = { ...element(), onchange: () => {} };
  const row = element();
  const said = element();
  const code = { textContent: 'npm run platform -- review k approved <reviewer>' };
  const shown = { textContent: 'Copy' };
  const selected: unknown[] = [];
  const block = { querySelector: (s: string) => (s === 'code' ? code : { textContent: 'Approve' }), parentElement: { querySelector: () => said } };
  const button = { hidden: true, parentElement: block, firstElementChild: shown, onclick: async () => {} };
  const finish: Array<() => void> = [];
  const ready: Array<() => void> = [];
  const found: Record<string, unknown> = { '#repo': repo, '#status': element(), '#empty': element(), '.columns': element(), '#count': element(), '.top': element() };
  runInNewContext(js, {
    document: {
      documentElement: { dataset: {}, classList: { add: () => {} } },
      querySelector: (s: string) => found[s] ?? null,
      querySelectorAll: (s: string) => (s === '.copy' ? [button] : s.endsWith('[data-repo]') || s === '[data-repo]' ? [row] : []),
      startViewTransition: (update: () => void) => { update(); return { finished: new Promise<void>(done => finish.push(done)) }; },
      createRange: () => ({ selectNodeContents: (node: unknown) => selected.push(node) }),
    },
    addEventListener: (type: string, listen: () => void) => { if (type === 'DOMContentLoaded') ready.push(listen); },
    getSelection: () => ({ removeAllRanges: () => {}, addRange: () => {} }),
    navigator: { clipboard: { writeText } }, matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null, setItem: () => {} }, location: { pathname: '/', hash: '' },
    setInterval: () => {}, setTimeout: () => {}, clearTimeout: () => {},
  });
  for (const listen of ready) listen();
  return { repo, row, said, code, shown, selected, button, finish };
}

it('keeps the transition names until the newest filter transition ends', async () => {
  const page = run(async () => {});
  page.repo.onchange();
  page.repo.onchange();
  page.finish[0]!();
  await new Promise(done => setTimeout(done));
  expect(page.row.style.viewTransitionName).toBe('v1');
  page.finish[1]!();
  await new Promise(done => setTimeout(done));
  expect(page.row.style.viewTransitionName).toBe('');
});

it('labels each command and copies it exactly, or selects it when the clipboard is refused', async () => {
  const html = dashboard(report(finding));
  for (const label of ['Approve', 'Reject']) expect(html).toContain(`<div class="cmd"><strong>${label}</strong>`);

  const copied: string[] = [];
  const page = run(async value => { copied.push(value); });
  expect(page.button.hidden).toBe(false);
  await page.button.onclick();
  expect(copied).toEqual([page.code.textContent]);
  expect(page.shown.textContent).toBe('Copied');
  expect(page.said.textContent).toBe('Approve command copied');

  const refused = run(() => Promise.reject(new Error('denied')));
  await refused.button.onclick();
  expect(refused.selected).toEqual([refused.code]);
  expect(refused.shown.textContent).toBe('Selected');
  expect(refused.said.textContent).toContain('Copy was refused');
});
