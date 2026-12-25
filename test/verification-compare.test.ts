import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as runner from '../src/verification/runner.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { saveEvidence } from '../src/verification/evidence.js';
import { compare, comparisonPlan } from '../src/verification/compare.js';

const roots: string[] = [];
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function pair(dependency?: { path: string; name: string; from: string; to: string }) {
  const root = mkdtempSync(join(tmpdir(), 'hz-verify-'));
  roots.push(root);
  const base = join(root, 'base');
  const candidate = join(root, 'candidate');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c',
    'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd });
  function commit(dir: string, file: string, text: string) {
    writeFileSync(join(dir, file), text);
    git(dir, 'add', file);
    git(dir, 'commit', '-qm', 'fixture');
  }
  git(root, 'init', '-q', base);
  commit(base, '.hourzero.json', JSON.stringify({ version: 1, image: process.env.HZ_TEST_IMAGE ?? 'unused',
    dependency, allowedFiles: ['discount.cjs', 'go.mod'], checks: [
      { id: 'small', kind: 'behavior', argv: ['node', '-p', "require('./discount.cjs')(1001)"] },
      { id: 'half', kind: 'repair', baselineExit: 10, argv: ['node', '-e',
        "const value = require('./discount.cjs')(1005); process.exit(value === 100 ? 10 : value === 101 ? 0 : 1)"] },
    ] }));
  const implementation = (method: string) => `module.exports = n => Math.${method}(n / 10);\n`;
  commit(base, 'discount.cjs', implementation('floor'));
  commit(base, 'go.mod', 'module example.org/shop\nrequire example.org/discount v1.0.0\n');
  git(root, 'clone', '-q', base, candidate);
  const change = (method: string) => commit(candidate, 'discount.cjs', implementation(method));
  change('round');
  return { base, candidate, change, commit, root, git };
}

it('binds evidence to clean revisions and refuses changes outside the reviewed scope', () => {
  const { base, candidate, commit } = pair();
  expect(comparisonPlan(base, candidate).evidence.changed).toEqual(['discount.cjs']);
  expect(() => comparisonPlan(base, base)).toThrow(/No change/);
  writeFileSync(join(candidate, 'untracked'), 'x');
  expect(() => comparisonPlan(base, candidate)).toThrow(/clean/);
  rmSync(join(candidate, 'untracked'));
  commit(candidate, '.hourzero.json', '{}');
  expect(() => comparisonPlan(base, candidate)).toThrow(/scope/);
});

it('uses committed policy, pins and runner inputs despite assume-unchanged edits', () => {
  const dep = { path: 'go.mod', name: 'example.org/discount', from: 'v1.0.0', to: 'v1.0.1' };
  const { base, candidate, commit, git } = pair(dep);
  commit(candidate, dep.path, `module example.org/shop\nrequire ${dep.name} ${dep.to}\n`);
  for (const dir of [base, candidate]) {
    for (const file of ['.hourzero.json', dep.path, 'discount.cjs']) {
      git(dir, 'update-index', '--assume-unchanged', file);
      writeFileSync(join(dir, file), 'not committed');
    }
  }
  const staged: string[] = [];
  const spy = vi.spyOn(runner, 'createRunner').mockImplementation((left, right) => {
    staged.push(left, right);
    for (const [index, dir] of staged.entries()) {
      for (const file of ['.hourzero.json', dep.path, 'discount.cjs']) {
        expect(readFileSync(join(dir, file))).toEqual(git(index ? candidate : base, 'show', `HEAD:${file}`));
      }
    }
    throw new Error('runner reached');
  });
  try {
    expect(() => compare(base, candidate)).toThrow('runner reached');
    expect(staged.some(dir => existsSync(dir))).toBe(false);
  } finally { spy.mockRestore(); }
});

it('requires the reviewed dependency transition, not just an allowed filename', () => {
  const dep = { path: 'go.mod', name: 'example.org/discount', from: 'v1.0.0', to: 'v1.0.1' };
  const { base, candidate, commit } = pair(dep);
  expect(() => comparisonPlan(base, candidate)).toThrow(/transition/);
  commit(candidate, dep.path, `module example.org/shop\nrequire ${dep.name} v1.0.2\n`);
  expect(() => comparisonPlan(base, candidate)).toThrow(/ambiguous/);
  commit(candidate, dep.path, `module example.org/shop\nrequire ${dep.name} ${dep.to}\n`);
  expect(comparisonPlan(base, candidate).evidence.dependency).toEqual(dep);
});

it.skipIf(!process.env.HZ_TEST_IMAGE)('verifies a repair but blocks a rounding regression in real containers', () => {
  const { base, candidate, change, root } = pair();
  const report = compare(base, candidate);
  expect(report.decision).toBe('VERIFIED');
  const out = join(root, 'evidence');
  saveEvidence(out, report);
  expect(verifyLedger(join(out, 'verification.jsonl')).ok).toBe(true);
  expect(() => saveEvidence(out, report)).toThrow(/EEXIST/);
  change('ceil');
  expect(compare(base, candidate).decision).toBe('REGRESSION');
}, 180_000);
