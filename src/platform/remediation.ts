import { createHash } from 'node:crypto';
import { cmpVersion, parts } from '../sample/semver.js';
import type { Finding, Proposal, Snapshot } from './types.js';

const stable = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalize = (s: string) => s.toLowerCase().replace(/[-_.]+/g, '-');

function choose(f: Finding) {
  const strip = (v: string) => f.ecosystem === 'Go' ? v.replace(/^v/, '') : v;
  const current = strip(f.version);
  if (!stable.test(current)) return;
  const [major, minor] = parts(current);
  return f.fixes.map(strip).filter(v => {
    if (!stable.test(v) || cmpVersion(v, current) <= 0) return false;
    const [nextMajor, nextMinor] = parts(v);
    return major === nextMajor && (major !== 0 || minor === nextMinor);
  }).sort(cmpVersion)[0];
}

// Return the byte-independent string offset of the version, never a global substitution.
function npmPin(text: string, f: Finding) {
  if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(f.name) || text.includes('\\')) return;
  let pkg;
  try { pkg = JSON.parse(text); } catch { return; }
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];
  if (!sections.some(key => Object.hasOwn(pkg?.[key] ?? {}, f.name) && pkg[key][f.name] === f.version)) return;
  const keys = [...text.matchAll(new RegExp(`"${literal(f.name)}"\\s*:`, 'g'))];
  if (keys.length !== 1) return;
  const start = keys[0]!.index + keys[0]![0].length;
  const pin = /^\s*"([^"]+)"/.exec(text.slice(start));
  if (pin?.[1] === f.version) return start + pin[0].length - f.version.length - 1;
}

function mavenPin(text: string, f: Finding) {
  if (!/^[\w.-]+:[\w.-]+$/.test(f.name) || /<!|<\?(?!xml\s)/.test(text)) return;
  const [group, artifact] = f.name.split(':').map(literal);
  const coords = `<groupId>\\s*${group}\\s*</groupId>\\s*<artifactId>\\s*${artifact}\\s*</artifactId>`;
  if ([...text.matchAll(new RegExp(coords, 'g'))].length !== 1) return;
  const pin = new RegExp(`<dependency>\\s*${coords}\\s*<version>\\s*(${literal(f.version)})\\s*</version>`, 'd').exec(text);
  return pin?.indices?.[1]?.[0];
}

