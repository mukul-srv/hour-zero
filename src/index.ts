#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, ROOT } from './config.js';
import { writeReport } from './crew/scribe.js';
import { Ledger } from './ledger/chain.js';
import { verifyLedger } from './ledger/verify.js';
import { describeScan, liveItems } from './feed/live.js';
import { reason } from './feed/osv.js';
import { loadSeed } from './seed.js';

function parseArgs(argv: string[]): { cmd: string; flags: Record<string, string>; rest: string[] } {
  const [cmd = 'help', ...tail] = argv;
  const flags: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < tail.length; i++) {
    const arg = tail[i]!;
    if (arg.startsWith('--')) flags[arg.slice(2)] = tail[++i] ?? '';
    else rest.push(arg);
  }
  return { cmd, flags, rest };
}

const USAGE = `hour-zero <command>
  start [--run-id ID] [--runs-dir DIR] [--speedup N] [--step-delay-ms N]   run the crew (resumes if the run dir has state)
  replay [same flags]                                                        same as start, forced to replay mode
  verify-ledger [PATH]                                                       exit 1 if any entry was edited, deleted or reordered
  report [--run-id ID] [--runs-dir DIR]                                      rewrite the Morning Report from the ledger`;

async function main(): Promise<number> {
  const { cmd, flags, rest } = parseArgs(process.argv.slice(2));
  const runsDir = resolve(flags['runs-dir'] ?? join(ROOT, 'runs'));
  const runId = flags['run-id'] ?? `run-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`;
  const runDir = join(runsDir, runId);
  switch (cmd) {
    case 'start':
    case 'replay': {
      const env: NodeJS.ProcessEnv = { ...process.env, ...(flags['speedup'] === undefined ? {} : { HZ_REPLAY_SPEEDUP: flags['speedup'] }), ...(cmd === 'replay' ? { HZ_MODE: 'replay' } : {}) };
      const config = loadConfig(ROOT, env);
      const writes = !env.HZ_SAMPLE_DIR ? 'simulated' : env.HZ_PUBLISH !== '1' ? 'local branches' : env.HZ_AUTO_MERGE === '1' ? 'draft PRs and gated merges' : 'draft PRs only';
      console.log(`Mode: ${config.mode}; fixes: ${writes}; execution: ${env.HZ_STEPWELL_URL ? 'Stepwell' : 'local'}`);
      const seed = loadSeed();
      if (config.mode === 'live') {
        try {
          const scan = await liveItems(undefined, undefined, runDir);
          seed.coverage = scan.coverage;
          for (const line of describeScan(scan)) console.log(line);
          seed.items = scan.items;
        } catch (e) {
          console.error(`live: FAILED ${reason(e)}`);
          return 1;
        }
      }
      const stepDelay = flags['step-delay-ms'] ?? process.env['HZ_STEP_DELAY_MS'];
      // Read-only commands don't need the Omega runtime.
      const { runCrew } = await import('./crew/orchestrator.js');
      const options = { runDir, runId, config, seed, ...(stepDelay === undefined ? {} : { stepDelayMs: Number(stepDelay) }), log: (m: string) => console.log(m) };
      const stepwell = process.env['HZ_STEPWELL_URL'];
      const result = stepwell
        ? await (await import('./crew/stepwell.js')).runOnStepwell(options, { url: stepwell, token: process.env['HZ_STEPWELL_TOKEN'] })
        : await runCrew(options);
      console.log(`${result.resumed ? 'resumed' : 'finished'} run ${runId}: ${runDir}`);
      return verifyLedger(join(runDir, 'ledger.jsonl')).ok ? 0 : 1;
    }
    case 'verify-ledger': {
      const path = resolve(rest[0] ?? join(runDir, 'ledger.jsonl'));
      if (!existsSync(path)) {
        console.error(`no ledger at ${path}`);
        return 2;
      }
      const result = verifyLedger(path);
      if (result.ok) console.log(`ledger OK: ${result.entries} entries`);
      else for (const p of result.problems) console.error(`LEDGER INVALID [${p.code}] ${p.message}`);
      return result.ok ? 0 : 1;
    }
    case 'report': {
      const ledgerPath = join(runDir, 'ledger.jsonl');
      if (!existsSync(ledgerPath)) {
        console.error(`no ledger at ${ledgerPath}`);
        return 2;
      }
      const files = writeReport(new Ledger(ledgerPath, runId), runDir, loadConfig(), new Date());
      console.log(`${files.html}\n${files.md}`);
      return 0;
    }
    default:
      console.log(USAGE);
      return cmd === 'help' ? 0 : 2;
  }
}

process.exitCode = await main();
