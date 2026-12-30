import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inventory, isManifest } from '../platform/inventory.js';
import { verify, type Check } from './engine.js';
import { createRunner } from './runner.js';

const gitBin = process.platform === 'win32' ? 'C:/Program Files/Git/cmd/git.exe' : '/usr/bin/git';
const gitFlags = ['--no-replace-objects', '--no-optional-locks', '--no-lazy-fetch'];
const unsafePart = /^(?:\.git|\.hg|\.svn|git~1|(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?)$|[. ]$/i;

function snapshot(cwd: string, root: string, branch?: string) {
  const git = (...args: string[]) => execFileSync(gitBin, [...gitFlags, ...args], {
    cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  // A crew comparison reads committed branch objects directly, never a target working tree.
  if (git('rev-parse', '--show-prefix').trim() || (!branch && git('status', '--porcelain', '--untracked-files=all', '--ignored'))) {
    throw new Error('Use a clean, dedicated checkout without ignored files');
  }
  const ref = branch ? `refs/heads/${branch}` : 'HEAD';
  if (branch) git('check-ref-format', ref);
  const revision = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const files = new Map<string, string>();
  for (const entry of git('ls-tree', '-rz', revision).split('\0').filter(Boolean)) {
    const [metadata, path, ...extra] = entry.split('\t');
    if (!metadata || !path || extra.length || !/^100(644|755) blob (?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(metadata) ||
        /[\\:\p{Cc}\ufffd]/u.test(path) || path.split('/').some(part => !part || unsafePart.test(part)) || files.has(path)) {
      throw new Error('Unsupported checkout entry (links and submodules are not allowed)');
    }
    files.set(path, metadata);
  }
  mkdirSync(root);
  const ids = Array.from(files.values(), metadata => metadata.slice(12));
  const batch = execFileSync(gitBin, [...gitFlags, 'cat-file', '--batch'], {
    cwd, input: ids.map(id => `${id}\n`).join(''), maxBuffer: 128 * 1024 * 1024, timeout: 30_000, killSignal: 'SIGKILL',
  });
  let offset = 0;
  for (const [path, metadata] of files) {
    const newline = batch.indexOf(10, offset);
    const header = batch.toString('utf8', offset, newline);
    const size = Number(header.split(' ')[2]);
    const end = newline + 1 + size;
    if (newline < 0 || !Number.isSafeInteger(size) || size < 0 || header !== `${metadata.slice(12)} blob ${size}` || batch[end] !== 10) {
      throw new Error('Invalid Git blob response');
    }
    const dest = join(root, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, batch.subarray(newline + 1, end), { flag: 'wx', mode: metadata.startsWith('100755') ? 0o755 : 0o644 });
    offset = end + 1;
  }
  if (offset !== batch.length) throw new Error('Unexpected Git blob data');
  return { revision, files, root };
}

type Dependency = { path: string; name: string; from: string; to: string };

function confirmPin(root: string, dependency: Dependency, expected: string) {
  const { path, name } = dependency;
  const result = inventory({ [path]: readFileSync(join(root, path), 'utf8') });
  const pins = result.components.filter(c => c.name === name);
  if (result.warnings.length || pins.length !== 1 || pins[0]?.version !== expected) {
    throw new Error('Dependency version is ambiguous or does not match the approved transition');
  }
}

// Inventory coalesces identical components. Count installation paths too, including aliases.
type Manifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
type Install = Manifest & { name?: string; version?: string; link?: boolean };
function checkedManifest(tree: ReturnType<typeof snapshot>, name: string, expected: string) {
  if ([...tree.files.keys()].some(path => path !== 'package-lock.json' && /(?:^|\/)(?:package-lock|npm-shrinkwrap)\.json$/i.test(path))) {
    throw new Error('Multiple npm locks require review');
  }
  const manifest = JSON.parse(readFileSync(join(tree.root, 'package.json'), 'utf8')) as Manifest;
  const lock = JSON.parse(readFileSync(join(tree.root, 'package-lock.json'), 'utf8')) as {
    lockfileVersion: number; packages: Record<string, Install>;
  };
  const key = `node_modules/${name}`;
  const entries = Object.entries(lock.packages).filter(([path, item]) =>
    path === key || path.endsWith(`/${key}`) || item.name === name);
  const direct = lock.packages[key];
  if (![2, 3].includes(lock.lockfileVersion) || entries.length !== 1 || direct?.version !== expected || direct.link ||
      (direct.name !== undefined && direct.name !== name)) throw new Error('Expected one direct npm installation');
  const fields = ['dependencies', 'devDependencies'] as const;
  const field = fields.find(f => manifest[f]?.[name] === expected);
  if (!field || lock.packages['']?.[field]?.[name] !== expected ||
      fields.some(f => f !== field && (manifest[f]?.[name] !== undefined || lock.packages['']?.[f]?.[name] !== undefined))) {
    throw new Error('Inconsistent npm pin');
  }
  delete manifest[field]![name];
  return { manifest, field };
}

function confirmUpgrade(before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>, { dependency, changed }: ReturnType<typeof plan>['evidence']) {
  if (dependency?.path !== 'package-lock.json' || changed.length !== 2 || !changed.includes('package.json')) {
    throw new Error('Expected only a reviewed npm pin change');
  }
  const { name, from, to } = dependency;
  const stable = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
  if (![from, to].every(v => stable.test(v)) || from.split('.')[0] !== to.split('.')[0] ||
      from.localeCompare(to, 'en', { numeric: true }) >= 0 ||
      !isDeepStrictEqual(checkedManifest(before, name, from), checkedManifest(after, name, to))) {
    throw new Error('Only a same-major pin upgrade is eligible');
  }
}

// Only the trusted base chooses commands, image and the exact files a candidate may change.
function plan(before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) {
  const base = before.root;
  const candidate = after.root;
  const policy = '.hourzero.json';
  if (!before.files.has(policy)) throw new Error('Missing reviewed .hourzero.json on baseline');
  const raw = readFileSync(join(base, policy));
  const config = JSON.parse(raw.toString()) as { version: number; image: string; checks: Check[]; allowedFiles: string[]; dependency?: Dependency };
  if (config.version !== 1 || typeof config.image !== 'string' || !Array.isArray(config.checks) ||
      !Array.isArray(config.allowedFiles) || !config.allowedFiles.every(path => typeof path === 'string') ||
      Object.keys(config).some(key => !['version', 'image', 'checks', 'allowedFiles', 'dependency'].includes(key))) {
    throw new Error('Invalid verification policy');
  }
  const changed = [...new Set([...before.files.keys(), ...after.files.keys()])]
    .filter(path => before.files.get(path) !== after.files.get(path));
  if (!changed.length || changed.some(path => path === policy || path.startsWith('.github/') || !config.allowedFiles.includes(path))) {
    throw new Error('No change or candidate outside reviewed file scope');
  }
  const { dependency } = config;
  if ('dependency' in config || changed.some(isManifest)) {
    if (!dependency || !changed.includes(dependency.path) || !isManifest(dependency.path) ||
        !before.files.has(dependency.path) || !after.files.has(dependency.path) || dependency.from === dependency.to ||
        Object.keys(dependency).some(key => !['path', 'name', 'from', 'to'].includes(key))) {
      throw new Error('Expected a reviewed dependency transition for a changed manifest');
    }
    confirmPin(base, dependency, dependency.from);
    confirmPin(candidate, dependency, dependency.to);
  }
  if (config.checks.some(c => c.kind === 'repair' && (Number(c.baselineExit) < 3 || Number(c.baselineExit) >= 125))) {
    throw new Error('Choose a dedicated repair exit code (3–124), not a generic execution error');
  }
  const evidence = { ...(dependency ? { dependency } : {}), baseline: before.revision, candidate: after.revision, changed, image: config.image,
    policySha256: createHash('sha256').update(raw).digest('hex') };
  return { evidence, checks: config.checks };
}

function withSnapshots<T>(base: string, candidate: string, use: (review: ReturnType<typeof plan>, left: string, right: string) => T,
  branches?: { baseline: string; candidate: string }) {
  const stage = mkdtempSync(join(tmpdir(), 'hz-compare-'));
  try {
    const before = snapshot(base, join(stage, 'baseline'), branches?.baseline);
    const after = snapshot(candidate, join(stage, 'candidate'), branches?.candidate);
    const review = plan(before, after);
    if (branches) {
      execFileSync(gitBin, [...gitFlags, 'merge-base', '--is-ancestor', before.revision, after.revision], { cwd: base, timeout: 30_000 });
      confirmUpgrade(before, after, review.evidence);
    }
    return use(review, before.root, after.root);
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

export function comparisonPlan(base: string, candidate: string) {
  return withSnapshots(base, candidate, review => review);
}

function runComparison({ evidence, checks }: ReturnType<typeof plan>, left: string, right: string) {
  const run = createRunner(left, right, evidence.image);
  try {
    return { ...evidence, ...verify(checks, run) };
  } finally { run.close(); }
}

export function compare(base: string, candidate: string) {
  return withSnapshots(base, candidate, runComparison);
}

export function compareUpgrade(repo: string, baseline: string, candidate: string) {
  return withSnapshots(repo, repo, runComparison, { baseline, candidate });
}
