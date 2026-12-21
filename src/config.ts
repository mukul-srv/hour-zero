import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ClockTemplate } from './ledger/clock.js';

export interface HzConfig {
  sampleRepo: string;
  supportedTags: string[];
  tags: string[];
  mode: 'replay' | 'live';
  replaySpeedup: number;
  heartbeatMinutes: number;
  scribeMinutes: number;
  clockTemplate: ClockTemplate;
}

export const ROOT = resolve(import.meta.dirname, '..');

/** Reads config/hourzero.config.json; HZ_MODE and HZ_REPLAY_SPEEDUP override it. */
export function loadConfig(root: string = ROOT, env: NodeJS.ProcessEnv = process.env): HzConfig {
  const config = JSON.parse(readFileSync(resolve(root, 'config/hourzero.config.json'), 'utf8')) as HzConfig;
  if (env['HZ_MODE'] === 'replay' || env['HZ_MODE'] === 'live') config.mode = env['HZ_MODE'];
  const speed = Number(env['HZ_REPLAY_SPEEDUP'] ?? config.replaySpeedup);
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('HZ_REPLAY_SPEEDUP must be a positive number');
  config.replaySpeedup = speed;
  return config;
}
