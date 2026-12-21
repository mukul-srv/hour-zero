// Live mode (stretch): OSV lookup by id. Returns aliases so the Watcher can dedupe by alias set.
export interface OsvRecord {
  id: string;
  aliases?: string[];
  summary?: string;
  affected?: Array<{ package?: { ecosystem: string; name: string }; ranges?: Array<{ events: Array<{ introduced?: string; fixed?: string }> }> }>;
}

export async function fetchOsv(id: string, base = 'https://api.osv.dev'): Promise<OsvRecord> {
  const res = await fetch(`${base}/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`OSV fetch failed for ${id}: HTTP ${res.status}`);
  return (await res.json()) as OsvRecord;
}
