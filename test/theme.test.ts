import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { dashboard } from '../src/platform/dashboard.js';
import { renderHtml } from '../src/report/morning-report.js';
import { uiScript } from '../src/report/theme.js';

// Runs the head script against a stored value and returns the theme it applies before paint.
function boot(getItem: () => string | null): string {
  const root = { dataset: { theme: '' }, classList: { add: () => {} } };
  runInNewContext(uiScript(), {
    document: { documentElement: root }, addEventListener: () => {},
    localStorage: { getItem }, sessionStorage: { getItem: () => null, setItem: () => {} }, location: { pathname: '/' },
  });
  return root.dataset.theme;
}

it('starts light whatever the system prefers and restores only a remembered choice', () => {
  expect(boot(() => null)).toBe('light');
  expect(boot(() => 'dark')).toBe('dark');
  expect(boot(() => 'something else')).toBe('light');
  expect(boot(() => { throw new Error('blocked'); })).toBe('light');
  expect(readFileSync('src/report/ui.css', 'utf8')).not.toContain('prefers-color-scheme');
});

const pages = {
  report: renderHtml([], new Date('2026-12-26T04:00:00Z')),
  dashboard: dashboard({ generatedAt: '2026-12-26T04:00:00Z', assessments: [] }),
};

it.each(Object.entries(pages))('hashes the inline script and style of the %s and hides the button without script', (_name, page) => {
  expect(page).not.toContain('unsafe-inline');
  for (const tag of ['script', 'style']) {
    const source = page.split(`<${tag}>`)[1]!.split(`</${tag}>`)[0]!;
    expect(page).toContain(`${tag}-src 'sha256-${createHash('sha256').update(source).digest('base64')}'`);
  }
  expect(page).toMatch(/<button class="theme"[^>]* hidden>/);
  expect(page).not.toContain('data-theme="');
});

it.each(['index', 'dashboard'])('keeps %s free of inline code and loads the theme before the styles', name => {
  const html = readFileSync(`demo/${name}.html`, 'utf8');
  expect(html).toContain("script-src 'self';");
  expect(html).not.toMatch(/unsafe-inline|<script>|<style|style=/);
  expect(html).toContain('<script src="./ui.js"></script>');
});

it('counts both clicks of a double click and lets only the newest transition clean up', async () => {
  let rootClick = (_: object) => {};
  const root = { addEventListener: (_: string, run: (event: object) => void) => { rootClick = run; }, dataset: { theme: '' }, classes: new Set<string>(), classList: { add: (c: string) => root.classes.add(c), remove: (c: string) => root.classes.delete(c) } };
  const saved: string[] = [];
  const updates: Array<() => void> = [];
  const finish: Array<() => void> = [];
  let ready = () => {};
  let click = () => {};
  const button = { hidden: true, getBoundingClientRect: () => ({ left: 0, right: 10, top: 0, bottom: 10 }), setAttribute: () => {}, addEventListener: (_: string, run: () => void) => { click = run; } };
  runInNewContext(uiScript(), {
    document: {
      documentElement: root, querySelector: () => button, querySelectorAll: () => [],
      startViewTransition: (update: () => void) => { updates.push(update); return { finished: new Promise<void>(done => finish.push(done)) }; },
    },
    addEventListener: (type: string, run: () => void) => { if (type === 'DOMContentLoaded') ready = run; },
    localStorage: { getItem: () => null, setItem: (_: string, value: string) => saved.push(value) },
    sessionStorage: { getItem: () => null, setItem: () => {} }, location: { pathname: '/', hash: '' },
    matchMedia: () => ({ matches: false }),
    // The file name lets coverage credit the sandboxed run to the script.
  }, { filename: pathToFileURL('src/report/ui.js').href });
  ready();
  click();
  // The second click of a double click reaches the root while the transition runs.
  rootClick({ target: root, clientX: 50, clientY: 5 });
  rootClick({ target: root, clientX: 5, clientY: 5 });
  for (const update of updates) update();
  expect(root.dataset.theme).toBe('light');
  expect(saved).toEqual(['dark', 'light']);
  finish[0]!();
  await new Promise(done => setTimeout(done));
  expect(root.classes.has('wiping')).toBe(true);
  finish[1]!();
  await new Promise(done => setTimeout(done));
  expect(root.classes.has('wiping')).toBe(false);
});
