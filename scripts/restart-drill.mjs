// Restart drill: real supervisor (src/unattended.ts), mock mode, temp runs dir. Hard-kills only the crew child
// mid-run (found by parent pid) and asserts the supervisor restarted it and nothing was redone.
// Usage: node scripts/restart-drill.mjs [--speedup 1000] [--step-delay-ms 1000] [--kill-after-s 0] [--timeout-s N] [--runs-dir DIR]
// The replay feed spans 390 minutes: the run lasts at least 390*60/speedup seconds (--speedup 10 = 39 min).
/* global setTimeout */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

process.chdir(resolve(import.meta.dirname, '..'));
const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const num = (name, d, min) => {
  const n = Number(arg(name, d));
  if (!Number.isFinite(n) || n < min) throw new Error(`--${name} must be a number >= ${min}`);
  return n;
};
const speedup = num('speedup', 1000, 0.001);
const stepDelay = num('step-delay-ms', 1000, 0);
const killAfter = num('kill-after-s', 0, 0);
const seed = JSON.parse(readFileSync('data/advisories.seed.json', 'utf8')).items;
const feedS = (Math.max(...seed.map((i) => i.replayOffsetMin)) * 60) / speedup;
const timeoutS = num('timeout-s', Math.ceil(feedS + killAfter + 600), 1);

const runsDir = resolve(arg('runs-dir', mkdtempSync(join(tmpdir(), 'hz-drill-'))));
const runId = `drill-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`;
const runDir = join(runsDir, runId);
const ledgerPath = join(runDir, 'ledger.jsonl');
const supLog = join(runDir, 'supervisor.log');

