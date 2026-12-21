import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveBin } from '../src/sample/bin.js';
import { tmp } from './helpers.js';

describe('resolveBin', () => {
  it('finds the first match on PATH and returns an absolute path', () => {
    const a = join(tmp(), 'a');
    const b = join(tmp(), 'b');
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    writeFileSync(join(b, 'tool'), '');
    expect(resolveBin('tool', { PATH: ['relative/dir', a, b].join(process.platform === 'win32' ? ';' : ':') }, 'linux')).toBe(join(b, 'tool'));
  });

  it('uses PATHEXT on Windows', () => {
    const d = join(tmp(), 'w');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'tool.cmd'), '');
    expect(resolveBin('tool', { Path: d, PATHEXT: '.EXE;.CMD' }, 'win32')).toBe(join(d, 'tool.cmd'));
  });

  it('keeps absolute or relative paths, and unknown names', () => {
    expect(resolveBin(process.execPath)).toBe(process.execPath);
    expect(resolveBin('./x')).toBe('./x');
    expect(resolveBin('no-such-tool-xyz', { PATH: tmp() }, 'linux')).toBe('no-such-tool-xyz');
  });
});
