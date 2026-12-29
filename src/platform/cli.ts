import { existsSync, readFileSync } from 'node:fs';
import { exclusive } from '../state/exclusive.js';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseNotices } from './advisories.js';
import { dashboard } from './dashboard.js';
import { draftDeadlines } from './deadlines.js';
import { deliver, isProduction, preview, reconcile } from './delivery.js';
import { load, save, type Bundle } from './evidence.js';
import { decide, digest, scan, type MonitorOptions } from './monitor.js';
import { validateTarget, type Target } from './snapshot.js';

const usage = `npm run platform -- pilot | preview | verify | review KEY approved|rejected REVIEWER | notify --send
  reconcile RECEIPT accepted|not-sent --provider-confirmed
  deadlines --awareness ISO [--measure ISO]
  scan --targets FILE [--catalog FILE] [--github] [--osv] [--every SECONDS]
  HZ_PLATFORM_DIR defaults to work/platform. No external access without explicit flags.`;
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

function optionsFor(file: string, catalog: string | undefined, live: boolean, github: boolean): MonitorOptions {
  const targets = read(file);
  if (!Array.isArray(targets) || !targets.length) throw new Error('Expected a nonempty targets array');
  const ids = new Set<string>();
  for (const target of targets as Target[]) {
    validateTarget(target);
    const id = JSON.stringify([target.repo, target.ref]);
    if (ids.has(id)) throw new Error('Duplicate repository/ref');
    ids.add(id);
    if (target.directory !== undefined) {
      if (typeof target.directory !== 'string' || !target.directory.trim()) throw new Error('Invalid local directory');
      target.directory = resolve(dirname(file), target.directory);
    } else if (!github) throw new Error('GitHub targets require --github');
  }
  if (!catalog && !live) throw new Error('Choose --catalog or explicitly enable --osv');
  return { targets, live, github, catalog: catalog ? parseNotices(read(catalog)) : [] };
}

const pilotOptions = () => optionsFor('fixtures/platform/targets.json', 'fixtures/platform/advisories.json', false, false);

async function refresh(root: string, options: MonitorOptions, pilot: boolean): Promise<Bundle> {
  const source = `${options.live ? 'OSV' : 'offline'} / catalog SHA-256 ${digest(JSON.stringify(options.catalog))}`;
  const previous = existsSync(join(root, 'latest.json')) ? load(root) : undefined;
  if (previous && isProduction(previous.report) === pilot) throw new Error('Use separate HZ_PLATFORM_DIR values for pilot and production');
  const history = previous?.history ?? { firstSeen: {}, reviews: {} };
  const report = await scan(options, history);
  return { source, report, history };
}

export async function platform(args: string[], root = resolve(process.env.HZ_PLATFORM_DIR || 'work/platform')) {
  if (args[0] === 'deadlines') {
    const { values } = parseArgs({ args: args.slice(1), options: {
      awareness: { type: 'string', multiple: true }, measure: { type: 'string', multiple: true },
    } });
    if (values.awareness?.length !== 1 || (values.measure?.length ?? 0) > 1) throw new Error(usage);
    console.log(JSON.stringify(draftDeadlines(values.awareness[0]!, values.measure?.[0]), null, 2));
    return;
  }
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    targets: { type: 'string' }, catalog: { type: 'string' }, every: { type: 'string' },
    'provider-confirmed': { type: 'boolean' },
    github: { type: 'boolean' }, osv: { type: 'boolean' }, send: { type: 'boolean' },
  } });
  const [cmd, key, decision, reviewer] = positionals;
  if (!cmd || cmd === 'help') { console.log(usage); return; }
  if (!['scan', 'pilot', 'preview', 'verify', 'review', 'notify', 'reconcile'].includes(cmd) || positionals.length !== (cmd === 'review' ? 4 : cmd === 'reconcile' ? 3 : 1)) throw new Error(usage);
  if (cmd !== 'reconcile' && values['provider-confirmed']) throw new Error(usage);
  if (cmd !== 'scan' && Object.keys(values).some(k => cmd === 'reconcile' ? k !== 'provider-confirmed' : cmd !== 'notify' || k !== 'send')) throw new Error(usage);
  if (cmd === 'notify' ? !values.send : values.send) throw new Error('Only notify --send can deliver reports');
  if (cmd === 'scan' && !values.targets) throw new Error('Specify --targets FILE');
  if (cmd === 'preview') {
    const report = await scan(pilotOptions(), { firstSeen: {}, reviews: {} });
    const item = report.assessments.flatMap(a => a.cases)[0];
    if (!item) throw new Error('No synthetic pilot case to preview');
    console.log(JSON.stringify({ simulation: 'Synthetic pilot; nothing sent', ...preview(item) }, null, 2));
    return;
  }
  const seconds = Number(values.every ?? '0');
  if (values.every !== undefined && (!Number.isInteger(seconds) || seconds < 60 || seconds > 86400)) throw new Error('Interval must be 60–86400 seconds');
  const run = () => exclusive(root, async () => {
    if (cmd === 'verify') { load(root); console.log('Evidence verified'); return; }
    if (cmd === 'reconcile') return reconcile(root, key!, decision!, !!values['provider-confirmed']);
    if (cmd === 'notify') {
      const errors = await deliver(load(root).report, root, process.env);
      if (errors.length) throw new Error(errors.join('; '));
      return;
    }
    let bundle: Bundle;
    if (cmd === 'review') {
      bundle = load(root);
      decide(bundle.report, bundle.history, key!, decision!, reviewer!);
    } else {
      const config = cmd === 'pilot'
        ? pilotOptions()
        : optionsFor(values.targets!, values.catalog, !!values.osv, !!values.github);
      const pilot = cmd === 'pilot' || config.catalog.some(a => /^PILOT-/i.test(a.id));
      bundle = await refresh(root, config, pilot);
      bundle.report.scope = pilot ? 'Local pilot · synthetic advisories' : config.live ? 'Live OSV lookup' : 'Local advisory catalog only';
    }
    const output = save(root, bundle, dashboard(bundle.report));
    const cases = bundle.report.assessments.flatMap(a => a.cases);
    console.log(`${bundle.report.assessments.length} targets; ${cases.length} findings; ${cases.filter(c => c.proposal.status === 'review').length} proposals`);
    console.log(join(output, 'dashboard.html'));
  });
  if (!seconds) return run();
  for (;;) {
    try { await run(); } catch (e) { console.error('Scan failed; previous evidence retained:', (e as Error).message); }
    await sleep(seconds * 1000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  platform(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
