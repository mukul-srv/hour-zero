import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { compare, comparisonPlan } from '../src/verification/compare.js';

const roots: string[] = [];
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function pair() {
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
    allowedFiles: ['discount.cjs'], checks: [
      { id: 'small', kind: 'behavior', argv: ['node', '-p', "require('./discount.cjs')(1001)"] },
      { id: 'half', kind: 'repair', baselineExit: 10, argv: ['node', '-e',
        "const value = require('./discount.cjs')(1005); process.exit(value === 100 ? 10 : value === 101 ? 0 : 1)"] },
    ] }));
  const implementation = (method: string) => `module.exports = n => Math.${method}(n / 10);\n`;
  commit(base, 'discount.cjs', implementation('floor'));
  git(root, 'clone', '-q', base, candidate);
  const change = (method: string) => commit(candidate, 'discount.cjs', implementation(method));
  change('round');
  return { base, candidate, change, commit };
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

it.skipIf(!process.env.HZ_TEST_IMAGE)('verifies a repair but blocks a rounding regression in real containers', () => {
  const { base, candidate, change } = pair();
  expect(compare(base, candidate).decision).toBe('VERIFIED');
  change('ceil');
  expect(compare(base, candidate).decision).toBe('REGRESSION');
}, 180_000);