function linePin(text: string, f: Finding) {
  const hits: { offset: number; version: string }[] = [];
  let offset = 0;
  let block = false;
  for (const line of text.split('\n')) {
    let match;
    if (f.ecosystem === 'PyPI') {
      match = /^\s*([\w.-]+)\s*==\s*([^\s#]+)(?:\s+#.*)?$/d.exec(line.trimEnd());
      const name = /^\s*([\w.-]+)/.exec(line)?.[1];
      if (!name || normalize(name) !== normalize(f.name)) match = null;
      else if (!match) return;
    } else if (f.ecosystem === 'Go') {
      if (/^\s*require\s*\(\s*$/.test(line)) block = true;
      if (/^\s*\)/.test(line)) block = false;
      match = block ? /^\s*([\w./-]+)\s+v(\S+)(?:\s+\/\/.*)?$/d.exec(line.trimEnd())
        : /^\s*require\s+([\w./-]+)\s+v(\S+)(?:\s+\/\/.*)?$/d.exec(line.trimEnd());
      if (match?.[1] !== f.name) match = null;
    } else if (f.ecosystem === 'OCI') {
      match = /^\s*FROM\s+([\w./-]+(?::\d+\/[\w./-]+)?):([^\s@]+)(?:\s+AS\s+[\w.-]+)?\s*$/di.exec(line);
      if (match?.[1] !== f.name) match = null;
    }
    if (match) hits.push({ offset: offset + match.indices![2]![0], version: match[2]! });
    offset += line.length + 1;
  }
  const current = f.ecosystem === 'Go' ? f.version.replace(/^v/, '') : f.version;
  if (hits.length === 1 && hits[0]!.version === current) return hits[0]!.offset;
}

function diff(path: string, text: string, updated: string, index: number) {
  const before = text.split('\n');
  const after = updated.split('\n');
  const terminated = text.endsWith('\n');
  if (terminated) before.pop();
  const start = Math.max(index - 3, 0);
  const end = Math.min(index + 4, before.length);
  const range = `${start + 1},${end - start}`;
  const lines = [`--- a/${path}`, `+++ b/${path}`, `@@ -${range} +${range} @@`];
  for (let i = start; i < end; i++) {
    const marker = !terminated && i === before.length - 1 ? ['\\ No newline at end of file'] : [];
    if (i === index) lines.push(`-${before[i]}`, ...marker, `+${after[i]}`, ...marker);
    else lines.push(` ${before[i]}`, ...marker);
  }
  return lines.join('\n') + '\n';
}

function regression(path: string, updated: string) {
  const digest = createHash('sha256').update(updated).digest('hex');
  return `// Save as check.cjs and run with node from the repository root.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = ${JSON.stringify(path)};
const { resolve } = require('node:path');
if (fs.realpathSync(path) !== resolve(path)) throw Error('Unexpected symlink');
const actual = createHash('sha256').update(fs.readFileSync(path)).digest('hex');
if (actual !== '${digest}') throw Error('Expected the reviewed pin change only');
`;
}

const manifests = {
  PyPI: /^requirements(?:[._-][\w.-]+)?\.txt$/i,
  Go: /^go\.mod$/,
  Maven: /^pom\.xml$/,
  OCI: /^(?!.*\.dockerignore$)(?:(?:Dockerfile|Containerfile)(?:\.[\w.-]+)?|[\w.-]+\.Dockerfile)$/i,
  npm: /^package\.json$/,
};

function blocked(reason: string): Proposal {
  return { status: 'blocked', reason, rollback: 'No change proposed; keep the current revision.' };
}

export function propose(snapshot: Snapshot, finding: Finding): Proposal {
  const { ecosystem, path, version } = finding;
  const segments = path.split('/');
  if (segments.some(s => !/^[\w.-]+$/.test(s) || s.endsWith('.') || s.toLowerCase() === '.git' ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)) ||
      !Object.hasOwn(snapshot.files, path)) return blocked('Unsafe or missing snapshot path.');
  if (ecosystem === 'npm' && Object.keys(snapshot.files).some(p => /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(p))) {
    return blocked('Regenerate the lockfile with the package manager; do not hand-edit resolved versions or integrity data.');
  }
  const text = snapshot.files[path]!;
  if (!Object.hasOwn(manifests, ecosystem) || !manifests[ecosystem].test(segments.at(-1)!) ||
      /\r(?!\n)|\p{Bidi_Control}|\p{Zl}|\p{Zp}|(?![\t\r\n])\p{Cc}/u.test(text)) {
    return blocked('Unsupported or unsafe manifest.');
  }
  const next = choose(finding);
  if (!next) return blocked('No newer compatible stable fix; review version ranges and breaking changes manually.');
  if ((ecosystem === 'Go' && /^[^\S\n]*(replace|exclude)\b/m.test(text)) ||
      (ecosystem === 'OCI' && /<<|[\\`]\s*\n/.test(text)) ||
      (ecosystem === 'PyPI' && /\\\s*\n/.test(text))) return blocked('Complex manifest requires manual review.');
  const offset = ecosystem === 'Maven' ? mavenPin(text, finding)
    : ecosystem === 'npm' ? npmPin(text, finding) : linePin(text, finding);
  if (offset === undefined) return blocked('Expected one unambiguous exact pin matching the finding.');
  const current = ecosystem === 'Go' ? version.replace(/^v/, '') : version;
  const updated = text.slice(0, offset) + next + text.slice(offset + current.length);
  const index = text.slice(0, offset).split('\n').length - 1;
  const patch = diff(path, text, updated, index);
  if (/:\/\/|(?:password|secret|token|api[_-]?key|authorization|credential|private[_-]?key)\b|(?:ghp_|github_pat_|sk-)[\w-]+/i.test(patch)) {
    return blocked('Patch context may contain sensitive data. Prepare the change privately.');
  }
  return {
    status: 'review', target: ecosystem === 'Go' ? `v${next}` : next,
    reason: 'Lowest newer compatible advisory fix. Review compatibility and regenerate any affected dependency metadata before merging.',
    patch, regression: regression(path, updated),
    rollback: 'Reverse the reviewed patch with git apply -R fix.patch and restore related lockfiles or checksums from the original revision.',
  };
}
