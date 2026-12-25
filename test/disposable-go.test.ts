import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inventory } from '../src/platform/inventory.js';
import { propose } from '../src/platform/remediation.js';

const go = spawnSync('go', ['version']);

it.skipIf(go.error?.message.includes('ENOENT'))('checks a Go invoice CLI against compatible and regressing dependency updates', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'hz-invoice-'));
  try {
    cpSync('fixtures/invoice', cwd, { recursive: true });
    const manifest = () => readFileSync(join(cwd, 'go.mod'), 'utf8');
    const files = { 'go.mod': manifest() };
    const [component] = inventory(files).components;
    expect(component).toMatchObject({ name: 'example.org/discount', version: 'v1.0.0' });
    const invoice = (subtotal = '1005') => execFileSync('go', ['run', '.', subtotal, '10'], {
      cwd, encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, GOWORK: join(cwd, 'go.work'), GOPROXY: 'off', GOTOOLCHAIN: 'local', CGO_ENABLED: '0' },
    }).trim();
    // 10% of 1005 cents rounds up to a 101-cent discount.
    expect(invoice()).toBe('due=905');
    expect(invoice('1001')).toBe('due=901');
    for (const [version, expected] of [['1.0.1', 'due=901'], ['1.0.2', 'due=900']] as const) {
      const result = propose({ files, ref: '', revision: '', repo: cwd, warnings: [] }, {
        ...component!, id: 'rounding', summary: 'Round half cents up', firstSeen: '', fixes: [version],
      });
      expect(result.status).toBe('review');
      const apply = (...flags: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', ...flags, '-'], { cwd, input: result.patch });
      apply();
      expect(invoice()).toBe('due=904');
      // Both fix the reported case, but 1.0.2 rounds even a tenth of a cent up.
      expect(invoice('1001')).toBe(expected);
      apply('--reverse');
      expect(manifest()).toBe(files['go.mod']);
      expect(invoice()).toBe('due=905');
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 120_000);
