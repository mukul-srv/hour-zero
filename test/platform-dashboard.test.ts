import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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
