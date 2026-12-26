import { expect, it } from 'vitest';
import { renderHtml, type AdvisoryRow } from '../src/report/morning-report.js';

const now = new Date('2026-12-26T00:00:00Z');
function row(advisoryId: string, over: Partial<AdvisoryRow> = {}): AdvisoryRow {
  return {
    advisoryId, package: 'pkg', summary: 'S', awarenessAt: '2026-12-25T00:00:00Z',
    deadlines: [{ label: 'Patch', dueAt: '2026-12-27T00:00:00Z', hoursLeft: 24 }],
    exposure: [], fixes: [], gates: [], coverage: [], human: [], ...over,
  };
}
const late = [{ label: 'Patch', dueAt: '2026-12-25T12:00:00Z', hoursLeft: -12 }];
const headline = (page: string) => /<h1>(.*?)<\/h1>/.exec(page)![1];

it('counts an overdue deadline as needing a human, once', () => {
  const unlisted = renderHtml([row('A', { deadlines: late })], now);
  expect(headline(unlisted)).toBe('1 advisory needs a human');
  expect(unlisted).toContain('1 item needs a human');
  const listed = renderHtml([row('A', { deadlines: late, human: ['Patch is overdue; a human decides what to file'] })], now);
  expect(headline(listed)).toBe('1 advisory needs a human');
  expect(listed).toContain('1 item needs a human');
});

it('fills the gauge of a window with no length only once it is reached', () => {
  const at = now.toISOString();
  const page = renderHtml([row('A', { awarenessAt: at, deadlines: [{ label: 'Patch', dueAt: at, hoursLeft: 0 }] })], now);
  expect(page).toContain('<rect width="100" height="1"/>');
});

it('puts overdue and waiting advisories first and folds clear ones without dropping them', () => {
  const page = renderHtml([row('CLEAR'), row('WAIT', { human: ['check'] }), row('LATE', { deadlines: late })], now);
  const at = (id: string) => page.indexOf(`<span class="big">${id}</span>`);
  expect(at('LATE')).toBeLessThan(at('WAIT'));
  expect(at('WAIT')).toBeLessThan(at('CLEAR'));
  expect(page).toContain('<summary>1 clear advisory</summary>');
  expect(page).toContain('<h2>CLEAR (pkg)</h2>');
});

it('says so instead of showing a bare table header, under the shared header', () => {
  const page = renderHtml([row('A')], now);
  for (const line of ['No exposure recorded', 'No fix PR', 'No gate result']) expect(page).toContain(`<p>${line}</p>`);
  expect(page).not.toContain('<th>Fix PR</th>');
  expect(page).toContain('Hour Zero</span><span>Morning Report');
  expect(page).toContain('SIL Open Font License');
});
