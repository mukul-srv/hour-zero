import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { propose } from '../src/platform/remediation.js';
import type { Finding, Snapshot } from '../src/platform/types.js';

const base: Finding = {
  id: 'example', summary: '', firstSeen: '', ecosystem: 'PyPI', name: 'my-lib', path: 'requirements.txt',
  version: '1.2.3', fixes: ['2.0.0', '1.3.0', '1.2.10', '1.2.4', '1.2.2'],
};
function draft(text: string, fields: Partial<Finding> = {}, files = {}) {
  const finding = { ...base, ...fields };
  const snapshot: Snapshot = { repo: '', ref: '', revision: '', files: { [finding.path]: text, ...files }, warnings: [] };
  return propose(snapshot, finding);
}

const cases: [Finding['ecosystem'], string, string, string][] = [
  ['PyPI', 'requirements.txt', 'my-lib', '# pins\r\nMy_lib == 1.2.3 # prod\r\n'],
  ['Go', 'go.mod', 'host/lib', 'module example\nrequire (\n\thost/lib v1.2.3 // indirect\n)\n'],
  ['Maven', 'pom.xml', 'a:b', '<project><dependencies><dependency>\n<groupId>a</groupId><artifactId>b</artifactId>\n<version>1.2.3</version></dependency></dependencies></project>'],
  ['OCI', 'Dockerfile', 'localhost:5000/lib', 'FROM localhost:5000/lib:1.2.3 AS builder\nRUN true\n'],
  ['npm', 'package.json', '@org/lib', '{"dependencies":{"@org/lib":"1.2.3"},"version":"1.2.3"}'],
];

it.each(cases)('applies and reverses a %s patch and checks the reviewed bytes offline', (ecosystem, path, name, text) => {
  const result = draft(text, { ecosystem, path, name });
  expect(result.status).toBe('review');
  expect(result.target).toBe(ecosystem === 'Go' ? 'v1.2.4' : '1.2.4');
  const cwd = mkdtempSync(join(tmpdir(), 'proposal-'));
  try {
    const file = join(cwd, path);
    writeFileSync(file, text);
    writeFileSync(join(cwd, 'check.cjs'), result.regression!);
    const check = () => spawnSync(process.execPath, ['check.cjs'], { cwd }).status;
    const apply = (...flags: string[]) => spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', ...flags, '-'], { cwd, input: result.patch }).status;
    expect(check()).toBe(1);
    expect(apply()).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(text.replace('1.2.3', '1.2.4'));
    expect(check()).toBe(0);
    expect(apply('-R')).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(text);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

it('handles Go tags and maintenance lines, including 0.x', () => {
  const go = { ecosystem: 'Go' as const, path: 'go.mod', version: 'v0.2.3' };
  expect(draft('require my-lib v0.2.3', { ...go, fixes: ['v0.3.0', 'v0.2.8'] }).target).toBe('v0.2.8');
  expect(draft('require my-lib v0.2.3', { ...go, fixes: ['v0.3.0'] }).status).toBe('blocked');
  expect(draft('my-lib==1.2.3', { fixes: ['1.3.0'] }).target).toBe('1.3.0');
});

it('declines stale, ambiguous, unsafe or incompatible pins', () => {
  for (const text of ['my-lib==1.2.2', 'my-lib>=1.2.3', 'my-lib==1.2.3\nmy_lib<1.3', 'my-lib==1.2.3\nmy_lib==1.2.3', '# my-lib==1.2.3']) {
    expect(draft(text).status).toBe('blocked');
  }
  for (const fields of [{ path: '../requirements.txt' }, { path: 'bad\npath/requirements.txt' },
    { fixes: ['1.2.3', '1.2.4-rc1', '1.2.4\n', '2.1.0', '1.02.4'] }]) {
    expect(draft('my-lib==1.2.3', fields)).not.toHaveProperty('patch');
  }
  expect(draft('FROM lib:1.2.3@sha256:abc', { ecosystem: 'OCI', path: 'Dockerfile', name: 'lib' }).status).toBe('blocked');
});

it('requires lock regeneration and never edits ranges or transitive npm entries', () => {
  const npm = { ecosystem: 'npm' as const, path: 'package.json' };
  const pkg = '{"dependencies":{"my-lib":"1.2.3"}}';
  expect(draft(pkg, npm, { 'package-lock.json': '{}' }).reason).toMatch(/regenerate/i);
  expect(draft('{}', { ...npm, path: 'package-lock.json' }).status).toBe('blocked');
  expect(draft(pkg.replace('1.2.3', '^1.2.3'), npm).status).toBe('blocked');
  expect(draft('{"other":{"my-lib":"1.2.3"}}', npm).status).toBe('blocked');
});
