import { managedAdapters } from './managed.js';
import { checkVersion, extra } from './extra.js';

export type Run = (...argv: string[]) => string;
export type Files = Record<string, string>;

function requireTarget(ok: unknown): asserts ok {
  if (!ok) throw new Error('Expected one direct dependency and an exact resolved target');
}

function npm(files: Files, name: string, target: string, run: Run) {
  requireTarget(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name));
  const manifest = JSON.parse(files['package.json']!);
  const groups = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .filter(group => Object.hasOwn(manifest[group] ?? {}, name));
  const group = groups[0];
  requireTarget(groups.length === 1 && group && group !== 'peerDependencies' && !manifest.workspaces);
  const old = manifest[group][name];
  requireTarget(typeof old === 'string' && /^[~^]?\d+\.\d+\.\d+$/.test(old) && old !== target);
  const lock = JSON.parse(files['package-lock.json']!);
  requireTarget([2, 3].includes(lock.lockfileVersion) && lock.packages?.['']?.[group]?.[name] === old);
  checkVersion(old.replace(/^[~^]/, ''), target, true);
  checkVersion(lock.packages[`node_modules/${name}`]?.version, target, true);
  // Pass the key as data: npm pkg set interprets dots as property separators.
  run('node', '-e', `const fs=require('node:fs'), p=require('./package.json');
    p[process.argv[1]][process.argv[2]]=process.argv[3];
    fs.writeFileSync('package.json', JSON.stringify(p,null,2)+'\\n')`, group, name, target);
  run('npm', 'install', '--package-lock-only', '--offline', '--ignore-scripts', '--no-audit', '--no-fund');
  const packages = JSON.parse(run('cat', 'package-lock.json')).packages;
  requireTarget(JSON.parse(run('cat', 'package.json'))[group][name] === target &&
    packages[''][group][name] === target && packages[`node_modules/${name}`]?.version === target &&
    !packages[`node_modules/${name}`].link);
}

function python(files: Files, name: string, target: string, run: Run) {
  const normalize = (s: string) => s.toLowerCase().replace(/[-_.]+/g, '-');
  requireTarget(/^[a-zA-Z0-9](?:[a-zA-Z0-9_.-]*[a-zA-Z0-9])?$/.test(name));
  function pin(text: string) {
    const matches: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim() || line.trimStart().startsWith('#')) continue;
      const match = /^([a-zA-Z0-9_.-]+)==(\d+(?:\.\d+)*)$/.exec(line);
      requireTarget(match);
      if (normalize(match[1]!) === normalize(name)) matches.push(line);
    }
    requireTarget(matches.length === 1);
    return matches[0]!;
  }
  const old = pin(files['requirements.in']!);
  requireTarget(pin(files['requirements.txt']!).split('==')[1] === old.split('==')[1] && !old.endsWith(`==${target}`));
  checkVersion(old.split('==')[1]!, target);
  run('python', '-I', '-c', `import pathlib,sys
p=pathlib.Path('requirements.in')
lines=p.read_bytes().splitlines(True)
a,b=[x.encode() for x in sys.argv[1:]]
p.write_bytes(b''.join(x.replace(a,b) if x.rstrip(b'\\r\\n')==a else x for x in lines))`, old, `${old.split('==')[0]}==${target}`);
  run('uv', 'pip', 'compile', '--offline', '--no-config', '--no-index', '--find-links=/wheels',
    '--only-binary=:all:', '--no-header', '--no-annotate', 'requirements.in', '-o', 'requirements.txt');
  for (const file of Object.keys(files)) requireTarget(pin(run('cat', file)).endsWith(`==${target}`));
}

function go(files: Files, name: string, target: string, run: Run) {
  requireTarget(/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/.test(name));
  const tool = (...args: string[]) => run('env', 'GOTOOLCHAIN=local', 'GOPROXY=off', 'GOWORK=off', 'go', ...args);
  const cmd = (...args: string[]) => tool('mod', ...args);
  function version() {
    const mod = JSON.parse(cmd('edit', '-json'));
    const matches = mod.Require?.filter((r: { Path: string }) => r.Path === name);
    requireTarget(!mod.Replace?.length && !mod.Exclude?.length && matches?.length === 1 && !matches[0].Indirect);
    return matches[0].Version;
  }
  checkVersion(version(), target);
  cmd('edit', `-require=${name}@${target}`);
  const result = JSON.parse(cmd('download', '-json', `${name}@${target}`));
  requireTarget(result.Path === name && result.Version === target && !result.Error && version() === target);
  const selected = JSON.parse(tool('list', '-mod=readonly', '-m', '-json', name));
  requireTarget(selected.Path === name && selected.Version === target && !selected.Replace);
  const sums = run('cat', 'go.sum').split(/\r?\n/);
  for (const [suffix, hash] of [['', result.Sum], ['/go.mod', result.GoModSum]]) {
    requireTarget(/^h1:[A-Za-z0-9+/=]+$/.test(hash) && sums.includes(`${name} ${target}${suffix} ${hash}`));
  }
}

export const adapters = {
  ...extra,
  ...managedAdapters,
  npm: { paths: ['package.json', 'package-lock.json'], update: npm },
  python: { paths: ['requirements.in', 'requirements.txt'], update: python },
  go: { paths: ['go.mod', 'go.sum'], update: go },
};
