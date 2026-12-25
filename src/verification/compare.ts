import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inventory, isManifest } from '../platform/inventory.js';
import { verify, type Check } from './engine.js';
import { createRunner } from './runner.js';

function snapshot(cwd: string) {
  const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  if (git('rev-parse', '--show-prefix').trim() || git('status', '--porcelain', '--untracked-files=all', '--ignored')) {
    throw new Error('Use a clean, dedicated checkout without ignored files');
  }
  const revision = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const files = new Map<string, string>();
  for (const entry of git('ls-tree', '-rz', revision).split('\0').filter(Boolean)) {
    const [metadata, path, ...extra] = entry.split('\t');
    if (!metadata || !path || extra.length || !/^100(644|755) blob [a-f0-9]+$/.test(metadata) || /[\p{Cc}\ufffd]/u.test(path)) {
      throw new Error('Unsupported checkout entry (links and submodules are not allowed)');
    }
    files.set(path, metadata);
  }
  return { revision, files };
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

// Only the trusted base chooses commands, image and the exact files a candidate may change.
export function comparisonPlan(base: string, candidate: string) {
  const before = snapshot(base);
  const after = snapshot(candidate);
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

export function compare(base: string, candidate: string) {
  const { evidence, checks } = comparisonPlan(base, candidate);
  const run = createRunner(base, candidate, evidence.image);
  try {
    return { ...evidence, ...verify(checks, run) };
  } finally { run.close(); }
}
