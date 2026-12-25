// Run with Node >=22.18 and the two images already cached. No package install needed.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from '../src/verification/engine.ts';
import { performance } from 'node:perf_hooks';
import { createRunner } from '../src/verification/runner.ts';

const node = 'node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400';
const debian = 'postgres@sha256:223efeb196329b55b3b9a13db144956411dbc18e727e59f681c3e0aede6475cf';
const npmBin = 'node /usr/local/lib/node_modules/npm/node_modules';
// Project, preserved operation, broken operation, invalid invocation, corrected operation,
// exact corrected stdout, baseline failure status. Only these fixed scripts run, inside Docker.
const suites = new Map([
  [node, [
    ['node', 'node -p 2+3', 'node -p 2-3', 'node -p unknownName', 'node -p 7+1', '8\n', 1],
    ['npm', 'npm pkg get name', 'npm pkg get version', 'npm pkg get --prefix /missing name', 'npm pkg get private', 'true\n', 254],
    ['yarn', 'yarn config get registry', 'yarn config get offline', 'yarn run missing', 'yarn config get offline', 'undefined\n', 1],
    ['semver', `${npmBin}/semver/bin/semver.js -i minor 1.0.0`, `${npmBin}/semver/bin/semver.js -i major 1.0.0`, `${npmBin}/semver/bin/semver.js bad`, `${npmBin}/semver/bin/semver.js v2.0.1`, '2.0.1\n', 1],
    ['which', `${npmBin}/which/bin/which.js node`, `${npmBin}/which/bin/which.js npm`, `${npmBin}/which/bin/which.js missing`, `${npmBin}/which/bin/which.js sh`, '/bin/sh\n', 1],
  ]],
  [debian, [
    ['perl', `perl -e 'print 3*4'`, `perl -e 'print 3+4'`, 'perl -e "("', `perl -e 'print 2**3'`, '8', 255],
    ['mawk', `awk 'BEGIN{print 3*4}'`, `awk 'BEGIN{print 3+4}'`, `awk '{'`, `awk 'BEGIN{print toupper("hi")}'`, 'HI\n', 2],
    ['sed', 'sed s/a/x/ data', 'sed s/a/y/ data', 'sed s/a/ data', 'sed s/b/z/ data', 'az\n', 1],
    ['grep', 'grep -o a data', 'grep -o b data', 'grep z data', 'grep ab data', 'ab\n', 1],
    ['coreutils', 'cut -c1 data', 'cut -c2 data', 'cut -c0 data', 'cut -c1-2 data', 'ab\n', 1],
    ['findutils', 'find data -print', 'find data -type d', 'find missing', 'find data -type f', 'data\n', 1],
    ['diffutils', 'diff -s data data', 'diff data data', 'diff data other', 'diff data data', '', 1],
    ['tar', 'tar cf - data | tar tf -', 'tar cf - other | tar tf -', 'tar tf data', 'tar cf - data | tar xOf -', 'ab\n', 2],
    ['gzip', 'gzip -c data | gzip -dc', 'gzip -c other | gzip -dc', 'gzip -dc data', 'gzip -c other | gzip -dc', 'cd\n', 1],
    ['xz', 'xz -c data | xz -dc', 'xz -c other | xz -dc', 'xz -dc data', 'xz -c other | xz -dc', 'cd\n', 1],
    ['openssl', 'openssl base64 -in data', 'openssl base64 -in other', 'openssl base64 -in missing', 'openssl base64 -A -in data', 'YWIK', 1],
    ['dpkg', 'dpkg --compare-versions 2 gt 1', 'dpkg --compare-versions 2 lt 1', 'dpkg --compare-versions 1 gt 2', 'dpkg --compare-versions 1 lt 2', '', 1],
    ['bash', `bash -c 'echo {1..3}'`, `bash -c 'echo {1..2}'`, `bash -c 'if'`, `bash -c 'echo $((4+3))'`, '7\n', 2],
    ['dash', `dash -c 'echo $((3*4))'`, `dash -c 'echo $((3+4))'`, `dash -c 'if'`, `dash -c 'echo $((4+3))'`, '7\n', 2],
    ['glibc', 'iconv -t ASCII data', 'iconv -t ASCII other', 'iconv -t BAD data', 'iconv -t UTF-8 data', 'ab\n', 1],
  ]],
]);

const start = performance.now();
let attempts = 0;
const totals = {};
function score(name, expected, checks, run) {
  const report = verify(checks, run);
  attempts += report.evidence.reduce((sum, e) => sum + e.attempts.length, 0);
  totals[report.decision] = (totals[report.decision] ?? 0) + 1;
  const last = report.evidence.at(-1);
  const failedBuild = last?.side === 'candidate' && last.kind === 'setup' && last.attempts[0].exit === 2;
  if (report.decision !== expected || (expected === 'INCONCLUSIVE' && !failedBuild)) {
    process.exitCode = 1;
    console.error(name, expected, JSON.stringify(report));
  }
}

for (const [image, rows] of suites) {
  const root = mkdtempSync(join(tmpdir(), 'hz-eval-'));
  const base = join(root, 'base');
  const candidate = join(root, 'candidate');
  let run;
  try {
    for (const dir of [base, candidate]) {
      mkdirSync(dir);
      for (const [name, preserved, broken, invalid, corrected] of rows) {
        const cwd = join(dir, name);
        mkdirSync(cwd);
        const files = {
          'package.json': '{"name":"demo","version":"1.0.0","private":true}', data: 'ab\n', other: 'cd\n',
          stable: preserved, changed: dir === base ? preserved : broken,
          repair: dir === base ? invalid : corrected,
          build: dir === base ? 'echo ready' : 'if',
        };
        for (const [file, content] of Object.entries(files)) writeFileSync(join(cwd, file), content);
      }
    }
    run = createRunner(base, candidate, image);
    for (const [cwd, , , , , expectedStdout, baselineExit] of rows) {
      const check = (kind, id) => ({ kind, id, cwd, argv: ['sh', id] });
      const behavior = check('behavior', 'stable');
      const repair = { ...check('repair', 'repair'), expectedStdout, baselineExit };
      score(cwd, 'VERIFIED', [behavior, repair], run);
      score(cwd, 'REGRESSION', [check('behavior', 'changed'), repair], run);
      score(cwd, 'UNSUPPORTED', [repair], run);
      score(cwd, 'REVIEW_REQUIRED', [behavior], run);
    }
    const setup = { kind: 'setup', id: 'build', cwd: rows[0][0], argv: ['sh', '-n', 'build'] };
    const behavior = { kind: 'behavior', id: 'stable', cwd: setup.cwd, argv: ['sh', 'stable'] };
    const repair = { kind: 'repair', id: 'repair', cwd: setup.cwd, argv: ['sh', 'repair'], baselineExit: rows[0][6] };
    score(image, 'INCONCLUSIVE', [setup, behavior, repair], run);
  } finally {
    run?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
console.log({ totals, attempts, seconds: (performance.now() - start) / 1000 });
