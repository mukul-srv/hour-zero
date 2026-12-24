// One isolated assessment of the public root lockfile. Never publish the evidence bundle.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platform } from '../src/platform/cli.ts';
import { load } from '../src/platform/evidence.ts';

const [input, status] = process.argv.slice(2);
if (!['0', '1'].includes(status)) throw new Error('OSV scan failed');
const packages = JSON.parse(readFileSync(input, 'utf8')).results.flatMap(result => result.packages);
const scanned = new Set();
const catalog = [];
for (const entry of packages) {
  const { name, version, ecosystem } = entry.package;
  if (ecosystem !== 'npm' || !name || !version) throw new Error('Invalid npm scan result');
  scanned.add(`${name}@${version}`);
  for (const { id, summary } of entry.vulnerabilities ?? []) {
    // Lockfile fixes always need regeneration. Do not infer a compatible upgrade.
    catalog.push({ name, version, ecosystem, id, summary: summary || id, fixes: [] });
  }
}
const dir = mkdtempSync(join(tmpdir(), 'hour-zero-'));
mkdirSync(join(dir, 'input'));
copyFileSync('package-lock.json', join(dir, 'input', 'package-lock.json'));
const targets = join(dir, 'targets.json');
const notices = join(dir, 'catalog.json');
writeFileSync(targets, JSON.stringify([{ repo: 'mukul-srv/hour-zero', ref: 'main', directory: 'input' }]));
writeFileSync(notices, JSON.stringify(catalog));
const root = join(dir, 'evidence');
await platform(['scan', '--targets', targets, '--catalog', notices], root);
const [assessment] = load(root).report.assessments;
const { components, warnings, cases } = assessment;
if (warnings.length || !components.length || components.length !== scanned.size ||
    components.some(c => !scanned.has(`${c.name}@${c.version}`))) throw new Error('Incomplete lockfile coverage');
console.log(`Verified ${components.length} npm components; ${cases.length} advisory matches.`);
if (cases.length !== catalog.length || (status === '1') !== (cases.length > 0)) {
  throw new Error('Inconsistent scanner result');
}
if (process.env.GITHUB_OUTPUT) {
  const { GITHUB_OUTPUT, GITHUB_RUN_ID } = process.env;
  if (!GITHUB_RUN_ID || !/^\d+$/.test(GITHUB_RUN_ID)) throw new Error('Missing workflow run ID');
  const metrics = { components: components.length, matches: cases.length, checkedAt: new Date().toISOString(),
    url: `https://github.com/mukul-srv/hour-zero/actions/runs/${GITHUB_RUN_ID}` };
  writeFileSync(GITHUB_OUTPUT, `metrics=${JSON.stringify(metrics)}\n`, { flag: 'a' });
}
if (cases.length) {
  throw new Error('Dependency review required. Reproduce locally with OSV-Scanner.');
}
