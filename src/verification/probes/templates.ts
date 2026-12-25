import type { Check } from '../engine.js';

export type Proposal = {
  category: 'http' | 'cli' | 'browser' | 'data' | 'performance' | 'suite';
  evidence: string[];
  assumptions: string[];
  check: Check;
};

// Only operator-supplied literals enter templates. Neither discovery nor the model supplies code.
export function templates(input: string): Proposal[] {
  const invalid = new Error('Invalid HZ_BEHAVIOR_SPEC; see docs/behavior-suggestions.md');
  if (input.length > 4096) throw invalid;
  let spec;
  try { spec = JSON.parse(input); } catch { throw invalid; }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) ||
      Object.keys(spec).some(key => !['path', 'port', 'text', 'cli', 'data', 'maxMs'].includes(key))) throw invalid;
  const { path, port = 3000, text, cli, data, maxMs } = spec;
  const file = /^[\w-]+(?:\/[\w-]+)*\.[a-z]+$/;
  if (typeof path !== 'string' && ('port' in spec || 'text' in spec || 'maxMs' in spec)) throw invalid;
  const proposals: Proposal[] = [];
  function add(category: Proposal['category'], evidence: string, assumption: string, code: string) {
    proposals.push({ category, evidence: [`HZ_BEHAVIOR_SPEC: ${evidence}`],
      assumptions: ['The reviewed image provides Node 22+.', assumption],
      check: { id: `probe-${category}`, kind: 'behavior', timeoutMs: 15000,
        argv: ['node', '--input-type=module', '-e', code] } });
  }
  if ('path' in spec) {
    if (typeof path !== 'string' || !/^\/[\w/-]{0,160}$/.test(path) || path.includes('//') ||
        !Number.isInteger(port) || port < 1 || port > 65535) throw invalid;
    const url = JSON.stringify(`http://127.0.0.1:${port}${path}`);
    const service = `Setup starts the app on loopback port ${port}; GET ${path} is safe to repeat.`;
    const get = `const r = await fetch(${url}, { redirect: 'error', signal: AbortSignal.timeout(10000) });
if (r.status !== 200) throw Error('Expected HTTP 200');
const body = await r.text();`;
    add('http', path, `${service} The response body is stable.`, `${get}\nprocess.stdout.write(body);`);
    if ('maxMs' in spec) {
      if (!Number.isInteger(maxMs) || maxMs < 1 || maxMs > 10000) throw invalid;
      add('performance', `${path} within ${maxMs} ms`, `${service} Budget includes the full body and local fetch overhead.`,
        `const start = performance.now();\n${get}\nif (performance.now() - start > ${maxMs}) throw Error('Budget exceeded');`);
    }
    if ('text' in spec) {
      if (typeof text !== 'string' || !/^[\w][\w .-]{0,79}$/.test(text)) throw invalid;
      add('browser', `${path} displays ${text}`, `${service} Playwright and Chromium are installed; the text is unique.`,
        `import { chromium } from 'playwright';
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(${url}, { timeout: 5000 });
  await page.getByText(${JSON.stringify(text)}, { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
} finally { await browser.close(); }`);
    }
  }
  if ('cli' in spec) {
    if (typeof cli !== 'string' || !file.test(cli) || !/\.[cm]?js$/.test(cli)) throw invalid;
    add('cli', cli, 'The Node CLI supports --help and emits stable usage text on stdout.',
      `import { execFileSync } from 'node:child_process';
const help = execFileSync(process.execPath, [${JSON.stringify(`./${cli}`)}, '--help'], { encoding: 'utf8', timeout: 10000 });
if (!/usage/i.test(help)) throw Error('Missing usage');
process.stdout.write(help);`);
  }
  if ('data' in spec) {
    if (typeof data !== 'string' || !file.test(data) || !data.endsWith('.json')) throw invalid;
    add('data', data, 'Setup produces a stable nonempty JSON array of records in this file.',
      `import { readFileSync } from 'node:fs';
const rows = JSON.parse(readFileSync(${JSON.stringify(data)}, 'utf8'));
if (!Array.isArray(rows) || !rows.length || !rows.every(x => x && typeof x === 'object' && !Array.isArray(x))) throw Error('Invalid records');
process.stdout.write(JSON.stringify(rows));`);
  }
  if (!proposals.length) throw invalid;
  return proposals;
}
