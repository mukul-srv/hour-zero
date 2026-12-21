// MOCK: teammate replaces this with a wrapper around `tirion --prompt`. Keep the signature.
import { createHash } from 'node:crypto';

export interface TirionRequest {
  advisoryId: string;
  tag: string;
  branch: string;
  prompt: string;
}

export interface TirionRun {
  tirionRunId: string;
  diffStat: string;
  prUrl: string;
  exitCode: number;
}

/** Deterministic: the same request always returns the same run, so a replayed step is harmless. */
export function runTirion(request: TirionRequest): TirionRun {
  const id = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 12);
  return {
    tirionRunId: `mock-${id}`,
    diffStat: ' package.json | 2 +-\n package-lock.json | 12 ++++++------\n 2 files changed, 7 insertions(+), 7 deletions(-)',
    prUrl: `mock://pull/${request.branch}`,
    exitCode: 0,
  };
}
