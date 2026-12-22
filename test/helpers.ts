import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, ROOT } from '../src/config.js';
import { runCrew } from '../src/crew/orchestrator.js';
import { loadSeed } from '../src/seed.js';

export const tmp = (): string => mkdtempSync(join(tmpdir(), 'hz-test-'));

export const FAST = 100_000;

/** Runs the whole crew at a speedup so large that the replay finishes in about a second. */
export function runFast(runDir: string, runId = 'test-run', speedup = FAST): ReturnType<typeof runCrew> {
  const config = { ...loadConfig(), replaySpeedup: speedup };
  return runCrew({ runDir, runId, config, seed: loadSeed() });
}

/** Builds the sample app git repo (tags v0.9.0, v1.0.0, v1.1.0; branches release/1.0, release/1.1) in a temp dir. */
export function buildSampleRepo(): string {
  const dir = join(tmp(), 'sample');
  // Git Bash wants /c/... paths; a C:/ path is taken as relative and creates junk dirs in the repo.
  const posix = (p: string): string => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);
  const r = spawnSync(process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash', ['scripts/build-sample-repo.sh', posix(dir)], { encoding: 'utf8', cwd: ROOT });
  if (r.status !== 0) throw new Error(`build-sample-repo failed: ${r.stderr}`);
  return dir;
}
