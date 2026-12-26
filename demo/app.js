'use strict';

// Public subset of fixtures/platform. The first three proposals can be reviewed.
const dispatch = 'pilot/dispatch · release/2.4';
const telemetry = 'pilot/telemetry · release/1.8';
const incidents = [
  {
    id: 'PILOT-003', name: 'pilot-signal-decoder', repo: telemetry, file: 'requirements.txt',
    ecosystem: 'PyPI', version: '3.2.4', fix: '3.2.5',
    summary: 'Malformed signal headers stall decoding.',
    reason: 'The backport fixes the decoder without moving to 3.3.1. Review the pinned dependency before merging.',
  },
  {
    id: 'PILOT-002', name: 'invalid.pilot:route-reader', repo: dispatch, file: 'pom.xml',
    ecosystem: 'Maven', version: '2.1.5', fix: '2.1.6',
    summary: 'The route reader accepts oversized waypoint lists.',
    reason: 'Update the Maven dependency and check compatibility with the dispatch release.',
  },
  {
    id: 'PILOT-004', name: 'pilot.invalid/frame-stream', repo: telemetry, file: 'go.mod',
    ecosystem: 'Go', version: 'v1.6.0', fix: 'v1.6.1',
    summary: 'The stream reader panics on truncated frames.',
    reason: 'Update the Go module and regenerate any affected dependency metadata before merging.',
  },
  {
    id: 'PILOT-001', name: '@pilot/route-card', repo: dispatch, file: 'npm-shrinkwrap.json',
    ecosystem: 'npm', version: '1.3.2',
    summary: 'Route cards render unescaped stop labels.',
    reason: 'Version 1.3.3 fixes this issue. Regenerate the lockfile with npm instead of editing it by hand.',
  },
  {
    id: 'PILOT-005', name: 'registry.pilot.invalid/collector-base', repo: telemetry, file: 'Dockerfile',
    ecosystem: 'OCI', version: '1.7.3',
    summary: 'The collector image runs with unnecessary privileges.',
    reason: 'The only listed fix is 2.0.0. Check breaking changes before proposing a major upgrade.',
  },
];

const byId = id => document.getElementById(id);
const decisions = new Map();
const channels = document.querySelectorAll('#channels button');
let current = incidents[0];
let channel = 'Slack';

function status(item) {
  return decisions.get(item) ?? (item.fix ? 'Awaiting review' : 'Blocked');
}

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

// Long package names wrap after a slash or colon rather than mid-name.
function breakable(value) {
  return value.split(/(?<=[/:])/).flatMap((part, index) => (index ? [document.createElement('wbr'), part] : [part]));
}

// Confirms a change; the new content is already in place.
function flash(element) {
  if (element.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    element.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
}

function preview() {
  const action = { 'Awaiting review': 'Review proposed fix', Blocked: 'Investigate blocked fix' };
  const state = status(current);
  const task = action[state] ?? state;
  const formats = {
    Slack: `Slack message: ${task} · ${current.id}`,
    Teams: `Teams card: ${current.id} · Action: ${task}`,
    Jira: `Jira issue: [${current.id}] ${task}`,
  };
  byId('preview').textContent = formats[channel];
}

function render() {
  const state = status(current);
  const { id, name, repo, file, ecosystem, version, fix, summary, reason } = current;
  const pending = incidents.filter(item => status(item) === 'Awaiting review').length;
  const blocked = incidents.filter(item => !item.fix).length;
  byId('counts').textContent = `${pending} awaiting review · ${blocked} blocked · ${decisions.size} reviewed`;
  incidents.forEach((item, index) => {
    const button = byId('queue').children[index];
    button.setAttribute('aria-pressed', String(item === current));
    button.dataset.status = status(item);
    button.lastElementChild.textContent = status(item);
  });
  byId('verdict').textContent = pending ? `${pending} ${pending === 1 ? 'fix needs' : 'fixes need'} review`
    : blocked ? `${blocked} ${blocked === 1 ? 'fix stays' : 'fixes stay'} blocked` : 'All fixes reviewed';
  byId('component').replaceChildren(...breakable(name));
  byId('source').textContent = `${repo} · ${file}`;
  byId('summary').textContent = summary;
  byId('proposal').textContent = fix ? `Proposed update: ${version} to ${fix}` : `No safe patch for ${version}`;
  byId('reason').textContent = reason;
  byId('state').textContent = state;
  byId('approve').disabled = byId('reject').disabled = state !== 'Awaiting review';
  byId('timeline').replaceChildren(
    text('li', `Found ${ecosystem} version ${version} in ${file}.`),
    text('li', `Matched advisory ${id}.`),
    text('li', fix ? `Proposed ${fix} for review.` : 'Blocked automatic changes. Manual work required.'),
  );
  if (decisions.has(current)) byId('timeline').append(text('li', `${state} in this demo. Nothing was sent.`));
  preview();
  byId('announcement').textContent = `${id}: ${name}. ${state}. ${pending} awaiting review.`;
}

for (const item of incidents) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.incident = item.id;
  const title = document.createElement('strong');
  title.append(...breakable(item.name));
  button.append(title, text('span', `${item.id} · ${item.ecosystem}`), text('span', ''));
  button.onclick = () => {
    current = item;
    render();
    flash(document.querySelector('article'));
    // Stacked layout: the detail is below the queue. CSS makes the scroll instant under reduced motion.
    if (matchMedia('(max-width: 54rem)').matches) {
      byId('component').focus({ preventScroll: true });
      document.querySelector('article').scrollIntoView();
    }
  };
  byId('queue').append(button);
}

function decide(value) {
  if (status(current) !== 'Awaiting review') return;
  decisions.set(current, value);
  render();
  flash(byId('state'));
  byId('state').focus();
}

byId('approve').onclick = () => decide('Approved');
byId('reject').onclick = () => decide('Rejected');
byId('reset').onclick = () => {
  decisions.clear();
  current = incidents[0];
  channels[0].click();
  render();
  byId('announcement').textContent = `Demo reset. ${byId('counts').textContent}.`;
};
for (const button of channels) {
  button.onclick = () => {
    channel = button.textContent;
    for (const option of channels) option.setAttribute('aria-pressed', String(button === option));
    preview();
    flash(byId('preview'));
  };
}
render();
document.querySelector('main').hidden = false;

async function showMetrics() {
  const stats = byId('stats');
  stats.textContent = 'Loading scan metrics…';
  try {
    const response = await fetch('./metrics.json', { redirect: 'error', cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error('Scan unavailable');
    const { components, matches, checkedAt, url } = await response.json();
    const checked = Date.parse(checkedAt);
    const age = Date.now() - checked;
    if (![components, matches].every(n => Number.isSafeInteger(n) && n >= 0) ||
        typeof checkedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(checkedAt) ||
        !Number.isFinite(age) || age < 0 || typeof url !== 'string' ||
        !/^https:\/\/github\.com\/mukul-srv\/hour-zero\/actions\/runs\/[1-9]\d*$/.test(url)) {
      throw new Error('Invalid scan');
    }
    const stamp = new Date(checked).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    const expires = 12 * 60 * 60 * 1000 - age;
    const stale = () => { stats.textContent = `Stale scan · Last checked ${stamp}`; };
    if (expires <= 0) stale();
    else {
      stats.textContent = `${components} components · ${matches} matches · ${stamp}`;
      setTimeout(stale, expires);
    }
    byId('run').href = url;
    byId('run').hidden = false;
  } catch {
    stats.textContent = 'Real scan metrics unavailable. Try reloading later.';
    document.querySelector('footer').classList.add('quiet');
  }
}
showMetrics();
