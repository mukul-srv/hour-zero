// Archaeologist: per-release exposure from the lockfile of each tag, plus static signals from the tag's files.
// Static analysis only, no install, no network.
import type { Advisory, BaseImages, ExposureReport, Reachability, Vendored } from '../contracts/types.js';
import { defaultSource, isDockerfile, isPackageJson, isScript, loadSupport, type LockfileSource, type LockPackage } from '../sample/source.js';
import type { TreeFile } from '../sample/git.js';
import { affectedVersion, cmpVersion, inRange, major, validVersion } from '../sample/semver.js';

export { cmpVersion } from '../sample/semver.js';

export interface ArchaeologistOptions {
  source?: LockfileSource;
  support?: Record<string, 'supported' | 'end-of-support'>;
}

/**
 * Fix target for one resolved version: the `fixed` bound of the range that holds it.
 * requiresMajor = the target is on another major line. noBackport = the advisory has no fixed
 * version on the resolved version's own major line.
 */
export function fixHintFor(advisory: Advisory, resolved: string): ExposureReport['fixHint'] {
  const range = advisory.affected.find((r) => r.fixed !== undefined && inRange(resolved, r) && affectedVersion(advisory, r.fixed) === false);
  if (range?.fixed === undefined) return undefined;
  const requiresMajor = major(range.fixed) !== major(resolved);
  return { targetVersion: range.fixed, requiresMajor, ...(requiresMajor ? { noBackport: true } : {}) };
}

/** Every install of `name` in a v2/v3 lockfile, including nested ones (`node_modules/a/node_modules/name`). */
export function installsOf(packages: Record<string, LockPackage>, name: string): Array<{ path: string; pkg: LockPackage }> {
  const suffix = `node_modules/${name}`;
  return Object.entries(packages)
    .filter(([path, pkg]) => pkg.name !== undefined ? path.includes('node_modules/') && pkg.name === name : path === suffix || path.endsWith(`/${suffix}`))
    .map(([path, pkg]) => ({ path, pkg }));
}

const isDev = (pkg: LockPackage): boolean => pkg.dev === true || pkg.devOptional === true;

// Comments and regex literals are matched so that quotes and keywords inside them are not read as code.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<=[=(,:[!&|?{};]\s*)\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`|[A-Za-z_$][\w$]*|\S/g;

