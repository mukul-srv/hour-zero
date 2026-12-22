import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { analyseRelease, fromImages, importsOf } from '../src/crew/archaeologist.js';
import type { Advisory, LedgerEntry } from '../src/contracts/types.js';
import { buildRows, renderHtml, renderMarkdown } from '../src/report/morning-report.js';
import { git } from '../src/sample/git.js';
import { fixtureSource, gitSource } from '../src/sample/source.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import { tmp } from './helpers.js';

const advisory: Advisory = {
  ...toAdvisory(loadSeed().items[0]!),
  package: { ecosystem: 'npm', name: 'x' },
  affected: [{ introduced: '0', fixed: '2.0.0' }],
};
const DIGEST = `sha256:${'a'.repeat(64)}`;

function repo(files: Record<string, string>): string {
  const dir = tmp();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A', '-f']);
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'c']);
  git(dir, ['tag', 'v1.0.0']);
  return dir;
}

const lock = JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/x': { version: '1.0.0' } } });

describe('static coverage signals', () => {
  it('finds literal imports only, not comments, strings or look-alikes', () => {
    const code = [
      "import a from 'a';",
      "import 'b';",
      "export * from 'c/sub';",
      "const d = require('d'); await import(`e`);",
      "// require('no1')",
      "/* import 'no2' */",
      'const s = "require(\'no3\')"; Array.from(\'no4\'); const re = /[\'"`]/g;',
      "import f from 'f';",
    ].join('\n');
    expect(importsOf(code)).toEqual({ specifiers: ['a', 'b', 'c/sub', 'd', 'e', 'f'], computed: false });
    expect(importsOf("require(name); import('p/' + q)")).toEqual({ specifiers: [], computed: true });
  });

  it('lists FROM images, skipping stages and scratch, and flags missing digests', () => {
    const text = `FROM --platform=linux/amd64 node:22 AS build\r\nfrom build\nFROM scratch\nFROM nginx@${DIGEST}\n`;
    expect(fromImages(text)).toEqual([
      { image: 'node:22', pinned: false },
      { image: `nginx@${DIGEST}`, pinned: true },
    ]);
  });

  it('reads the tag tree and never changes status or fixHint', () => {
    const dir = repo({
      'package-lock.json': lock,
      'src/a.ts': "import y from 'xy';\n",
      'vendor/x/package.json': JSON.stringify({ name: 'x', version: '1.5.0' }),
      'vendor/x/index.js': "require('x/self');\n",
      'vendor/new/package.json': JSON.stringify({ name: 'x', version: '2.0.0' }),
      'node_modules/q/index.js': "require('x');\n",
      'docker/Dockerfile.prod': 'FROM node:22\n',
    });
    const r = analyseRelease(advisory, 'v1.0.0', { source: gitSource(dir) });
    expect(r.status).toBe('exposed');
    expect(r.fixHint?.targetVersion).toBe('2.0.0');
    expect(r.reachability).toMatchObject({ signal: 'not-imported', files: [] });
    expect(r.vendored).toMatchObject({ result: 'found', copies: [{ path: 'vendor/x/package.json', version: '1.5.0' }] });
    expect(r.baseImages?.images).toEqual([{ dockerfile: 'docker/Dockerfile.prod', image: 'node:22', pinned: false }]);

    const imported = repo({ 'package-lock.json': lock, 'src/a.mjs': "export { z } from 'x/deep';\n" });
    expect(analyseRelease(advisory, 'v1.0.0', { source: gitSource(imported) }).reachability).toMatchObject({ signal: 'imported', files: ['src/a.mjs'] });
  });

  it('without a git clone everything is unknown', () => {
    const r = analyseRelease(toAdvisory(loadSeed().items.find((i) => i.deliveredAs === 'CVE-2021-21315')!), 'v1.0.0', { source: fixtureSource() });
    expect([r.reachability?.signal, r.vendored?.result, r.baseImages?.result]).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('the report shows the signals only when the ledger has them', () => {
    const entry = (type: LedgerEntry['type'], payload: LedgerEntry['payload']): LedgerEntry => ({ seq: 0, recordedAt: '2026-12-22T00:00:00.000Z', runId: 'r', actor: 'scribe', type, advisoryId: 'A', payload, prevHash: '', hash: '' });
    const failed = buildRows([entry('awareness', {}), entry('gate', { prRef: 'pr', mergeAllowed: true }), entry('merge', { prRef: 'pr', merged: false })], loadConfig(), new Date(0))[0]!;
    expect(failed.gates[0]?.merged).toBe(false);
    expect(failed.human.join()).toContain('merge not confirmed');
    const render = (extra: object): string => {
      const rows = buildRows([entry('awareness', {}), entry('exposure', { tag: 'v1', status: 'exposed', ...extra })], loadConfig(), new Date('2026-12-22T01:00:00Z'));
      return renderMarkdown(rows, new Date(0)) + renderHtml(rows, new Date(0));
    };
    expect(render({})).not.toContain('Import signal');
    const out = render({ vendored: { result: 'found', copies: [{ path: 'v/<x>/package.json', version: '1.0.0' }] } });
    expect(out).toContain('Import signal');
    expect(out).toContain('v/&lt;x&gt;/package.json@1.0.0');
    expect(out).toContain('1 vendored copy at an affected version');
  });
});
