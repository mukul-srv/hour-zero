import { createHash } from 'node:crypto';

export type Check = {
  id: string;
  kind: 'setup' | 'behavior' | 'repair';
  argv: string[];
  cwd?: string;
  timeoutMs?: number;
  expectedStdout?: string;
  baselineExit?: number;
};

type Side = 'baseline' | 'candidate';
type Run = (side: Side, check: Check) => { exit: number | null; stdout: string; error?: string };
type Decision = 'VERIFIED' | 'REGRESSION' | 'INEFFECTIVE' | 'INCONCLUSIVE' | 'REVIEW_REQUIRED' | 'UNSUPPORTED';
type Observation = { exit: number; stdoutSha256: string } | { failure: 'timeout' | 'runner' };
type Evidence = { index: number; kind: Check['kind']; side: Side; attempts: Observation[] };
type Report = { decision: Decision; evidence: Evidence[] };

const fields = new Set(['id', 'kind', 'argv', 'cwd', 'timeoutMs', 'expectedStdout', 'baselineExit']);

function valid(check: Check): boolean {
  if (!check || Object.getPrototypeOf(check) !== Object.prototype ||
      Object.keys(check).some(key => !fields.has(key))) return false;
  const { id, kind, argv, cwd, timeoutMs, expectedStdout, baselineExit } = check;
  return typeof id === 'string' && id.trim().length > 0 && id === id.trim() &&
    ['setup', 'behavior', 'repair'].includes(kind) &&
    Array.isArray(argv) && [...argv].every(arg => typeof arg === 'string' && !arg.includes('\0')) &&
    !!argv[0]?.trim() &&
    (!('cwd' in check) || (typeof cwd === 'string' && !!cwd.trim() &&
      !/^[\\/]/.test(cwd) && !/[:\0]/.test(cwd) && !cwd.split(/[\\/]/).includes('..'))) &&
    (!('timeoutMs' in check) || (typeof timeoutMs === 'number' && Number.isInteger(timeoutMs) &&
      timeoutMs > 0 && timeoutMs <= 2_147_483_647)) &&
    (!('expectedStdout' in check) || typeof expectedStdout === 'string') &&
    (kind === 'repair' ? typeof baselineExit === 'number' && Number.isInteger(baselineExit) &&
      baselineExit > 0 && baselineExit <= 255 : !('baselineExit' in check));
}

function digest(stdout: string): string {
  return createHash('sha256').update(stdout).digest('hex');
}

// The runner owns execution and deadlines. Never include command, ID, output or error text in reports.
function observe(run: Run, side: Side, check: Check): Observation {
  try {
    const { exit, stdout, error } = run(side, structuredClone(check));
    if (error !== undefined || typeof exit !== 'number' || !Number.isInteger(exit) ||
        exit < 0 || exit > 255 || typeof stdout !== 'string') {
      return { failure: typeof error === 'string' && /timeout|timed out|ETIMEDOUT/i.test(error) ? 'timeout' : 'runner' };
    }
    return { exit, stdoutSha256: digest(stdout) };
  } catch {
    return { failure: 'runner' };
  }
}

export function verify(checks: Check[], run: Run): Report {
  const evidence: Evidence[] = [];
  const report = (decision: Decision): Report => ({ decision, evidence });
  try {
    checks = structuredClone(checks);
    if (!Array.isArray(checks) || ![...checks].every(valid) ||
        new Set(checks.map(c => c.id)).size !== checks.length || typeof run !== 'function' ||
        checks.findLastIndex(c => c.kind === 'setup') > checks.findIndex(c => c.kind !== 'setup') ||
        !checks.some(c => c.kind === 'behavior')) return report('UNSUPPORTED');
  } catch {
    return report('UNSUPPORTED');
  }
  if (!checks.some(c => c.kind === 'repair')) return report('REVIEW_REQUIRED');

  const baseline = new Map<number, string>();
  let decision: Decision = 'VERIFIED';
  for (const side of ['baseline', 'candidate'] as const) {
    for (const [index, check] of checks.entries()) {
      const { kind, expectedStdout } = check;
      const first = observe(run, side, check);
      const attempts = [first];
      evidence.push({ index, kind, side, attempts });
      if ('failure' in first) return report('INCONCLUSIVE');
      if (kind !== 'setup') {
        const repeat = observe(run, side, check);
        attempts.push(repeat);
        if ('failure' in repeat || repeat.exit !== first.exit || repeat.stdoutSha256 !== first.stdoutSha256) {
          return report('INCONCLUSIVE');
        }
      }
      const matches = expectedStdout === undefined || first.stdoutSha256 === digest(expectedStdout);
      if (kind === 'setup') {
        if (first.exit !== 0 || !matches) return report('INCONCLUSIVE');
      } else if (side === 'baseline') {
        if (kind === 'repair' ? first.exit !== check.baselineExit : first.exit !== 0 || !matches) {
          return report('INCONCLUSIVE');
        }
        baseline.set(index, first.stdoutSha256);
      } else if (kind === 'behavior') {
        if (first.exit !== 0 || first.stdoutSha256 !== baseline.get(index)) decision = 'REGRESSION';
      } else if (decision !== 'REGRESSION' && (first.exit !== 0 || !matches)) {
        decision = 'INEFFECTIVE';
      }
    }
  }
  return report(decision);
}
