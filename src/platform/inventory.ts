import type { Component, Inventory } from './types.js';

type Add = (name: string, version: string) => void;
type Warn = (reason: string) => void;
type Parser = (text: string, add: Add, warn: Warn) => void;

function parserFor(path: string): [Component['ecosystem'], Parser] | undefined {
  const file = path.split(/[\\/]/).pop()!;
  if (file === 'package-lock.json' || file === 'npm-shrinkwrap.json') return ['npm', npm];
  if (/^requirements(?:[._-].+)?\.txt$/i.test(file)) return ['PyPI', python];
  if (file === 'pom.xml') return ['Maven', maven];
  if (file === 'go.mod') return ['Go', go];
  if (/^(?:Dockerfile|Containerfile)(?:\..+)?$|\.Dockerfile$/i.test(file) && !/\.dockerignore$/i.test(file)) return ['OCI', docker];
}

export function isManifest(path: string): boolean {
  return parserFor(path) !== undefined;
}

export function inventory(files: Record<string, string>): Inventory {
  const components: Component[] = [];
  const warnings = new Set<string>();
  for (const path of Object.keys(files).sort((a, b) => a.localeCompare(b, 'en'))) {
    const parser = parserFor(path);
    if (!parser) continue;
    const [ecosystem, parse] = parser;
    const seen = new Set<string>();
    const warn: Warn = reason => warnings.add(`${path}: ${reason}`);
    parse(files[path]!.replace(/^\uFEFF/, ''), (name, version) => {
      const key = JSON.stringify([name, version]);
      if (!seen.has(key)) components.push({ ecosystem, name, version, path });
      seen.add(key);
    }, warn);
    if (!seen.size) warn('No resolved components found');
  }
  if (!components.length) warnings.add('No inventory: no supported, resolved dependencies found');
  return { components, warnings: [...warnings] };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const npm: Parser = (text, add, warn) => {
  let lock: unknown;
  try {
    lock = JSON.parse(text);
  } catch {
    return warn('Invalid npm lockfile JSON');
  }
  if (!record(lock)) return warn('Invalid npm lockfile');
  const modern = 'packages' in lock;
  const pending = [modern ? lock.packages : lock.dependencies];
  while (pending.length) {
    const entries = pending.pop();
    if (!record(entries)) {
      warn('Missing or invalid npm lock entries');
      continue;
    }
    for (const [key, entry] of Object.entries(entries)) {
      if (modern && !key) continue;
      if (!record(entry)) {
        warn('Invalid npm package entry');
        continue;
      }
      if (!modern && 'dependencies' in entry) pending.push(entry.dependencies);
      const installed = modern ? /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key)?.[1] : key;
      if (!installed || entry.link) {
        warn('Skipped local or linked npm package');
        continue;
      }
      const name = entry.name ?? installed;
      if (typeof name === 'string' && /^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) &&
          typeof entry.version === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(entry.version)) {
        add(name, entry.version);
      } else warn('Unresolved npm package or version');
    }
  }
};

export const pythonName = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');

const python: Parser = (text, add, warn) => {
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const line = raw.split('#', 1)[0]!.trim();
    if (!line) continue;
    const [spec, marker] = line.split(';');
    const pin = /^([\w.-]+)(?:\[[\w., -]+\])?\s*==\s*(v?\d[\w.!+-]*)(?:\s+--hash=\S+)*$/i.exec(spec!.trim());
    if (!pin) {
      warn('Unpinned or unsupported Python requirement');
      continue;
    }
    if (marker !== undefined) warn('Python environment markers not evaluated');
    add(pythonName(pin[1]!), pin[2]!);
  }
};

