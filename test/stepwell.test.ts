// Needs a Stepwell server: HZ_STEPWELL_URL and HZ_STEPWELL_TOKEN.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../src/config.js';
import type { LedgerEntry } from '../src/contracts/types.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { git } from '../src/sample/git.js';
import { buildSampleRepo, tmp } from './helpers.js';

/** Keeps PRs as files. The first `pr $HANG` has its effect and then does not answer. */
const GH = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
verb="$2" pr="\${3##*/}" head=
echo "$*" | head -n 1 >> gh.log
while [ $# -gt 0 ]; do [ "$1" = --head ] && head="$2"; shift; done
open() { for f in *.branch; do [ -f "$f" ] && [ ! -f "\${f%.branch}.merged" ] && [ "$(cat "$f")" = "$head" ] && echo "https://github.com/o/s/pull/\${f%.branch}"; done; }
case "$verb" in
  list) open ;;
  view) [ -f "$pr.merged" ] && echo MERGED || echo OPEN ;;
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
    const origin = join(tmp(), 'origin.git');
    git(tmp(), ['init', '-q', '--bare', origin]);
    git(repo, ['remote', 'add', 'origin', origin]);
    git(repo, ['push', '-q', 'origin', 'release/1.0', 'release/1.1']);
    const bin = join(tmp(), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), GH);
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
      HZ_SAMPLE_DIR: repo,
      HZ_WORK_DIR: join(tmp(), 'work'),
      SONAR_TOKEN: 't0k',
      SONAR_SAMPLE_PROJECT_KEY: 'o_s',
      SONAR_HOST_URL: `http://127.0.0.1:${(sonar.address() as AddressInfo).port}`,
    };
    const start = (): ChildProcess =>
      spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'replay', '--runs-dir', runs, '--run-id', 'publish', '--speedup', '100000'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] });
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
    expect(calls).toMatch(/^pr merge/m);
    expect(calls).not.toContain('REPEATED');
    const ledger = join(runDir, 'ledger.jsonl');
    expect(verifyLedger(ledger).ok).toBe(true);
    const entries = readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerEntry);
    const steps = entries.flatMap((e) => e.payload['step'] ?? []);
    expect(new Set(steps).size).toBe(steps.length);
    expect(entries.filter((e) => e.payload['how'] === 'already-merged')).toHaveLength(hang === 'merge' ? 1 : 0);
  }, 240_000);
});
