// Needs a Stepwell server: HZ_STEPWELL_URL and HZ_STEPWELL_TOKEN.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig, ROOT } from '../src/config.js';
import type { LedgerEntry } from '../src/contracts/types.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { loadSeed } from '../src/seed.js';
import { git } from '../src/sample/git.js';
import { approveSample } from './gate-fixture.js';
import { buildSampleRepo, tmp } from './helpers.js';

// This restart drill fakes the Docker CLI in the child and its effect threads, not the gate.
const DOCKER = `
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawn = cp.spawnSync;
let baseline;
cp.spawnSync = (bin, args, ...rest) => {
  if (!bin.endsWith('/docker')) return spawn(bin, args, ...rest);
  if (args[0] === 'run') baseline ??= args[args.indexOf('--name') + 1];
  const broken = args[0] === 'exec' && args.includes(baseline) && args.at(-1) === 'repair.js';
  return { status: broken ? 10 : 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
};
syncBuiltinESMExports();`;

/** Keeps PRs as files. The first `pr $HANG` has its effect and then does not answer. */
const GH = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
verb="$2" pr="\${3##*/}" head=
echo "$*" | head -n 1 >> gh.log
while [ $# -gt 0 ]; do [ "$1" = --head ] && head="$2"; shift; done
open() { for f in *.branch; do [ -f "$f" ] && [ ! -f "\${f%.branch}.merged" ] && [ "$(cat "$f")" = "$head" ] && echo "https://github.com/o/s/pull/\${f%.branch}"; done; }
case "$verb" in
  list) open ;;
  view)
    branch=$(cat "$pr.branch") || exit 1
    sha=$(git -C "$HZ_SAMPLE_DIR" rev-parse "$branch") || exit 1
    base=$(git -C "$HZ_SAMPLE_DIR" rev-parse release/1.0) || exit 1
    state=OPEN draft=true
    [ -f "$pr.merged" ] && state=MERGED
    [ -f "$pr.ready" ] && draft=false
    echo "{\\"url\\":\\"https://github.com/o/s/pull/$pr\\",\\"headRefName\\":\\"$branch\\",\\"headRefOid\\":\\"$sha\\",\\"baseRefName\\":\\"release/1.0\\",\\"baseRefOid\\":\\"$base\\",\\"state\\":\\"$state\\",\\"isCrossRepository\\":false,\\"isDraft\\":$draft}" ;;
  ready) touch "$pr.ready" ;;
  create)
    [ -n "$(open)" ] && echo "REPEATED create $head" >> gh.log
    n=$(($(ls | grep -c 'branch$') + 1))
    echo "$head" > "$n.branch"
    echo "https://github.com/o/s/pull/$n" ;;
  merge)
    [ -f "$pr.merged" ] && echo "REPEATED merge $pr" >> gh.log
    touch "$pr.merged" ;;
esac
if [ "$verb" = "$HANG" ] && [ ! -f hung ]; then touch hung; exec sleep 20; fi
exit 0
`;

describe.skipIf(!process.env['HZ_STEPWELL_URL'] || process.platform === 'win32')('Stepwell: kill -9 while GitHub acts, then restart', () => {
  it.each(['create', 'merge'])('does not repeat a pr %s that had its effect', async (hang) => {
    const repo = buildSampleRepo();
    approveSample(repo);
    const origin = join(tmp(), 'origin.git');
    git(tmp(), ['init', '-q', '--bare', origin]);
    git(repo, ['remote', 'add', 'origin', origin]);
    git(repo, ['push', '-q', 'origin', 'release/1.0', 'release/1.1']);
    const bin = join(tmp(), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), GH);
    writeFileSync(join(bin, 'docker.mjs'), DOCKER);
    chmodSync(join(bin, 'gh'), 0o755);

    // SonarQube that has analysed the head of every PR and found nothing.
    const sonar = createServer((req, res) => {
      const pullRequests = [];
      for (let n = 1; existsSync(join(bin, `${n}.branch`)); n++) {
        pullRequests.push({ key: String(n), commit: { sha: git(origin, ['rev-parse', readFileSync(join(bin, `${n}.branch`), 'utf8').trim()]) } });
      }
      const body = req.url?.startsWith('/api/project_pull_requests/list') === true ? { pullRequests } : { projectStatus: { status: 'OK' } };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise<void>((r) => sonar.listen(0, '127.0.0.1', r));

    const runs = tmp();
    const runDir = join(runs, 'publish');
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      HANG: hang,
      HZ_PUBLISH: '1',
      HZ_AUTO_MERGE: '1',
      SAMPLE_REPO: 'o/s',
      HZ_SAMPLE_DIR: repo,
      HZ_WORK_DIR: join(tmp(), 'work'),
      SONAR_TOKEN: 't0k',
      SONAR_SAMPLE_PROJECT_KEY: 'o_s',
      SONAR_HOST_URL: `http://127.0.0.1:${(sonar.address() as AddressInfo).port}`,
    };
    const start = (): ChildProcess =>
      spawn(process.execPath, ['--import', join(bin, 'docker.mjs'), '--import', 'tsx', 'src/index.ts', 'replay', '--runs-dir', runs, '--run-id', 'publish', '--speedup', '100000'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] });
    try {
      const first = start();
      const exited = new Promise((r) => first.once('exit', r));
      const deadline = Date.now() + 60_000;
      while (!existsSync(join(bin, 'hung'))) {
        if (first.exitCode !== null || Date.now() > deadline) throw new Error(`the crew never reached pr ${hang}`);
        await new Promise((r) => setTimeout(r, 25));
      }
      first.kill('SIGKILL');
      await exited;

      const second = start();
      expect(await new Promise((r) => second.once('exit', r))).toBe(0);
    } finally {
      sonar.close();
    }

    expect(existsSync(join(runDir, 'stepwell.json'))).toBe(true);
    const calls = readFileSync(join(bin, 'gh.log'), 'utf8');
    expect(calls.match(/^pr merge .* --match-head-commit [0-9a-f]{40}/gm)).toHaveLength(1);
    expect(calls).not.toContain('REPEATED');
    const ledger = join(runDir, 'ledger.jsonl');
    expect(verifyLedger(ledger).ok).toBe(true);
    const entries = readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerEntry);
    const steps = entries.flatMap((e) => e.payload['step'] ?? []);
    expect(new Set(steps).size).toBe(steps.length);
    expect(entries.filter((e) => e.payload['how'] === 'already-merged')).toHaveLength(hang === 'merge' ? 1 : 0);
  }, 240_000);
});

