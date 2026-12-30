// Live mode (stretch): OSV lookup by id. Returns aliases so the Watcher can dedupe by alias set.
export interface OsvRecord {
  id: string;
  aliases?: string[];
  summary?: string;
  withdrawn?: string;
  affected?: Array<{
    package?: { ecosystem: string; name: string };
    versions?: string[];
    ranges?: Array<{ type?: string; events: Array<{ introduced?: string; fixed?: string; last_affected?: string; limit?: string }> }>;
  }>;
}

/** OSV answered 404: it has no record under this id. Every other failure is a lookup failure. */
export class OsvNotFound extends Error {}

export async function fetchOsv(id: string, base = 'https://api.osv.dev'): Promise<OsvRecord> {
  const res = await fetch(`${base}/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) }).catch((e: unknown) => {
    throw new Error(`OSV fetch failed for ${id}: ${reason(e)}`);
  });
  if (res.status === 404) throw new OsvNotFound(`OSV has no record for ${id}`);
  if (!res.ok) throw new Error(`OSV fetch failed for ${id}: HTTP ${res.status}`);
  return (await res.json()) as OsvRecord;
}

/** Node's fetch says only "fetch failed"; the useful part is in the cause. */
export function reason(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  return [err.message, err.cause?.code ?? err.cause?.message].filter(Boolean).join(': ');
}