const go: Parser = (text, add, warn) => {
  let block = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('//', 1)[0]!.trim();
    if (!line) continue;
    if (/^(?:replace|exclude)\b/.test(line)) warn('Go replacements and exclusions not applied');
    if (!block && !/^require\b/.test(line)) continue;
    if (!block && /^require\s*\($/.test(line)) {
      block = true;
      continue;
    }
    if (block && line === ')') {
      block = false;
      continue;
    }
    const pin = /^([\w.~/-]+)\s+v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/.exec(block ? line : line.replace(/^require\s+/, ''));
    if (pin) add(pin[1]!, `v${pin[2]}`);
    else warn('Unresolved Go requirement');
  }
  if (block) warn('Unclosed Go require block');
};

const maven: Parser = (text, add, warn) => {
  // Read only literal elements. No XML entity, parent or repository resolution.
  const xml = text.replace(/^\s*<\?xml[^>]*\?>/, '');
  const stack: string[] = [];
  const properties = new Map<string, string>();
  const dependencies: Map<string, string>[] = [];
  let value = '';
  for (const token of xml.matchAll(/<!--[\s\S]*?-->|<[^<>]*>|[^<]+|</g)) {
    const part = token[0];
    if (part.startsWith('<!--') && part.endsWith('-->')) continue;
    if (part.startsWith('<!')) return warn('Unsupported XML declaration or CDATA in POM');
    if (!part.startsWith('<')) {
      value += part;
      continue;
    }
    const tag = /^<(\/?)([\w.-]+)(?:\s[^>]*)?>$/.exec(part);
    if (!tag && !part.endsWith('/>')) return warn('Unsupported or malformed POM element');
    if (tag && tag[1]) {
      if (stack.pop() !== tag[2]) return warn('Malformed POM nesting');
      const fields = stack.at(-1) === 'dependency' && stack.length === 3 ? dependencies.at(-1)
        : stack.at(-1) === 'properties' && stack.length === 2 ? properties : undefined;
      if (fields) {
        if (fields.has(tag[2]!)) return warn('Duplicate Maven field or property');
        fields.set(tag[2]!, value.trim());
      }
    } else if (tag && !part.endsWith('/>')) {
      const name = tag[2]!;
      if (name === 'dependency') {
        if (stack.length === 2 && stack[0] === 'project' && stack[1] === 'dependencies') dependencies.push(new Map());
        else warn('Skipped Maven dependencies outside project/dependencies');
      }
      if (name === 'parent') warn('Maven parent not resolved');
      stack.push(name);
    }
    value = '';
  }
  if (stack.length) return warn('Unclosed Maven element');
  for (const dep of dependencies) {
    const group = dep.get('groupId') ?? '';
    const artifact = dep.get('artifactId') ?? '';
    const raw = dep.get('version') ?? '';
    const property = /^\$\{([\w.-]+)\}$/.exec(raw);
    const version = property ? properties.get(property[1]!) ?? '' : raw;
    if (/^[\w.-]+$/.test(group) && /^[\w.-]+$/.test(artifact) && /^[\w.+-]+$/.test(version) && !/^(LATEST|RELEASE)$/.test(version)) {
      add(`${group}:${artifact}`, version);
    } else warn('Unresolved Maven dependency or version');
  }
};

const docker: Parser = (text, add, warn) => {
  const stages = new Set(['scratch']);
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('#') && line.includes('<<')) return warn('Stopped at possible Dockerfile heredoc');
    if (!/^FROM\b/i.test(line)) continue;
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+([\w.-]+))?$/i.exec(line);
    if (!from) {
      warn('Unsupported Dockerfile FROM instruction');
      continue;
    }
    const ref = from[1]!;
    const internal = stages.has(ref.toLowerCase());
    if (from[2]) stages.add(from[2].toLowerCase());
    if (internal) continue;
    const image = /^((?:[\w.-]+:\d+\/)?[\w.-]+(?:\/[\w.-]+)*)(?::([\w.-]+))?(?:@(sha256:[\da-f]{64}))?$/i.exec(ref);
    const version = image?.[3] ?? image?.[2];
    if (image && version) add(image[1]!, version);
    else warn('Unresolved or untagged Dockerfile base image');
  }
};
