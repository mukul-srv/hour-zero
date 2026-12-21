// Real quality-gate read: SonarQube Cloud web API api/qualitygates/project_status. Token comes from SONAR_TOKEN (env only).
import type { SonarGate } from './gate.js';

export async function fetchQualityGate(projectKey: string, pullRequest?: string, env: NodeJS.ProcessEnv = process.env): Promise<SonarGate> {
  const token = env['SONAR_TOKEN'];
  if (token === undefined || token === '') return 'NONE';
  const query = new URLSearchParams({ projectKey, ...(pullRequest === undefined ? {} : { pullRequest }) });
  const res = await fetch(`https://sonarcloud.io/api/qualitygates/project_status?${query}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return 'NONE';
  const status = ((await res.json()) as { projectStatus?: { status?: string } }).projectStatus?.status;
  return status === 'OK' ? 'OK' : status === 'ERROR' ? 'ERROR' : 'NONE';
}