// Empty values win over any .env the supervisor's crew command loads: nothing is published or sent.
const env = {
  ...process.env,
  HZ_MODE: 'replay',
  HZ_REPLAY_SPEEDUP: String(speedup),
  HZ_STEP_DELAY_MS: String(stepDelay),
  HZ_PUBLISH: '',
  HZ_TIRION: '',
  HZ_SAMPLE_DIR: '',
  HZ_LLM_MODEL: '',
  HZ_OMEGA_MODEL: '',
  SONAR_TOKEN: '',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const lines = (p) => read(p).split('\n').filter((l) => l.endsWith('}'));
const entries = () => lines(ledgerPath).map((l) => JSON.parse(l));
const say = (m) => console.log(`${new Date().toISOString()} [drill] ${m}`);

/** Direct children of `ppid` as { pid, cmd }. */
function childrenOf(ppid) {
  if (process.platform === 'win32') {
    const ps = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${ppid}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`;
    return parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }));
  }
  const all = execFileSync('ps', ['-eo', 'ppid=,pid=,args='], { encoding: 'utf8' }).split('\n');
  return parse(all.filter((l) => Number(l.trim().split(/\s+/)[0]) === ppid).map((l) => l.trim().replace(/^\d+\s+/, '')).join('\n'));
}
const parse = (text) => text.split(/\r?\n/).map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), cmd: m[2].trim() }));
const crewOf = (ppid) => childrenOf(ppid).filter((c) => c.cmd.includes('src/index.ts') && c.cmd.includes(runId));

const started = Date.now();
const elapsed = () => (Date.now() - started) / 1000;
say(`run ${runId} in ${runsDir}; speedup ${speedup}, step delay ${stepDelay} ms, kill after >= ${killAfter} s, timeout ${timeoutS} s`);
const out = openSync(join(runsDir, `${runId}.supervisor-stdout.log`), 'a');
const sup = spawn(process.execPath, ['--import', 'tsx', 'src/unattended.ts', '--runs-dir', runsDir, '--run-id', runId], { env, stdio: ['ignore', out, out] });
let exit;
sup.on('exit', (code) => (exit = code ?? -1));

const fail = (m) => {
  say(`FAIL ${m}`);
  const left = exit === undefined ? crewOf(sup.pid) : [];
  sup.kill('SIGKILL');
  for (const c of left) process.kill(c.pid, 'SIGKILL');
  console.log(read(supLog));
  process.exit(1);
};
const until = async (what, done) => {
  while (!done()) {
    if (elapsed() > timeoutS) fail(`timeout waiting for ${what}`);
    if (exit !== undefined) fail(`supervisor exited (${exit}) while waiting for ${what}`);
    await sleep(100);
  }
};

await until('a fix step', () => elapsed() >= killAfter && lines(ledgerPath).some((l) => l.includes('"type":"fix"')));
const crew = crewOf(sup.pid);
if (crew.length !== 1) fail(`expected one crew child of supervisor ${sup.pid}, found ${crew.length}`);
process.kill(crew[0].pid, 'SIGKILL');
say(`supervisor pid ${sup.pid}: hard-killed crew child pid ${crew[0].pid} after ${elapsed().toFixed(1)} s`);
while (childrenOf(sup.pid).some((c) => c.pid === crew[0].pid)) await sleep(100);

// Everything on disk now was finished before the kill.
const before = lines(ledgerPath);
const beforeEntries = before.map((l) => JSON.parse(l));
const atKill = seed.length - new Set(beforeEntries.filter((e) => e.type === 'awareness').map((e) => e.payload.feedItemId)).size;
say(`ledger at kill: ${before.length} entries, ${atKill} of ${seed.length} feed items without an awareness entry`);
// Hourly reports also occur mid-run. Only the delivery checkpoint tells us the feed is done.
if (JSON.parse(read(join(runDir, 'state.json'))).delivered.length >= seed.length) fail('the feed had already finished when the crew was killed');
const awarenessFile = join(runDir, 'awareness-before-kill.txt');
writeFileSync(awarenessFile, `${before.filter((l) => l.includes('"type":"awareness"')).join('\n')}\n`);

let restarted;
await until('the restarted crew', () => {
  if ((read(supLog).match(/start crew/g) ?? []).length < 2) return false;
  restarted = crewOf(sup.pid)[0];
  return restarted !== undefined;
});
if (restarted.pid === crew[0].pid) fail('same pid after restart');
say(`supervisor restarted the crew: pid ${restarted.pid}, same run id ${runId}`);
while (exit === undefined) {
  if (elapsed() > timeoutS) fail('timeout waiting for the run to finish');
  await sleep(200);
}
if (exit !== 0) fail(`supervisor exit code ${exit}`);

const check = (ok, m) => (ok ? say(`ok ${m}`) : fail(m));
const all = entries();
const after = lines(ledgerPath);
const delivered = JSON.parse(read(join(runDir, 'state.json'))).delivered;
check(delivered.length === seed.length && seed.every((item) => delivered.includes(item.feedItemId)), 'every delivery completed, including aliases');
check((read(supLog).match(/start crew/g) ?? []).length === 2, 'exactly one restart, supervisor exit 0');
check(readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length === 1 && all.every((e) => e.runId === runId), `one run directory, all ${all.length} entries carry run id ${runId}`);
check(all.filter((e) => e.type === 'resume').length === 1, 'one resume entry');
check(before.every((l, i) => after[i] === l), `the ${before.length} entries written before the kill are unchanged`);
const steps = all.map((e) => e.payload.step).filter((s) => s !== undefined);
check(new Set(steps).size === steps.length, `${steps.length} step keys, none recorded twice`);
const ids = all.filter((e) => e.type === 'awareness').map((e) => e.advisoryId);
const expected = seed.filter((i) => i.expected.newAwarenessEntry).map((i) => i.canonicalId);
check(ids.length === expected.length && expected.every((id) => ids.includes(id)), `one awareness entry per advisory (${ids.length} of ${expected.length})`);

const node = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', env });
const invariants = node(['scripts/assert-invariants.mjs', ledgerPath, awarenessFile]);
console.log(`${invariants.stdout}${invariants.stderr}`.trim());
check(invariants.status === 0, 'assert-invariants.mjs');
for (const f of [`${ledgerPath}.tampered`, `${ledgerPath}.tampered.head`]) rmSync(f, { force: true });
const verify = node(['--import', 'tsx', 'src/index.ts', 'verify-ledger', ledgerPath]);
console.log(`${verify.stdout}${verify.stderr}`.trim());
check(verify.status === 0, 'verify-ledger');
console.log(read(supLog).trim());
say(`PASS in ${elapsed().toFixed(1)} s real time (${runDir})`);
