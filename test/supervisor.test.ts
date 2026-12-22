import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { supervise } from '../src/supervisor.js';
import { tmp } from './helpers.js';

const opts = (dir: string, script: string, extra = {}) => ({
  runDir: join(dir, 'run'),
  runId: 'r',
  runsDir: dir,
  command: { bin: process.execPath, args: [script] },
  restartDelayMs: 10,
  ...extra,
});

describe('supervisor', () => {
  it('restarts a crashed crew until it exits 0, and logs each start', async () => {
    const dir = tmp();
    const flag = join(dir, 'flag').replace(/\\/g, '/');
    const script = join(dir, 'crew.cjs');
    writeFileSync(script, `const fs = require('fs'); if (!fs.existsSync('${flag}')) { fs.writeFileSync('${flag}', '1'); process.exit(137); }`);
    expect(await supervise(opts(dir, script))).toBe(0);
    const log = readFileSync(join(dir, 'run', 'supervisor.log'), 'utf8');
    expect(log.match(/start crew/g)).toHaveLength(2);
    expect(log).toMatch(/code=137/);
    expect(existsSync(join(dir, 'run', 'console.log'))).toBe(true);
  });

  it('gives up after repeated quick failures', async () => {
    const dir = tmp();
    const script = join(dir, 'bad.cjs');
    writeFileSync(script, 'process.exit(1);');
    expect(await supervise(opts(dir, script, { maxQuickFailures: 3 }))).toBe(1);
    expect(readFileSync(join(dir, 'run', 'supervisor.log'), 'utf8')).toMatch(/giving up/);
  });
});
