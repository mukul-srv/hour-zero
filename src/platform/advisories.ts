import type { OsvRecord } from '../feed/osv.js';
import { pythonName } from './inventory.js';
import type { Component } from './types.js';

export type Notice = Pick<Component, 'name' | 'ecosystem' | 'version'> & { id: string; summary: string; fixes: string[] };
const sameName = (component: Component, name: string) => component.ecosystem === 'PyPI'
  ? pythonName(component.name) === pythonName(name) : component.name === name;
export const matches = (a: Notice, b: Component) => a.ecosystem === b.ecosystem && sameName(b, a.name) && a.version === b.version;

export function parseNotices(raw: unknown): Notice[] {
  if (!Array.isArray(raw)) throw new Error('Advisory file must contain an array');
  for (const a of raw) {
    if (!a || !['npm', 'PyPI', 'Go', 'Maven', 'OCI'].includes(a.ecosystem) ||
      ![a.name, a.version, a.id, a.summary].every(v => typeof v === 'string' && v.trim()) ||
      !Array.isArray(a.fixes) || a.fixes.some((v: unknown) => typeof v !== 'string' || !v)) throw new Error('Invalid exact-version advisory');
  }
  return raw;
}

async function query(component: Component): Promise<Notice[]> {
  const { name, ecosystem, version } = component;
  const results = new Map<string, Notice>();
  let page_token: string | undefined;
  for (let page = 0; page < 10; page++) {
    const response = await fetch('https://api.osv.dev/v1/query', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ package: { name, ecosystem }, version, page_token }),
    });
    if (!response.ok) throw new Error(`OSV HTTP ${response.status}`);
    const data = await response.json() as { vulns?: OsvRecord[]; next_page_token?: string };
    for (const record of data.vulns ?? []) {
      if (record.withdrawn) continue;
      const fixes = new Set<string>();
      for (const item of record.affected ?? []) {
        if (item.package?.ecosystem !== ecosystem || !item.package.name || !sameName(component, item.package.name)) continue;
        for (const range of item.ranges ?? []) {
          if (range.type === 'GIT') continue;
          for (const event of range.events) if (event.fixed) fixes.add(event.fixed);
        }
      }
      results.set(record.id, { name, ecosystem, version, id: record.id, summary: record.summary || record.id, fixes: [...fixes] });
    }
    page_token = data.next_page_token;
    if (!page_token) return parseNotices([...results.values()]);
  }
  throw new Error('Incomplete OSV pagination');
}

export function advisorySource(catalog: Notice[], live: boolean) {
  const cache = new Map<string, Promise<Notice[]>>();
  return async (component: Component): Promise<Notice[]> => {
    const local = catalog.filter(a => matches(a, component));
    if (!live || component.ecosystem === 'OCI') return local;
    const key = JSON.stringify([component.ecosystem, component.name, component.version]);
    if (!cache.has(key)) cache.set(key, query(component));
    const remote = await cache.get(key)!;
    return [...remote, ...local.filter(item => !remote.some(a => a.id === item.id))];
  };
}
