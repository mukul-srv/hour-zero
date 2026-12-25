import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { URL } from 'node:url';
import { verify } from '../src/verification/engine.ts';
import { createRunner } from '../src/verification/runner.ts';

const image = 'node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400';
const cases = ['a', 'b'].flatMap(group => JSON.parse(readFileSync(new URL(`upstream-${group}.json`, import.meta.url), 'utf8')));
const selected = process.argv.slice(2);
const repositories = new Set();
const started = performance.now();

// Only the dependency acquisition container can reach npm. It has no mounts,
// credentials or application probes. Never unpack its archive on the host.
function acquire(root, name, version) {
  if (!/^[a-z0-9-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release');
  const tar = execFileSync('docker', ['run', '--rm', '--pull=never', '--user=1000', '--workdir=/tmp',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=1g', '--pids-limit=128', image,
    'sh', '-ec', 'npm install --ignore-scripts --no-audit --no-fund --no-update-notifier --fetch-retries=1 --save-exact "$1" >&2; tar cf - node_modules package-lock.json',
    'acquire', `${name}@${version}`], { timeout: 120000, maxBuffer: 110 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  writeFileSync(join(root, 'release.tar'), tar);
}

function evaluate({ name, from, to, behavior, repair }) {
  const base = mkdtempSync(join(tmpdir(), 'hz-old-'));
  const candidate = mkdtempSync(join(tmpdir(), 'hz-new-'));
  let run;
  try {
    acquire(base, name, from);
    acquire(candidate, name, to);
    run = createRunner(base, candidate, image);
    const sources = [];
    for (const [side, version] of [['baseline', from], ['candidate', to]]) {
      const unpack = run(side, { id: 'unpack', argv: ['tar', 'xf', 'release.tar'] });
      if (unpack.exit !== 0) throw new Error('Cannot unpack release');
      const metadata = run(side, { id: 'metadata', argv: ['cat', `node_modules/${name}/package.json`] });
      const pkg = JSON.parse(metadata.stdout);
      if (pkg.name !== name || pkg.version !== version) throw new Error('Unexpected package');
      sources.push((pkg.repository?.url ?? pkg.repository ?? '').replace(/^.*github.com[:/]/, '').replace(/\.git$/, '').toLowerCase());
    }
    if (!sources[1] || sources[0] !== sources[1] || repositories.has(sources[1])) throw new Error('Missing or duplicate upstream');
    repositories.add(sources[1]);
    const probe = (kind, expression) => ({ id: kind, kind, ...(kind === 'repair' ? { baselineExit: 10 } : {}),
      argv: ['node', '--input-type=module', '-e', `const m = await import(${JSON.stringify(name)});
        const value = await (${expression});
        if ('${kind}' === 'repair') process.exitCode = value === true ? 0 : value === false ? 10 : 1;
        else { if (value == null || value === '') throw Error('Missing observation'); console.log(JSON.stringify(value)); }`] });
    const report = verify([probe('behavior', behavior), probe('repair', repair)], run);
    console.log(JSON.stringify({ name, from, to, sources, decision: report.decision,
      exits: report.evidence.map(e => e.attempts.map(a => a.exit ?? a.failure)) }));
    if (report.decision !== 'VERIFIED') process.exitCode = 1;
  } finally {
    run?.close();
    for (const dir of [base, candidate]) rmSync(dir, { recursive: true, force: true });
  }
}

for (const item of cases) {
  if (selected.length && !selected.includes(item.name)) continue;
  try { evaluate(item); } catch (error) {
    console.error(item.name, error.message.split('\n')[0]);
    process.exitCode = 1;
  }
}
console.log(`${repositories.size} upstreams, ${Math.round((performance.now() - started) / 1000)} seconds`);
if (repositories.size !== (selected.length || 20)) process.exitCode = 1;
