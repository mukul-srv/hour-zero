// SonarQube Cloud quality gate for a pull request: GET api/qualitygates/project_status?projectKey=..&pullRequest=..
// Read-only. Token only from SONAR_TOKEN (env). `sonar remediate` is not used (paid plan).
export type SonarGate = 'OK' | 'ERROR' | 'NONE';

export interface GateOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** PR number from a GitHub PR URL, e.g. https://github.com/o/r/pull/12 -> "12". */
export const prNumber = (prRef: string): string | undefined => /\/pull\/(\d+)(?:$|[/?#])/.exec(prRef)?.[1];

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function readOnce(url: string, token: string, fetchImpl: typeof fetch): Promise<SonarGate> {
  try {
    const res = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return 'NONE';
    const status = ((await res.json()) as { projectStatus?: { status?: string } }).projectStatus?.status;
    return status === 'OK' ? 'OK' : status === 'ERROR' ? 'ERROR' : 'NONE';
  } catch {
    return 'NONE';
  }
}

/**
 * mock:// refs are the mock pipeline and read OK. Without SONAR_TOKEN, SONAR_SAMPLE_PROJECT_KEY or a PR number: NONE
 * (never OK, so nothing merges). Polls up to HZ_SONAR_WAIT_MS while the analysis is not there yet.
 */
export async function readQualityGate(prRef: string, opts: GateOptions = {}): Promise<SonarGate> {
  if (prRef.startsWith('mock://')) return 'OK';
  const env = opts.env ?? process.env;
  const token = env['SONAR_TOKEN'];
  const projectKey = env['SONAR_SAMPLE_PROJECT_KEY'];
  const pr = prNumber(prRef);
  if (token === undefined || token === '' || projectKey === undefined || projectKey === '' || pr === undefined) return 'NONE';
  const host = (env['SONAR_HOST_URL'] ?? 'https://sonarcloud.io').replace(/\/$/, '');
  const url = `${host}/api/qualitygates/project_status?${new URLSearchParams({ projectKey, pullRequest: pr })}`;
  const waitMs = Number(env['HZ_SONAR_WAIT_MS'] ?? 0);
  const pollMs = Number(env['HZ_SONAR_POLL_MS'] ?? 30_000);
  const deadline = Date.now() + waitMs;
  const sleep = opts.sleep ?? realSleep;
  for (;;) {
    const gate = await readOnce(url, token, opts.fetchImpl ?? fetch);
    if (gate !== 'NONE' || Date.now() + pollMs > deadline) return gate;
    await sleep(pollMs);
  }
}
