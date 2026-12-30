import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// A classic browser script: importing it sets globalThis.hzScan without starting the page.
const script = '../demo/scan.js';
await import(script);
const hz = (globalThis as unknown as { hzScan: Record<string, (...args: unknown[]) => any> }).hzScan; // eslint-disable-line @typescript-eslint/no-explicit-any

const parse = (data: unknown) => hz.parseInput!(JSON.stringify(data));
const npm = 'https://registry.npmjs.org/x.tgz';
const names = (list: { name: string }[]) => list.map(p => p.name).sort();

it('reads v3 lockfiles with direct and transitive, and never sends local or private sources', () => {
  const { packages, skipped } = parse({ lockfileVersion: 3, packages: {
    '': { dependencies: { a: '^1', priv: '1', g: 'github:o/r' }, workspaces: ['w'] },
    w: { name: 'ws', version: '1.0.0', dependencies: { b: '2' } },
    'node_modules/ws': { resolved: 'w', link: true },
    'node_modules/a': { version: '1.0.0', resolved: npm },
    'node_modules/a/node_modules/c': { version: '3.0.0-rc.1' },
    'w/node_modules/b': { version: '2.0.0', resolved: npm },
    'node_modules/priv': { version: '1.0.0', resolved: 'https://npm.corp.example/priv.tgz' },
    'node_modules/g': { version: '1.0.0', resolved: 'git+ssh://git@github.com/o/r.git#abc' },
    'node_modules/f': { version: '1.0.0', resolved: 'file:../f.tgz' },
  } });
  expect(packages.map((p: { name: string; relation: string }) => `${p.name} ${p.relation}`)).toEqual(['a direct', 'c transitive', 'b direct']);
  expect(names(skipped)).toEqual(['f', 'g', 'priv', 'ws']);
});

it('reads v1 and v2 lockfiles and only exact versions from package.json', () => {
  const v1 = parse({ lockfileVersion: 1, dependencies: {
    a: { version: '1.0.0', resolved: npm, dependencies: { b: { version: '2.0.0' } } },
    alias: { version: 'npm:real@4.0.0' },
    local: { version: 'file:../local' },
    repo: { version: 'git+https://github.com/o/r.git#abc' },
  } });
  expect(names(v1.packages)).toEqual(['a', 'b', 'real']);
  expect(names(v1.skipped)).toEqual(['local', 'repo']);
  expect(names(parse({ lockfileVersion: 2, packages: { '': {}, 'node_modules/x': { version: '1.0.0' } }, dependencies: { y: {} } }).packages)).toEqual(['x']);
  const manifest = parse({ dependencies: { a: '1.2.3', b: '^1.0.0', c: 'workspace:*', d: 'o/r', e: '=2.0.0' }, devDependencies: { f: 'latest' } });
  expect(manifest.kind).toBe('manifest');
  expect(names(manifest.packages)).toEqual(['a', 'e']);
  expect(names(manifest.skipped)).toEqual(['b', 'c', 'd', 'f']);
  expect(() => hz.parseInput!('nope')).toThrow('not valid JSON');
  expect(() => parse({ name: 'empty' })).toThrow('No dependencies');
  expect(parse(JSON.parse(readFileSync('demo/example-lock.json', 'utf8'))).packages).toHaveLength(3);
});

const advisory = (...ranges: object[][]) => ({ affected: [{ package: { ecosystem: 'npm', name: 'p' }, ranges: ranges.map(events => ({ type: 'SEMVER', events })) }] });

it('picks the lowest fix that applies to the installed version', () => {
  const two = advisory([{ introduced: '0' }, { fixed: '1.5.0' }], [{ introduced: '2.0.0' }, { fixed: '2.3.1' }]);
  const fix = (version: string, record: object = two) => hz.fixFor!(record, 'p', version);
  expect(fix('1.0.0')).toBe('1.5.0');
  expect(fix('2.1.0')).toBe('2.3.1');
  expect(fix('1.7.0')).toBeUndefined();
  expect(fix('1.0.0', advisory([{ introduced: '0' }, { fixed: '1.2.0' }, { introduced: '1.0.0' }]))).toBe('1.2.0');
  expect(fix('1.0.0', advisory([{ introduced: '0' }, { fixed: '1.2.0' }], [{ introduced: '1.1.0' }, { fixed: '1.4.0' }]))).toBe('1.4.0');
  expect(fix('3.0.0', advisory([{ introduced: '0' }]))).toBeNull();
  expect(fix('1.0.0', advisory([{ introduced: '0' }, { last_affected: '1.0.0' }]))).toBeNull();
  const pre = advisory([{ introduced: '2.0.0-alpha' }, { fixed: '2.0.0-rc.2' }]);
  expect(fix('2.0.0-rc.1', pre)).toBe('2.0.0-rc.2');
  expect(fix('2.0.0', pre)).toBeUndefined();
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.10'];
  expect([...order].reverse().sort((a, b) => hz.compare!(a, b) as unknown as number)).toEqual(order);
});