/** A run with its input prepared: one simulated minute lasts a second, and items are due at the given minutes. */
function prepare(minutes: number[]): { runDir: string; start: (node?: string[], main?: string[]) => ChildProcess; exit: (p: ChildProcess) => Promise<unknown>; entries: () => LedgerEntry[] } {
  const runs = tmp();
  const runDir = join(runs, 'wait');
  mkdirSync(runDir);
  const seed = loadSeed();
  seed.items = minutes.map((replayOffsetMin, i) => ({ ...seed.items[i]!, replayOffsetMin }));
  writeFileSync(join(runDir, 'stepwell.json'), JSON.stringify({ config: { ...loadConfig(), replaySpeedup: 60, heartbeatMinutes: 1 }, seed }));
  const env = { ...process.env, HZ_SAMPLE_DIR: buildSampleRepo(), HZ_WORK_DIR: join(tmp(), 'work') };
  return {
    runDir,
    start: (node = [], main = ['src/index.ts', 'replay', '--runs-dir', runs, '--run-id', 'wait']) => spawn(process.execPath, [...node, '--import', 'tsx', ...main], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] }),
    exit: (p) => new Promise((r) => p.once('exit', r)),
    entries: () => readFileSync(join(runDir, 'ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerEntry),
  };
}

describe.skipIf(!process.env['HZ_STEPWELL_URL'])('Stepwell: restart', () => {
  it.each(['the default clock', 'a clock of the caller'])('continues a run that was killed in the middle of a real wait, with %s', async (clock) => {
    const { runDir, start: spawnCrew, exit, entries } = prepare([0, 20, 70]);
    // The SDK records `new Date()` in a workflow by itself, but not a clock that was passed in.
    const script = join(tmp(), 'crew.mjs');
    writeFileSync(script, `
      import { runOnStepwell } from ${JSON.stringify(pathToFileURL(join(ROOT, 'src/crew/stepwell.ts')).href)};
      const now = () => new Date(performance.timeOrigin + Number(process.hrtime.bigint() - began) / 1e6 + offset);
      const began = process.hrtime.bigint(), offset = performance.now();
      await runOnStepwell({ runDir: ${JSON.stringify(runDir)}, runId: 'wait', now }, { url: process.env.HZ_STEPWELL_URL, token: process.env.HZ_STEPWELL_TOKEN });`);
    const start = (): ChildProcess => (clock === 'the default clock' ? spawnCrew() : spawnCrew([], [script]));
    const first = start();
    const exited = exit(first);
    const deadline = Date.now() + 60_000;
    const log = join(runDir, 'steps.log');
    try {
      while (!existsSync(log) || readFileSync(log, 'utf8').split('watcher heartbeat').length < 4) {
        if (first.exitCode !== null || Date.now() > deadline) throw new Error('the crew never waited');
        await new Promise((r) => setTimeout(r, 25));
      }
    } finally {
      first.kill('SIGKILL');
      await exited;
    }
    expect(await exit(start())).toBe(0);

    expect(verifyLedger(join(runDir, 'ledger.jsonl')).ok).toBe(true);
    const all = entries();
    const steps = all.flatMap((e) => e.payload['step'] ?? []);
    expect(new Set(steps).size).toBe(steps.length);
    expect(all.filter((e) => e.type === 'awareness')).toHaveLength(3);
    const resumed = all.findIndex((e) => e.type === 'resume');
    expect(all.slice(0, resumed).some((e) => e.type === 'heartbeat')).toBe(true);
    expect(all.slice(resumed).some((e) => e.type === 'heartbeat')).toBe(true); // it waited for real again
  }, 240_000);

  it('resumes a run that used up its retries, once the cause is gone', async () => {
    const { runDir, start, exit, entries } = prepare([0]);
    const broken = join(runDir, 'workflow-checkpoint.json');
    writeFileSync(broken, '{');
    // Without the random part of the retry delays, all 20 attempts take seconds.
    expect(await exit(start(['--import', 'data:text/javascript,Math.random=()=>0']))).toBe(1);
    rmSync(broken);
    expect(await exit(start())).toBe(0);
    expect(verifyLedger(join(runDir, 'ledger.jsonl')).ok).toBe(true);
    expect(entries().filter((e) => e.type === 'awareness')).toHaveLength(1);
  }, 240_000);
});
