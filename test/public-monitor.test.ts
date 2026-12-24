import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inventory } from '../src/platform/inventory.js';

it('publishes only verified aggregate data and keeps advisory matches red', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hz-monitor-'));
  const input = join(dir, 'scan.json');
  const output = join(dir, 'outputs');
  const { components } = inventory({ 'package-lock.json': readFileSync('package-lock.json', 'utf8') });
  const packages = components.map(({ name, version, ecosystem }) => ({
    package: { name, version, ecosystem }, vulnerabilities: [] as { id: string; summary: string }[],
  }));
  const run = (status: string) => {
    writeFileSync(input, JSON.stringify({ results: [{ packages }] }));
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/monitor-main.mjs', input, status], {
      env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_RUN_ID: '1234' }, timeout: 15000,
    });
    const line = readFileSync(output, 'utf8').trim();
    return { code: result.status, metrics: line && JSON.parse(line.slice('metrics='.length)) };
  };
  try {
    const expected = { components: packages.length, matches: 0, checkedAt: expect.any(String),
      url: 'https://github.com/mukul-srv/hour-zero/actions/runs/1234' };
    expect(run('0')).toEqual({ code: 0, metrics: expected });
    packages[0]!.vulnerabilities.push({ id: 'TEST-1', summary: 'Private details' });
    expect(run('1')).toEqual({ code: 1, metrics: { ...expected, matches: 1 } });
    expect(run('0')).toEqual({ code: 1, metrics: '' });
    packages.pop();
    expect(run('1')).toEqual({ code: 1, metrics: '' });
    expect(run('2')).toEqual({ code: 1, metrics: '' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