const reply = (body: unknown, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) });
const packages = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, version: '1.0.0', relation: '' }));

it('chunks, follows page tokens and reports a partial failure as incomplete', async () => {
  const sizes: number[] = [];
  const result = await hz.scan!(packages(1001), (url: string, init: { body?: string }) => {
    if (!url.endsWith('querybatch')) return reply({}, false);
    const { queries } = JSON.parse(init.body!);
    sizes.push(queries.length);
    if (queries.length === 1 && queries[0].package.name === 'p1000') return reply({}, false);
    return reply({ results: queries.map((q: { package: { name: string }; page_token?: string }) =>
      q.package.name !== 'p0' ? {} : q.page_token ? { vulns: [{ id: 'B-2' }] } : { vulns: [{ id: 'A-1' }], next_page_token: 't' }) });
  });
  expect(sizes).toEqual([1000, 1, 1]);
  expect(result).toMatchObject({ unchecked: 1, failedDetails: 2, total: 1001 });
  expect(result.affected[0].advisories).toHaveLength(2);
  expect(hz.headline!(result)).toMatch(/^Scan incomplete.*not an all clear/);
  const down = await hz.scan!(packages(2), () => Promise.reject(new Error('offline')));
  expect(hz.headline!(down)).toContain('Scan incomplete');
  expect(hz.headline!(down)).not.toContain('No known');
});

it('puts untrusted advisory text in textContent, escapes it in Markdown and links only to osv.dev', async () => {
  const hostile = '<img src=x onerror=alert(1)> [click](javascript:alert(1))\n# heading';
  const result = await hz.scan!(packages(1), (url: string) => reply(url.endsWith('querybatch')
    ? { results: [{ vulns: [{ id: 'GHSA-x' }] }] }
    : { id: 'GHSA-x', summary: hostile, references: [{ url: 'javascript:alert(1)' }] }));
  const markdown = hz.report!(result, { skipped: [{ name: '<b>', reason: 'r' }], kind: 'lock' }) as unknown as string;
  expect(markdown).not.toMatch(/(?<!\\)(?:<img|<b>|\[click)|^# heading/m);

  interface Fake { tag: string; children: Fake[]; [key: string]: unknown }
  const all: Fake[] = [];
  const make = (tag: string) => {
    const el: Fake = { tag, children: [], dataset: {}, append: (...added: Fake[]) => { el.children.push(...added); }, setAttribute: () => {} };
    all.push(el);
    return el;
  };
  Object.assign(globalThis, { document: { createElement: make } });
  try {
    hz.render!({ replaceChildren: () => {} }, result, { skipped: [], kind: 'lock' });
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
  }
  expect(all.some(el => el.textContent === hostile)).toBe(true);
  expect(all.filter(el => el.tag === 'a').map(el => el.href)).toEqual(['https://osv.dev/vulnerability/GHSA-x']);
  expect(readFileSync('demo/scan.js', 'utf8')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
});

it('publishes every scanner file, allows only OSV and states real run numbers', () => {
  const html = readFileSync('demo/dashboard.html', 'utf8');
  expect(html).toContain("connect-src 'self' https://api.osv.dev;");
  const workflow = readFileSync('.github/workflows/monitor.yml', 'utf8');
  for (const file of ['index.html', 'dashboard.html', 'landing.css', 'landing.js', 'scan.js', 'example-lock.json']) expect(workflow).toContain(` ${file} `);
  const ledger = readFileSync('runs/unattended-2/ledger.jsonl', 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const of = (type: string) => ledger.filter(entry => entry.type === type);
  expect([ledger.length, of('awareness').length, of('exposure').length, of('gate').length, of('merge').length]).toEqual([103, 9, 27, 5, 4]);
});
