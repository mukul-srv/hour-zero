import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { backport } from '../src/platform/backport.js';

it('ports an upstream fix to a diverged release, verifies behavior and refuses false positives', () => {
  const repo = mkdtempSync(join(tmpdir(), 'hz-test-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Pilot', '-c', 'user.email=pilot@example.invalid',
    '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (path: string, text: string) => {
    writeFileSync(join(repo, path), text);
    git('add', path);
    git('commit', '-qm', path);
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q', '-b', 'main');
    const common = commit('sum.cjs', 'module.exports = (a,b) => a - b;\n');
    const fix = commit('sum.cjs', 'module.exports = (a,b) => a + b;\n');
    git('switch', '-q', '-c', 'release', common);
    const base = commit('release.txt', 'stable\n');
    const check = join(repo, 'external-check.cjs');
    const run = () => backport(repo, base, fix, check);
    writeFileSync(check, `const sum = require(process.cwd() + '/sum.cjs');
const os = require('node:os');
const fs = require('node:fs');
for (const root of new Set([os.homedir(), os.tmpdir()])) {
  fs.writeFileSync(require('node:path').join(root, 'marker'), 'once', { flag: 'wx' });
}
process.exitCode = sum(2,3) === -1 ? 10 : sum(2,3) === 5 ? 0 : 1;`);
    const before = git('status', '--porcelain');
    const result = run();
    expect(result.patch).toContain('+module.exports = (a,b) => a + b;');
    expect(result.patch).not.toContain('release.txt');
    expect(git('rev-parse', 'HEAD')).toBe(base);
    expect(git('status', '--porcelain')).toBe(before);
    expect(readFileSync(join(repo, 'sum.cjs'), 'utf8')).toContain('a - b');
    const patch = join(repo, 'candidate.patch');
    writeFileSync(patch, result.patch);
    expect(backport(repo, base, { patch }, check).candidate).toBe(result.candidate);
    writeFileSync(check, 'process.exit(0)');
    expect(run).toThrow(/Baseline/);
    writeFileSync(check, 'process.exit(10)');
    expect(run).toThrow(/Candidate/);
    writeFileSync(check, `require('node:fs').writeFileSync('junk','');process.exit(10)`);
    expect(run).toThrow(/changed the checkout/);
    const conflict = commit('sum.cjs', 'module.exports = () => 42;\n');
    expect(() => backport(repo, conflict, fix, check)).toThrow(/cherry-pick/);
    expect(() => backport(repo, base, 'main', check)).toThrow(/full commit/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
