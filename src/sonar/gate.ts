// SonarQube Cloud quality gate for a pull request: GET api/qualitygates/project_status?projectKey=..&pullRequest=..
// Read-only. Token only from SONAR_TOKEN (env). `sonar remediate` is not used (paid plan).
export type SonarGate = 'OK' | 'ERROR' | 'NONE';

export interface GateOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Head commit of the PR branch. When set, a gate from an analysis of another commit reads NONE (stale). */
  headSha?: string;
}

/** PR number from a GitHub PR URL, e.g. https://github.com/o/r/pull/12 -> "12". */
export const prNumber = (prRef: string): string | undefined => /\/pull\/(\d+)(?:$|[/?#])/.exec(prRef)?.[1];

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Milliseconds from the env. Empty, non-numeric or negative falls back: a NaN deadline would poll forever. */
const msFrom = (value: string | undefined, fallback: number): number => {
  const n = value === undefined || value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

async function getJson(url: string, token: string, fetchImpl: typeof fetch): Promise<unknown> {
  try {
    const res = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

/** Commit of the latest SonarQube analysis of the PR (api/project_pull_requests/list). */
async function analysedSha(host: string, projectKey: string, pr: string, token: string, fetchImpl: typeof fetch): Promise<string | undefined> {
  const body = (await getJson(`${host}/api/project_pull_requests/list?${new URLSearchParams({ project: projectKey })}`, token, fetchImpl)) as
    | { pullRequests?: Array<{ key?: string; commit?: { sha?: string } }> }
    | undefined;
  return body?.pullRequests?.find((p) => p.key === pr)?.commit?.sha;
}

async function readOnce(host: string, projectKey: string, pr: string, token: string, opts: GateOptions): Promise<SonarGate> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  if (opts.headSha !== undefined && (await analysedSha(host, projectKey, pr, token, fetchImpl)) !== opts.headSha) return 'NONE';
  const url = `${host}/api/qualitygates/project_status?${new URLSearchParams({ projectKey, pullRequest: pr })}`;
  const status = ((await getJson(url, token, fetchImpl)) as { projectStatus?: { status?: string } } | undefined)?.projectStatus?.status;
  // The status endpoint is keyed by PR number, not commit. Reject a new analysis racing this read.
  if (status === 'OK' && opts.headSha !== undefined && (await analysedSha(host, projectKey, pr, token, fetchImpl)) !== opts.headSha) return 'NONE';
  return status === 'OK' ? 'OK' : status === 'ERROR' ? 'ERROR' : 'NONE';
}

/**
 * mock:// refs are the mock pipeline and read OK. Without SONAR_TOKEN, SONAR_SAMPLE_PROJECT_KEY or a PR number: NONE
 * (never OK, so nothing merges). With `headSha`, an analysis of an older commit also reads NONE.
 * Polls up to HZ_SONAR_WAIT_MS while the analysis of the right commit is not there yet.
 */
export async function readQualityGate(prRef: string, opts: GateOptions = {}): Promise<SonarGate> {
  if (prRef.startsWith('mock://')) return 'OK';
  const env = opts.env ?? process.env;
  const token = env['SONAR_TOKEN'];
  const projectKey = env['SONAR_SAMPLE_PROJECT_KEY'];
  const pr = prNumber(prRef);
  if (token === undefined || token === '' || projectKey === undefined || projectKey === '' || pr === undefined) return 'NONE';
  const host = (env['SONAR_HOST_URL'] ?? 'https://sonarcloud.io').replace(/\/$/, '');
  const waitMs = msFrom(env['HZ_SONAR_WAIT_MS'], 0);
  const pollMs = msFrom(env['HZ_SONAR_POLL_MS'], 30_000);
  const deadline = Date.now() + waitMs;
  const sleep = opts.sleep ?? realSleep;
  let delay = pollMs || 30_000;
  for (;;) {
    const gate = await readOnce(host, projectKey, pr, token, opts);
    // Timeout reads NONE (merge blocked), never OK.
    const remaining = deadline - Date.now();
    if (gate !== 'NONE' || remaining <= 0) return gate;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 120_000); // backoff, capped at 2 min
  }
}
