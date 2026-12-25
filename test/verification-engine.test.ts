import { describe, expect, it, vi } from 'vitest';
import { verify, type Check } from '../src/verification/engine.js';

const setup: Check = { id: 'install', kind: 'setup', argv: ['install'] };
const behavior: Check = { id: 'read', kind: 'behavior', argv: ['read'], cwd: 'app', timeoutMs: 800 };
const repair: Check = { id: 'fix', kind: 'repair', argv: ['probe'], baselineExit: 3, expectedStdout: 'fixed' };
const plan = [behavior, repair];
function passing(side: 'baseline' | 'candidate', check: Check) {
  if (check.kind !== 'repair') return { exit: 0, stdout: 'ok' };
  return side === 'baseline' ? { exit: 3, stdout: 'broken' } : { exit: 0, stdout: 'fixed' };
}

describe('verify', () => {
  it('runs setup once per side, repeats probes and preserves the input contract', () => {
    const run = vi.fn(passing);
    const report = verify([setup, ...plan], run);
    expect(report.decision).toBe('VERIFIED');
    expect(run.mock.calls).toEqual(['baseline', 'candidate'].flatMap(side =>
      [setup, behavior, behavior, repair, repair].map(check => [side, check])));
    expect(report.evidence.map(e => e.attempts.length)).toEqual([1, 2, 2, 1, 2, 2]);
  });

  it('does not trust runner mutations or expose arbitrary strings', () => {
    const secret = 'secret-value';
    const input = { ...behavior, id: secret, argv: [secret], expectedStdout: secret };
    const report = verify([input, repair], (side, check) => {
      if (check.kind === 'repair') return passing(side, check);
      const stdout = check.argv[0]!;
      check.argv.length = 0;
      return { exit: 0, stdout };
    });
    expect(report.decision).toBe('VERIFIED');
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(input.argv).toEqual([secret]);
  });

  it('rejects incomplete and malformed plans before any callbacks', () => {
    const run = vi.fn(passing);
    const sparse = Array(2);
    sparse[0] = 'read';
    for (const invalid of [null, {}, [], [repair], [...plan, setup], [...plan, behavior], [...plan, null],
      ...[{ argv: [] }, { argv: sparse }, { argv: [''] }, { argv: ['a\0'] }, { argv: [1] },
        { id: ' ' }, { kind: 'shell' }, { shell: true }, { timeoutMs: -1 }, { timeoutMs: Infinity },
        { timeoutMs: 0.1 }, { expectedStdout: false }, { cwd: 'C:\\app' }, { cwd: '/tmp' },
        { cwd: 'app/../x' }, { cwd: '..\\x' }, { baselineExit: 1 }].map(patch => [{ ...behavior, ...patch }, repair]),
      ...[0, -1, 256, undefined, 1.5, '3'].map(baselineExit => [behavior, { ...repair, baselineExit }]),
    ]) expect(verify(invalid as Check[], run).decision).toBe('UNSUPPORTED');
    expect(verify([behavior], run).decision).toBe('REVIEW_REQUIRED');
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['baseline', 'setup', 1, 'ok', 'INCONCLUSIVE'],
    ['candidate', 'setup', 1, 'ok', 'INCONCLUSIVE'],
    ['baseline', 'behavior', 1, 'ok', 'INCONCLUSIVE'],
    ['baseline', 'repair', 0, 'fixed', 'INCONCLUSIVE'],
    ['baseline', 'repair', 2, 'broken', 'INCONCLUSIVE'],
    ['candidate', 'behavior', 0, 'ok\n', 'REGRESSION'],
    ['candidate', 'behavior', 1, 'ok', 'REGRESSION'],
    ['candidate', 'repair', 3, 'fixed', 'INEFFECTIVE'],
    ['candidate', 'repair', 0, 'wrong', 'INEFFECTIVE'],
  ] as const)('%s %s exit %i stdout %s => %s', (target, kind, exit, stdout, expected) => {
    const report = verify([setup, ...plan], (side, check) =>
      side === target && check.kind === kind ? { exit, stdout } : passing(side, check));
    expect(report.decision).toBe(expected);
  });

  it('requires even empty expected stdout, and prioritizes regression over failed repair', () => {
    expect(verify([{ ...behavior, expectedStdout: '' }, repair], passing).decision).toBe('INCONCLUSIVE');
    expect(verify([repair, behavior], (side, check) => side === 'candidate'
      ? { exit: 1, stdout: '' } : passing(side, check)).decision).toBe('REGRESSION');
  });

  it('fails closed on unstable output or exit on either side', () => {
    for (const target of ['candidate', 'baseline']) {
      for (const change of [{ exit: 1 }, { stdout: 'different' }]) {
        let calls = 0;
        expect(verify(plan, (side, check) => ({ ...passing(side, check),
          ...(side === target && ++calls === 2 ? change : {}) })).decision).toBe('INCONCLUSIVE');
      }
    }
  });

  it('records timeout without runner diagnostics and rejects malformed observations', () => {
    for (const result of [null, { exit: null, stdout: '' }, { exit: -1, stdout: '' },
      { exit: 0 }, { exit: 0, stdout: '', error: 'secret' }]) {
      const report = verify(plan, () => result as ReturnType<typeof passing>);
      expect(report.decision).toBe('INCONCLUSIVE');
      expect(JSON.stringify(report)).not.toContain('secret');
    }
    const report = verify(plan, () => ({ exit: null, stdout: 'secret', error: 'ETIMEDOUT secret' }));
    expect(report.evidence[0]?.attempts).toEqual([{ failure: 'timeout' }]);
    expect(verify(plan, () => { throw Error('secret'); }).decision).toBe('INCONCLUSIVE');
  });
});
