import { createHash, sign } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isManifest } from './inventory.js';
import type { Snapshot } from './types.js';

export interface Target { repo: string; ref: string; directory?: string; manifestSha256?: string }
const MAX_BYTES = 4_000_000;
const MAX_FILES = 100;

export function validateTarget(target: Target): void {
  if (!target || typeof target.repo !== 'string' || typeof target.ref !== 'string' ||
    !/^[\w-]+\/[\w.-]+$/.test(target.repo) || !/^[\w][\w./-]{0,199}$/.test(target.ref) ||
    [target.repo, target.ref].some(value => value.split('/').some(s => ['', '.', '..'].includes(s)))) {
    throw new Error('Expected owner/repo and an explicit branch, tag or SHA');
  }
  if (target.manifestSha256 !== undefined && (!target.directory || typeof target.manifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(target.manifestSha256))) {
    throw new Error('Expected a local directory and lowercase manifest SHA-256');
  }
}

function collector({ repo, ref }: Target) {
  const snapshot: Snapshot = { repo, ref, revision: '', files: Object.create(null), warnings: [] };
  let count = 0;
  let total = 0;
  const accept = (path: string, size: number) => {
    if (!isManifest(path)) return false;
    if (++count > MAX_FILES) throw new Error('Manifest limit exceeded');
    if (size > MAX_BYTES || (total += size) > 16_000_000) {
      snapshot.warnings.push(`Manifest too large: ${path}`);
      return false;
    }
    return true;
  };
  return { snapshot, accept };
}

export function localSnapshot(target: Target, root: string): Snapshot {
  validateTarget(target);
  const { snapshot, accept } = collector(target);
  const visit = (relative: string, depth: number) => {
    if (depth > 24) throw new Error('Directory depth limit exceeded');
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (['.git', 'node_modules', '.venv', 'vendor', 'dist', 'coverage'].includes(entry.name)) continue;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) { snapshot.warnings.push(`Skipped link: ${path}`); continue; }
      if (entry.isDirectory()) visit(path, depth + 1);
      else if (entry.isFile() && isManifest(path)) {
        const file = join(root, path);
        if (accept(path, lstatSync(file).size)) snapshot.files[path] = readFileSync(file, 'utf8');
      }
    }
  };
  visit('', 0);
  snapshot.revision = createHash('sha256').update(JSON.stringify(Object.entries(snapshot.files).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
  if (target.manifestSha256 && (snapshot.revision !== target.manifestSha256 || snapshot.warnings.length || !Object.keys(snapshot.files).length)) {
    throw new Error('Local manifest digest mismatch or incomplete snapshot');
  }
  snapshot.provenance = target.manifestSha256 ? 'local-manifests-pinned' : 'local-manifests';
  return snapshot;
}

async function github<T>(path: string, token: string, body?: object): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return await res.json() as T;
}

// Restrict every short-lived installation token to one explicitly configured repository.
export async function installationToken(repo: string, env = process.env): Promise<string> {
  validateTarget({ repo, ref: 'HEAD' });
  const { HZ_APP_ID: id, HZ_INSTALLATION_ID: installation, HZ_APP_KEY_FILE: key } = env;
  if (!id || !/^\d+$/.test(id) || !installation || !/^\d+$/.test(installation) || !key) throw new Error('Missing GitHub App configuration');
  const now = Math.floor(Date.now() / 1000);
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: id, iat: now - 60, exp: now + 540 })}`;
  const jwt = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), readFileSync(key)).toString('base64url')}`;
  const result = await github<{ token: string }>(`/app/installations/${installation}/access_tokens`, jwt,
    { repositories: [repo.split('/')[1]], permissions: { contents: 'read' } });
  if (!result.token) throw new Error('Missing installation token');
  return result.token;
}

type TreeItem = { type: string; path: string; sha: string; mode: string; size: number };
export async function githubSnapshot(target: Target, token: string): Promise<Snapshot> {
  validateTarget(target);
  const { snapshot, accept } = collector(target);
  const base = `/repos/${target.repo}`;
  const commit = await github<{ sha: string; commit: { tree: { sha: string } } }>(`${base}/commits/${encodeURIComponent(target.ref)}`, token);
  snapshot.revision = commit.sha;
  const tree = await github<{ tree: TreeItem[]; truncated: boolean }>(`${base}/git/trees/${commit.commit.tree.sha}?recursive=1`, token);
  if (tree.truncated) throw new Error('GitHub returned a truncated tree');
  for (const entry of tree.tree) {
    if (entry.type === 'commit' || entry.mode === '120000') { snapshot.warnings.push(`Skipped link or submodule: ${entry.path}`); continue; }
    if (entry.type !== 'blob' || !accept(entry.path, entry.size)) continue;
    const blob = await github<{ encoding: string; content: string }>(`${base}/git/blobs/${entry.sha}`, token);
    if (blob.encoding !== 'base64') throw new Error('Unexpected GitHub blob encoding');
    const bytes = Buffer.from(blob.content, 'base64');
    if (bytes.length !== entry.size) throw new Error('Incomplete GitHub blob');
    snapshot.files[entry.path] = bytes.toString('utf8');
  }
  return snapshot;
}
