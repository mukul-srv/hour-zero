'use strict';

// Dependency scanner: parses npm files in the browser and asks OSV.dev about exact versions.
// The lockfile rules follow src/platform/inventory.ts. Everything from a file or OSV is untrusted.
(() => {
  const API = 'https://api.osv.dev/v1/';
  const MAX_BYTES = 10 * 1024 * 1024;
  const NAME = /^(?:@[\w.-]+\/)?[\w.-]+$/;
  const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
  const PUBLIC = /^https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)\//;
  const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
  const SEVERITIES = ['CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'UNKNOWN'];

  const record = value => typeof value === 'object' && value !== null && !Array.isArray(value);

  function parseInput(source) {
    let data;
    try {
      data = JSON.parse(source.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('This is not valid JSON. Use a package-lock.json or package.json.');
    }
    if (!record(data)) throw new Error('This is not a package-lock.json or package.json.');
    const packages = new Map();
    const skipped = new Map();
    const skip = (name, reason) => skipped.set(JSON.stringify([name, reason]), { name, reason });
    const add = (name, version, relation) => {
      const key = JSON.stringify([name, version]);
      if (!packages.has(key) || relation === 'direct') packages.set(key, { name, version, relation });
    };
    // version is what the file says; "npm:real-name@1.2.3" is an alias.
    const take = (name, version, relation, resolved) => {
      const alias = typeof version === 'string' && /^npm:(.+)@([^@]+)$/.exec(version);
      if (alias) [, name, version] = alias;
      if (typeof version === 'string' && /^(?:file|link|workspace|portal):/.test(version)) return skip(name, 'local or workspace package');
      if (typeof version === 'string' && /^(?:git|https?:|ssh:|github:)|\//.test(version)) return skip(name, 'git or URL source');
      if (resolved !== undefined && !PUBLIC.test(resolved)) {
        return skip(name, /^(?:git|ssh)/.test(resolved) ? 'git source' : /^file:/.test(resolved) ? 'local file source' : 'not from the public npm registry');
      }
      if (!NAME.test(name) || typeof version !== 'string' || !SEMVER.test(version)) return skip(name, 'no usable name or exact version');
      add(name, version.replace(/^v/, ''), relation);
    };
    const lockV1 = record(data.dependencies) && Object.values(data.dependencies).some(record);
    let kind;
    if (record(data.packages)) {
      kind = 'lock';
      const all = data.packages;
      const direct = new Set();
      for (const [key, entry] of Object.entries(all)) {
        if (key.includes('node_modules/') || !record(entry)) continue;
        for (const field of FIELDS) {
          for (const name of Object.keys(record(entry[field]) ? entry[field] : {})) {
            const own = `${key ? `${key}/` : ''}node_modules/${name}`;
            direct.add(Object.hasOwn(all, own) ? own : `node_modules/${name}`);
          }
        }
      }
      for (const [key, entry] of Object.entries(all)) {
        if (!key) continue;
        const installed = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key)?.[1];
        if (!record(entry)) skip(installed ?? key, 'invalid entry');
        else if (!installed || entry.link) skip(typeof entry.name === 'string' ? entry.name : installed ?? key, 'local or workspace package');
        else take(typeof entry.name === 'string' ? entry.name : installed, entry.version, direct.has(key) ? 'direct' : 'transitive', entry.resolved);
      }
    } else if (lockV1 || (data.lockfileVersion === 1 && record(data.dependencies ?? {}))) {
      kind = 'lock';
      const pending = [data.dependencies ?? {}];
      while (pending.length) {
        for (const [name, entry] of Object.entries(pending.pop())) {
          if (!record(entry)) {
            skip(name, 'invalid entry');
            continue;
          }
          if (record(entry.dependencies)) pending.push(entry.dependencies);
          // v1 does not record which packages are direct.
          take(name, entry.version, '', entry.resolved);
        }
      }
    } else if (FIELDS.some(field => record(data[field]))) {
      kind = 'manifest';
      for (const field of FIELDS) {
        for (const [name, spec] of Object.entries(record(data[field]) ? data[field] : {})) {
          const value = typeof spec === 'string' ? spec.trim().replace(/^=\s*/, '') : '';
          const exact = SEMVER.test(value) || (/^npm:.+@/.test(value) && SEMVER.test(value.slice(value.lastIndexOf('@') + 1)));
          if (exact || /^(?:file|link|workspace|portal|git|https?|ssh|github):|^git\+|^[^@:]+\//.test(value)) take(name, value, 'direct');
          else skip(name, `not an exact version (${value.slice(0, 60) || 'none'})`);
        }
      }
    } else {
      throw new Error('No dependencies found. Use a package-lock.json or package.json.');
    }
    return { kind, packages: [...packages.values()], skipped: [...skipped.values()] };
  }

  function semver(value) {
    const found = SEMVER.exec(value);
    return found && { core: [Number(found[1]), Number(found[2]), Number(found[3])], pre: found[4]?.split('.') ?? [] };
  }

  // Semantic Versioning 2.0.0 precedence.
  function compare(left, right) {
    const a = semver(left);
    const b = semver(right);
    for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i];
    if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
    for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
      const x = a.pre[i];
      const y = b.pre[i];
      if (x === y) continue;
      if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
      const xn = /^\d+$/.test(x);
      const yn = /^\d+$/.test(y);
      if (xn && yn) return Number(x) - Number(y);
      if (xn !== yn) return xn ? -1 : 1;
      return x < y ? -1 : 1;
    }
    return 0;
  }

  // A version string: the lowest published fix outside every affected range.
  // null: no fix published. undefined: the record's ranges do not explain the match.
  function fixFor(advisory, name, version) {
    const intervals = [];
    for (const item of advisory.affected ?? []) {
      if (item.package?.ecosystem !== 'npm' || item.package.name !== name) continue;
      for (const range of item.ranges ?? []) {
        if (range.type !== 'SEMVER' && range.type !== 'ECOSYSTEM') continue;
        const events = (range.events ?? []).map(event => {
          const [type, value] = Object.entries(event)[0] ?? [];
          return { type, value };
        }).filter(event => event.value === '0' || semver(event.value ?? ''));
        events.sort((a, b) => (a.value === '0' || b.value === '0' ? (b.value === '0') - (a.value === '0') : compare(a.value, b.value)));
        let open;
        for (const { type, value } of events) {
          if (type === 'introduced') open ??= { from: value };
          else if (open && (type === 'fixed' || type === 'last_affected')) {
            intervals.push({ ...open, [type]: value });
            open = undefined;
          }
        }
        if (open) intervals.push(open);
      }
    }
    const inside = (v, { from, fixed, last_affected: last }) =>
      (from === '0' || compare(v, from) >= 0) && (fixed ? compare(v, fixed) < 0 : !last || compare(v, last) <= 0);
    if (!intervals.some(interval => inside(version, interval))) return undefined;
    return intervals.map(interval => interval.fixed)
      .filter(fixed => fixed && compare(fixed, version) > 0)
      .sort(compare)
      .find(fixed => !intervals.some(interval => inside(fixed, interval))) ?? null;
  }

  async function getJson(request, url, body) {
    const response = await request(url, {
      method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(30_000),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`OSV HTTP ${response.status}`);
    return response.json();
  }

  async function scan(packages, request, progress = () => {}) {
    const ids = packages.map(() => new Set());
    const unchecked = new Set();
    let pending = packages.map((_, index) => ({ index }));
    // The round limit stops a server that keeps returning page tokens.
    for (let round = 0; pending.length && round < 20; round++) {
      const next = [];
      for (let start = 0; start < pending.length; start += 1000) {
        const chunk = pending.slice(start, start + 1000);
        progress(`Asking OSV about ${chunk.length} packages…`);
        try {
          const { results } = await getJson(request, `${API}querybatch`, {
            queries: chunk.map(({ index, token }) => ({
              package: { name: packages[index].name, ecosystem: 'npm' }, version: packages[index].version, page_token: token,
            })),
          });
          if (!Array.isArray(results) || results.length !== chunk.length || !results.every(record)) throw new Error('Unexpected OSV reply');
          results.forEach((result, i) => {
            const { index } = chunk[i];
            for (const vuln of result.vulns ?? []) {
              if (typeof vuln?.id === 'string' && /^[\w.-]+$/.test(vuln.id)) ids[index].add(vuln.id);
              else unchecked.add(index);
            }
            if (result.next_page_token) next.push({ index, token: result.next_page_token });
          });
        } catch {
          for (const { index } of chunk) unchecked.add(index);
        }
      }
      pending = next;
    }
    for (const { index } of pending) unchecked.add(index);

    const queue = [...new Set(ids.flatMap(set => [...set]))];
    const total = queue.length;
    const details = new Map();
    let failedDetails = 0;
    let done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const id = queue.pop();
        try {
          const advisory = await getJson(request, `${API}vulns/${encodeURIComponent(id)}`);
          if (advisory?.id !== id) throw new Error('Unexpected OSV reply');
          details.set(id, advisory);
        } catch {
          failedDetails++;
        }
        progress(`Reading advisory ${++done} of ${total}…`);
      }
    }));

    const rank = severity => SEVERITIES.indexOf(severity);
    const affected = packages.map((pkg, index) => {
      const advisories = [...ids[index]].filter(id => !details.get(id)?.withdrawn).map(id => {
        const advisory = details.get(id);
        const rated = String(advisory?.database_specific?.severity).toUpperCase();
        const severity = id.startsWith('MAL-') ? 'CRITICAL' : SEVERITIES.includes(rated) ? rated : 'UNKNOWN';
        const summary = typeof advisory?.summary === 'string' ? advisory.summary : advisory ? 'No summary published.' : 'Details failed to load.';
        let fix;
        try {
          if (advisory) fix = fixFor(advisory, pkg.name, pkg.version);
        } catch { /* a malformed record leaves the fix unknown */ }
        return { id, url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`, severity, summary: summary.slice(0, 300), fix, loaded: !!advisory };
      }).sort((a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id));
      return { ...pkg, advisories };
    }).filter(pkg => pkg.advisories.length)
      .sort((a, b) => rank(a.advisories[0].severity) - rank(b.advisories[0].severity) || a.name.localeCompare(b.name));
    return { affected, total: packages.length, unchecked: unchecked.size, failedDetails };
  }

  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function headline({ affected, total, unchecked, failedDetails }) {
    const advisories = affected.reduce((sum, pkg) => sum + pkg.advisories.length, 0);
    const found = `${count(affected.length, 'package')} with known advisories (${count(advisories, 'match', 'matches')})`;
    if (unchecked || failedDetails) {
      return `Scan incomplete: ${found} so far. ${unchecked} of ${total} packages were not fully checked and ${count(failedDetails, 'advisory', 'advisories')} failed to load. This is not an all clear. Scan again.`;
    }
    if (!total) return 'Nothing was checked: no exact public npm versions found.';
    if (affected.length) return `${found}, out of ${total} checked.`;
    return `No known advisories in OSV for the ${count(total, 'package')} checked.`;
  }

  const fixText = ({ fix, loaded }) => (fix ? `fixed in ${fix}` : fix === null ? 'no fix published' : loaded ? 'see the advisory for the fix' : 'fix unknown');

  // Markdown control characters in untrusted text are escaped, and line breaks removed.
  const plain = value => String(value).replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|#]/g, '\\$&');

  function report(result, { skipped, kind }) {
    const lines = ['# Dependency scan (OSV.dev)', '', headline(result)];
    if (kind === 'manifest') lines.push('Source: package.json. Only exact versions were checked, and transitive dependencies were not.');
    for (const pkg of result.affected) {
      lines.push('', `## ${plain(pkg.name)} ${pkg.version}${pkg.relation && ` (${pkg.relation})`}`);
      for (const a of pkg.advisories) lines.push(`- ${a.severity} [${a.id}](${a.url}): ${plain(a.summary)} (${fixText(a)})`);
    }
    if (skipped.length) lines.push('', `## Not checked (${skipped.length})`, ...skipped.map(s => `- ${plain(s.name)}: ${plain(s.reason)}`));
    return lines.join('\n');
  }

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function render(container, result, input) {
    const title = element('h3', headline(result), 'headline');
    title.tabIndex = -1;
    title.dataset.state = result.unchecked || result.failedDetails || !result.total ? 'incomplete' : result.affected.length ? 'found' : 'clear';
    const nodes = [title];
    if (input.kind === 'manifest') {
      nodes.push(element('p', 'package.json lists ranges, not installed versions. Only exact versions were checked. Use package-lock.json for a full scan.'));
    }
    if (result.affected.length) {
      nodes.push(element('p', 'A fixed version clears only the advisory on its line.'));
      const list = element('ul', undefined, 'affected');
      for (const pkg of result.affected) {
        const item = element('li');
        item.append(element('h4', `${pkg.name} ${pkg.version}${pkg.relation && ` · ${pkg.relation}`}`));
        const advisories = element('ul');
        for (const a of pkg.advisories) {
          const row = element('li');
          const link = element('a', a.id);
          link.href = a.url;
          link.rel = 'noreferrer noopener';
          link.target = '_blank';
          const severity = element('strong', a.severity, 'severity');
          severity.dataset.severity = a.severity;
          row.append(severity, link, element('p', a.summary), element('p', fixText(a), 'fix'));
          advisories.append(row);
        }
        item.append(advisories);
        list.append(item);
      }
      nodes.push(list);
    }
    if (input.skipped.length) {
      const fold = element('details');
      const list = element('ul');
      list.append(...input.skipped.map(s => element('li', `${s.name}: ${s.reason}`)));
      fold.append(element('summary', `Not checked (${input.skipped.length})`), list);
      nodes.push(fold);
    }
    const text = report(result, input);
    const copy = element('button', 'Copy report');
    copy.type = 'button';
    const fold = element('details');
    const box = element('textarea');
    box.value = text;
    box.readOnly = true;
    box.rows = 10;
    box.setAttribute('aria-label', 'Report as Markdown');
    fold.append(element('summary', 'Report as Markdown'), box);
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
      } catch {
        fold.open = true;
        box.select();
      }
    };
    nodes.push(copy, fold);
    container.replaceChildren(...nodes);
    return title;
  }

  function init() {
    const byId = id => document.getElementById(id);
    const area = byId('scan-input');
    const file = byId('scan-file');
    const status = byId('scan-status');
    const results = byId('scan-results');
    const controls = [area, file, byId('scan-run'), byId('scan-example')];
    let busy = false;

    async function run(load, example) {
      if (busy) return;
      busy = true;
      for (const control of controls) control.disabled = true;
      results.replaceChildren();
      try {
        status.textContent = 'Reading…';
        const input = parseInput(await load());
        const result = await scan(input.packages, (url, init) => fetch(url, init), message => { status.textContent = message; });
        status.textContent = example ? 'Example result: a sample lockfile with old lodash and minimist, not your project.' : 'Scan finished.';
        render(results, result, input).focus();
      } catch (error) {
        status.textContent = `Not scanned. ${error.message}`;
      } finally {
        for (const control of controls) control.disabled = false;
        busy = false;
      }
    }

    function open(picked) {
      if (!picked) return;
      run(() => {
        if (picked.size > MAX_BYTES) throw new Error('The file is larger than 10 MB.');
        return picked.text();
      });
    }

    byId('scan-run').onclick = () => run(() => {
      if (!area.value.trim()) throw new Error('Paste a file first, or choose one.');
      if (area.value.length > MAX_BYTES) throw new Error('The text is larger than 10 MB.');
      return area.value;
    });
    byId('scan-example').onclick = () => run(async () => {
      const response = await fetch('./example-lock.json', { redirect: 'error', credentials: 'omit' });
      if (!response.ok) throw new Error('The example could not be loaded.');
      area.value = await response.text();
      return area.value;
    }, true);
    file.onchange = () => {
      open(file.files[0]);
      file.value = '';
    };
    const zone = byId('scanner');
    zone.addEventListener('dragover', event => event.preventDefault());
    zone.addEventListener('drop', event => {
      event.preventDefault();
      open(event.dataTransfer.files[0]);
    });
    for (const control of controls) control.disabled = false;
  }

  globalThis.hzScan = { parseInput, compare, fixFor, scan, headline, report, render };
  if (globalThis.document?.getElementById('scanner')) init();
})();
