import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { runCrew } from '../src/crew/orchestrator.js';
import { loadSeed } from '../src/seed.js';

export const tmp = (): string => mkdtempSync(join(tmpdir(), 'hz-test-'));

export const FAST = 100_000;

/** Runs the whole crew at a speedup so large that the replay finishes in about a second. */
export function runFast(runDir: string, runId = 'test-run', speedup = FAST): ReturnType<typeof runCrew> {
  const config = { ...loadConfig(), replaySpeedup: speedup };
  return runCrew({ runDir, runId, config, seed: loadSeed() });
}
