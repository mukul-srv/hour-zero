import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { remediate } from '../src/verification/remediate.js';
import * as sandbox from '../src/verification/runner.js';

const image = 'node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400';
const request = { ecosystem: 'npm', dependency: 'is-number', target: '7.0.0', image };
const roots: string[] = [];
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'native-test-'));
  roots.push(root);
  for (const [path, value] of Object.entries(files)) writeFileSync(join(root, path), value);
  return root;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('rejects extra commands, ranges and unpinned images', () => {
  const root = fixture({ 'package.json': '{}', 'package-lock.json': '{}' });
  for (const invalid of [{ argv: ['sh'] }, { target: '^1.0.0' }, { image: 'node' }]) {
    expect(() => remediate(root, { ...request, ...invalid })).toThrow();
  }
});

function mockRunner(respond: (argv: string[]) => string) {
  const close = vi.fn();
  vi.spyOn(sandbox, 'createRunner').mockReturnValue(Object.assign(
    (_side: string, { argv }: { argv: string[] }) => ({ exit: 0, stdout: respond(argv) }), { close }));
  return close;
}

it('checks normalized Python names and rejects stale compiled pins', () => {
  const root = fixture({ 'requirements.in': 'a_b==1.0.0', 'requirements.txt': 'a-b==1.0.0' });
  const close = mockRunner(args => args[1] === 'requirements.txt' ? 'a-b==1.0.0' : 'a_b==7.0.0');
  expect(() => remediate(root, { ...request, ecosystem: 'python', dependency: 'a-b' })).toThrow(/direct dependency/);
  expect(close).toHaveBeenCalledOnce();
});

it('returns both Python pins only when the compiler resolves the exact target', () => {
  const root = fixture({ 'requirements.in': 'a_b==1.0.0', 'requirements.txt': 'a-b==1.0.0' });
  mockRunner(args => args[1] === 'requirements.txt' ? 'a-b==7.0.0' : 'a_b==7.0.0');
  const result = remediate(root, { ...request, ecosystem: 'python', dependency: 'a-b' });
  expect(result.changes.map(c => c.after)).toEqual(['a_b==7.0.0', 'a-b==7.0.0']);
});

it('checks direct Go module identity and both checksums', () => {
  const root = fixture({ 'go.mod': 'module app', 'go.sum': '' });
  const dependency = 'example.org/mod';
  let version = 'v1.0.0';
  mockRunner(args => {
    if (args.includes('list')) return JSON.stringify({ Path: dependency, Version: version });
    if (args.includes('download')) return JSON.stringify({ Path: dependency, Version: version, Sum: 'h1:a', GoModSum: 'h1:b' });
    if (args.includes('-json')) return JSON.stringify({ Require: [{ Path: dependency, Version: version }] });
    if (args.includes('edit')) version = 'v1.1.0';
    return args[1] === 'go.sum' ? `${dependency} ${version} h1:a\n${dependency} ${version}/go.mod h1:b` : `require ${dependency} ${version}`;
  });
  expect(remediate(root, { ...request, ecosystem: 'go', dependency, target: 'v1.1.0' }).changes).toHaveLength(2);
});

it.runIf(process.env.REMEDIATION_DOCKER === '1')('regenerates a real npm lock offline without running scripts or editing the checkout', () => {
  const dependencies = { 'is-number': '^7.0.0' };
  const manifest = JSON.stringify({ name: 'demo', version: '1.0.0', dependencies, scripts: { postinstall: 'exit 42' } });
  const lock = JSON.stringify({ name: 'demo', version: '1.0.0', lockfileVersion: 3, packages: {
    '': { name: 'demo', version: '1.0.0', dependencies },
    'node_modules/is-number': { version: '7.0.0', resolved: 'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz' },
  } });
  const root = fixture({ 'package.json': manifest, 'package-lock.json': lock, '.npmrc': 'package-lock=false' });
  const result = remediate(root, request);
  expect(result.status).toBe('review-only');
  expect(result.changes.map(c => c.path)).toEqual(['package.json', 'package-lock.json']);
  expect(JSON.parse(result.changes[1]!.after).packages[''].dependencies['is-number']).toBe('7.0.0');
  expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(manifest);
  expect(readFileSync(join(root, 'package-lock.json'), 'utf8')).toBe(lock);
}, 120_000);
