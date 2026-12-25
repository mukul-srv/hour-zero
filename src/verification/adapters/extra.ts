import type { Files, Run } from './native.js';

export function checkVersion(old: string, target: string, allowEqual = false) {
  const parts = (s: string) => {
    if (typeof s !== 'string' || !/^v?\d+(?:\.\d+)*$/.test(s) || s.length > 128) throw new Error('Expected stable version');
    return s.replace(/^v/, '').split('.').map(BigInt);
  };
  const a = parts(old), b = parts(target);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const delta = (b[i] ?? 0n) - (a[i] ?? 0n);
    if (delta > 0n) return;
    if (delta < 0n) break;
  }
  if (allowEqual && a.join('.') === b.join('.')) return;
  throw new Error('Refusing downgrade or unchanged pin');
}

// Use the image's standard-library parsers, not regexes over arbitrary TOML or
// JSON. Check both staged files again after the native resolver runs.
const prelude = String.raw`
import json, pathlib, re, sys
name, target, mode = sys.argv[1:]
def check(ok):
    if not ok: raise ValueError('Expected one direct pin and matching lock')
def verify(pin, resolved):
    check(re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}', pin, re.ASCII))
    check(resolved == pin)
    if mode == 'check': check(pin == target)
    print(pin)
`;

const cargo = prelude + String.raw`
import tomllib
path = pathlib.Path('Cargo.toml')
text = path.read_bytes().decode()
m = tomllib.loads(text)
check('package' in m and not {'workspace','patch','replace','target'} & m.keys())
check('workspace' not in m['package'] and m['package']['name'] != name)
groups = ['dependencies','dev-dependencies','build-dependencies']
for g in groups:
    for dep in m.get(g, {}).values():
        check(isinstance(dep, str) or set(dep) <= {'version','features','default-features','optional'})
[group] = [g for g in groups if name in m.get(g, {})]
pin = m[group][name]
check(isinstance(pin, str) and pin.startswith('='))
lock = tomllib.loads(pathlib.Path('Cargo.lock').read_text())
[pkg] = [p for p in lock['package'] if p['name'] == name]
check(pkg.get('source') == 'registry+https://github.com/rust-lang/crates.io-index')
verify(pin[1:], pkg['version'])
if mode == 'edit':
    pattern = r'(?m)^([ \t]*' + re.escape(name) + r'''[ \t]*=[ \t]*["'])''' + re.escape(pin)
    updated, count = re.subn(pattern, lambda x: x[1] + '=' + target, text)
    m[group][name] = '=' + target
    check(count == 1 and tomllib.loads(updated) == m)
    path.write_bytes(updated.encode())
    pathlib.Path('src').mkdir()
    pathlib.Path('src/lib.rs').touch()
`;

const composer = prelude + String.raw`
def unique(pairs):
    obj = dict(pairs)
    check(len(obj) == len(pairs))
    return obj
def load(path): return json.loads(path.read_bytes(), object_pairs_hook=unique)
path = pathlib.Path('composer.json')
m = load(path)
check(not {'repositories','replace','provide'} & m.keys() and m.get('name','').lower() != name)
[group] = [g for g in ['require','require-dev'] for key in m.get(g,{}) if key.lower() == name]
lock = load(pathlib.Path('composer.lock'))
[pkg] = [p for g in ['packages','packages-dev'] for p in lock.get(g,[]) if p['name'].lower() == name]
check(pkg['name'] == name and pkg.get('type') != 'composer-plugin')
check(group == 'require-dev' or pkg in lock['packages'])
verify(m[group][name], pkg['version'].removeprefix('v'))
if mode == 'edit':
    m[group][name] = target
    path.write_text(json.dumps(m, indent=4) + '\n')
`;

function update(script: string, pattern: RegExp, resolve: (run: Run, name: string, target: string) => void) {
  return (files: Files, name: string, target: string, run: Run) => {
    if (!pattern.test(name)) throw new Error('Invalid dependency');
    const inspect = (mode: string) => run('python', '-I', '-c', script, name, target, mode).trim();
    checkVersion(inspect('edit'), target);
    resolve(run, name, target);
    if (inspect('check') !== target) throw new Error('Unexpected resolved version');
    for (const file of Object.keys(files)) {
      if (run('cat', file) === files[file]) throw new Error('Unchanged output');
    }
  };
}

export const extra = {
  cargo: { paths: ['Cargo.toml', 'Cargo.lock'], update: update(cargo, /^[A-Za-z0-9][A-Za-z0-9_-]*$/, (run, name, target) => {
    run('cargo', 'update', '--offline', '-p', name, '--precise', target);
  }) },
  composer: { paths: ['composer.json', 'composer.lock'], update: update(composer, /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/, (run, name) => {
    run('env', 'COMPOSER_DISABLE_NETWORK=1', 'composer', 'update', name, '--no-install', '--no-plugins', '--no-scripts', '--no-interaction', '--no-audit');
  }) },
};
