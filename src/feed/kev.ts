// Live mode (stretch): CISA KEV catalog. Read-only fetch; the crew still dedupes in the Watcher.
import { reason } from './osv.js';

export interface KevEntry {
  cveID: string;
  vendorProject: string;
  product: string;
  dateAdded: string;
  dueDate: string;
  knownRansomwareCampaignUse: string;
  vulnerabilityName: string;
}

export const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';

export async function fetchKev(url: string = KEV_URL): Promise<KevEntry[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch((e: unknown) => {
    throw new Error(`KEV fetch failed: ${reason(e)}`);
  });
  if (!res.ok) throw new Error(`KEV fetch failed: HTTP ${res.status}`);
  return ((await res.json()) as { vulnerabilities: KevEntry[] }).vulnerabilities;
}
