import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../config.js';
import { deadlinesFor } from '../ledger/clock.js';
import { digest, type History } from './monitor.js';
import type { Report } from './types.js';

export interface Bundle {
  report: Report;
  history: History;
  source: string;
}
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n';

function bom(report: Report) {
  return {
    bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
    metadata: { timestamp: report.generatedAt },
    components: report.assessments.flatMap(a => a.components.map((c, i) => ({
      type: c.ecosystem === 'OCI' ? 'container' : 'library',
      'bom-ref': digest(JSON.stringify([a.repo, a.ref, a.revision, i])), name: c.name, version: c.version,
      properties: Object.entries({ repo: a.repo, ref: a.ref, revision: a.revision, provenance: a.provenance ?? 'unspecified', path: c.path, ecosystem: c.ecosystem })
        .map(([name, value]) => ({ name: `hour-zero:${name}`, value })),
    }))),
  };
}

function draft({ source, report }: Bundle) {
  const template = loadConfig().clockTemplate;
  return {
    status: 'DRAFT ONLY — not filed. A human must establish scope, active exploitation and legal awareness.',
    source, generatedAt: report.generatedAt, guidance: template.notes,
    requiredHumanInput: ['Manufacturer and contact', 'Affected users and jurisdictions', 'Evidence of exploitation', 'Mitigation and communications', 'Corrective measure date and final report deadline'],
    observations: report.assessments.flatMap(a => a.cases.map(c => ({
      product: c.repo, release: c.ref, revision: c.revision, advisory: c.id, summary: c.summary,
      component: c.name, version: c.version, observedAt: c.firstSeen, indicativeDeadlines: deadlinesFor(c.firstSeen, template),
      proposedVersion: c.proposal.target, provenance: a.provenance, evidenceKey: c.key,
    }))),
    limitations: report.assessments.flatMap(a => a.warnings.map(w => `${a.repo} ${a.ref}: ${w}`)),
  };
}

// Publish complete generations only. A failed write cannot replace a known-good report.
export function save(root: string, bundle: Bundle, html: string): string {
  const id = randomUUID();
  const pending = join(root, `.pending-${id}`);
  const final = join(root, id);
  mkdirSync(pending, { recursive: true, mode: 0o700 });
  const files: Record<string, string> = {
    'dashboard.html': html, 'report.json': json(bundle.report), 'history.json': json(bundle.history),
    'sbom.cdx.json': json(bom(bundle.report)), 'regulatory-draft.json': json(draft(bundle)),
    'source.txt': bundle.source,
  };
  for (const item of bundle.report.assessments.flatMap(a => a.cases)) {
    if (item.proposal.patch && item.proposal.regression) {
      files[`${item.key}.patch`] = item.proposal.patch;
      files[`${item.key}.check.cjs`] = item.proposal.regression;
    }
  }
  const hashes: Record<string, string> = {};
  for (const [name, content] of Object.entries(files)) {
    if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid evidence filename');
    writeFileSync(join(pending, name), content, { mode: 0o600 });
    hashes[name] = digest(content);
  }
  writeFileSync(join(pending, 'hashes.json'), json(hashes));
  renameSync(pending, final);
  const pointer = join(root, `${id}.tmp`);
  writeFileSync(pointer, json({ id, hash: digest(json(hashes)) }));
  renameSync(pointer, join(root, 'latest.json'));
  return final;
}

export function load(root: string): Bundle {
  const { id, hash } = JSON.parse(readFileSync(join(root, 'latest.json'), 'utf8'));
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid evidence pointer');
  const dir = join(root, id);
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const manifest = read('hashes.json');
  if (digest(manifest) !== hash) throw new Error('Evidence manifest changed');
  const hashes = JSON.parse(manifest);
  const names = readdirSync(dir).filter(name => name !== 'hashes.json');
  if (names.length !== Object.keys(hashes).length || names.some(name => digest(read(name)) !== hashes[name])) {
    throw new Error('Evidence missing or changed');
  }
  return { report: JSON.parse(read('report.json')), history: JSON.parse(read('history.json')), source: read('source.txt') };
}