const literal = (token: string | undefined): string | undefined =>
  token !== undefined && token.length > 1 && /^['"`]/.test(token) && !(token.startsWith('`') && token.includes('${')) ? token.slice(1, -1) : undefined;

/** Module specifiers of `import`, `export from`, `require()` and `import()`; `computed` = a non-literal require/import(). */
export function importsOf(code: string): { specifiers: string[]; computed: boolean } {
  const tokens = (code.match(TOKEN) ?? []).filter((t) => !t.startsWith('//') && !t.startsWith('/*'));
  const specifiers: string[] = [];
  let computed = false;
  tokens.forEach((t, i) => {
    if (t !== 'from' && t !== 'import' && t !== 'require') return;
    const call = tokens[i + 1] === '(' && t !== 'from';
    const spec = literal(tokens[call ? i + 2 : i + 1]);
    // `require` needs the call form; `require('a' + b)` is computed.
    if (spec !== undefined && (call ? tokens[i + 3] === ')' || tokens[i + 3] === ',' : t !== 'require')) specifiers.push(spec);
    else if (call) computed = true;
  });
  return { specifiers, computed };
}

const NO_TREE = 'The files at this tag could not be read (no git clone).';
const MAX_FILES = 20;

function reachabilityOf(name: string, files: TreeFile[] | undefined, copies: Vendored['copies']): Reachability {
  const caveat = 'Import signal from a text scan of JS/TS, not call-graph proof; exposure status is unchanged. Transitive packages are normally not imported directly.';
  const unknown = (why: string): Reachability => ({ signal: 'unknown', files: [], note: `${why} ${caveat}` });
  if (files === undefined) return unknown(NO_TREE);
  // A vendored copy of the package importing itself is not the app importing it.
  const own = copies.map((c) => c.path.slice(0, -'package.json'.length)).filter((dir) => dir !== '');
  const scripts = files.filter((f) => isScript(f.path) && !own.some((dir) => f.path.startsWith(dir)));
  if (scripts.length === 0) return unknown('No JS/TS source at this tag.');
  const scanned = scripts.map((f) => ({ path: f.path, ...importsOf(f.text) }));
  const hits = scanned.filter((f) => f.specifiers.some((s) => s === name || s.startsWith(`${name}/`))).map((f) => f.path);
  const computed = scanned.filter((f) => f.computed).length;
  const note = [
    hits.length > 0 ? `Imported by ${hits.length} of ${scripts.length} source files.` : `Not imported by any of ${scripts.length} source files.`,
    ...(computed > 0 ? [`${computed} files have a non-literal require/import() that was not resolved.`] : []),
    caveat,
  ].join(' ');
  return { signal: hits.length > 0 ? 'imported' : 'not-imported', files: hits.slice(0, MAX_FILES), note };
}

function vendoredOf(advisory: Advisory, files: TreeFile[] | undefined): Vendored {
  const caveat = 'Copies without a package.json are not detected. No automatic fix.';
  if (files === undefined) return { result: 'unknown', copies: [], note: `${NO_TREE} ${caveat}` };
  let unreadable = 0;
  const copies = files
    .filter((f) => isPackageJson(f.path))
    .flatMap((f) => {
      try {
        const { name, version } = JSON.parse(f.text.replace(/^\uFEFF/, '')) as { name?: unknown; version?: unknown };
        if (name !== advisory.package.name) return [];
        const hit = affectedVersion(advisory, version);
        if (hit === undefined) unreadable++;
        return hit && typeof version === 'string' ? [{ path: f.path, version }] : [];
      } catch {
        unreadable++;
        return [];
      }
    });
  const note = unreadable > 0 ? `${unreadable} package.json files could not be assessed. ${caveat}` : caveat;
  // An unparsed package.json could be the copy: do not claim none.
  return { result: copies.length > 0 ? 'found' : unreadable > 0 ? 'unknown' : 'none-found', copies, note };
}

/** FROM images of one Dockerfile; build stages and `scratch` are not images. */
export function fromImages(text: string): Array<{ image: string; pinned: boolean }> {
  const stages = new Set<string>(['scratch']);
  const images: Array<{ image: string; pinned: boolean }> = [];
  for (const line of text.replace(/\\\r?\n/g, ' ').split('\n')) {
    const [, image, stage] = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line) ?? [];
    if (image === undefined) continue;
    if (!stages.has(image.toLowerCase())) images.push({ image, pinned: /@sha256:[0-9a-f]{64}$/i.test(image) });
    if (stage !== undefined) stages.add(stage.toLowerCase());
  }
  return images;
}

function baseImagesOf(files: TreeFile[] | undefined): BaseImages {
  const caveat = 'Inventory of Dockerfile FROM lines, not a CVE scan.';
  if (files === undefined) return { result: 'unknown', images: [], note: `${NO_TREE} ${caveat}` };
  const dockerfiles = files.filter((f) => isDockerfile(f.path));
  const images = dockerfiles.flatMap((f) => fromImages(f.text).map((i) => ({ dockerfile: f.path, ...i })));
  return { result: 'listed', images, note: `${dockerfiles.length} Dockerfiles at this tag. ${caveat}` };
}

/** Pure for a fixed source: same input, same output. */
export function analyseRelease(advisory: Advisory, tag: string, opts: ArchaeologistOptions = {}): ExposureReport {
  const source = opts.source ?? defaultSource();
  const report = analyseLockfile(advisory, tag, { ...opts, source });
  const files = source.files?.(tag);
  const vendored = vendoredOf(advisory, files);
  const reachability = report.status === 'not-exposed' ? undefined : reachabilityOf(advisory.package.name, files, vendored.copies);
  return { ...report, ...(reachability === undefined ? {} : { reachability }), vendored, baseImages: baseImagesOf(files) };
}

function analyseLockfile(advisory: Advisory, tag: string, opts: ArchaeologistOptions & { source: LockfileSource }): ExposureReport {
  const { source } = opts;
  const support = (opts.support ?? loadSupport())[tag] ?? 'end-of-support';
  const base = { advisoryId: advisory.canonicalId, tag, support };
  const name = advisory.package.name;
  const found = source.read(tag);
  if (found === undefined) {
    return { ...base, status: 'unknown', evidence: { lockfilePath: 'package-lock.json', commit: 'unknown', note: `no lockfile found for ${tag}` } };
  }
  const evidence = { lockfilePath: found.lockfilePath, commit: found.commit };
  if (!found.lock || ![2, 3].includes(found.lock.lockfileVersion)) {
    return { ...base, status: 'unknown', evidence: { ...evidence, note: `lockfileVersion ${found.lock?.lockfileVersion} not supported (need 2 or 3)` } };
  }
  const { packages } = found.lock;
  const isRecord = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value);
  if (!isRecord(packages) || !Object.values(packages).every(isRecord)) {
    return { ...base, status: 'unknown', evidence: { ...evidence, note: 'Missing or malformed lockfile packages' } };
  }
  const installs = installsOf(packages, name);
  if (installs.length === 0) {
    return { ...base, status: 'not-exposed', evidence: { ...evidence, note: `${name} is not in the lockfile` } };
  }
  const assessed = installs.map((i) => ({ ...i, hit: affectedVersion(advisory, i.pkg.version) }));
  const hits = assessed.filter((i) => i.hit);
  const uncertain = assessed.find((i) => i.hit === undefined);
  if (!hits.length && uncertain) {
    const note = !validVersion(uncertain.pkg.version)
      ? `Missing or invalid npm version for ${name}: ${uncertain.pkg.version}`
      : `Cannot exclude ${name}@${uncertain.pkg.version}: ${advisory.unsupportedEvidence?.join('; ') || 'missing or invalid advisory version evidence'}`;
    return { ...base, status: 'unknown', evidence: { ...evidence, entryPath: uncertain.path, note } };
  }
  if (hits.length === 0) {
    const versions = installs.map((i) => i.pkg.version).join(', ');
    return {
      ...base,
      status: 'not-exposed',
      resolvedVersion: installs[0]!.pkg.version!,
      role: installs.some((i) => !isDev(i.pkg)) ? 'prod' : 'dev',
      evidence: { ...evidence, entryPath: installs[0]!.path, note: `${name}@${versions} matches no listed version or affected range` },
    };
  }
  // Report the lowest exposed install: it needs the furthest move. Prod wins over dev for the role.
  const worst = [...hits].sort((a, b) => cmpVersion(a.pkg.version!, b.pkg.version!))[0]!;
  const role = hits.some((i) => !isDev(i.pkg)) ? 'prod' : 'dev';
  const fixHint = uncertain ? undefined : fixHintFor(advisory, worst.pkg.version!);
  const note =
    role === 'dev'
      ? `${name}@${worst.pkg.version} is build tooling: present in the build environment, not in the shipped artifact. A human decides what that means for reporting.`
      : `${name}@${worst.pkg.version} ships in the production artifact.`;
  return {
    ...base,
    status: 'exposed',
    role,
    resolvedVersion: worst.pkg.version!,
    evidence: { ...evidence, entryPath: worst.path, note: note + (hits.length > 1 ? ` ${hits.length} exposed installs.` : '') + (uncertain ? ` Unresolved install: ${uncertain.path}.` : '') },
    ...(fixHint === undefined ? {} : { fixHint }),
  };
}

export function analyseAll(advisory: Advisory, tags: string[], opts: ArchaeologistOptions = {}): ExposureReport[] {
  const resolved = { source: opts.source ?? defaultSource(), support: opts.support ?? loadSupport() };
  return tags.map((tag) => analyseRelease(advisory, tag, resolved));
}
