// Writes fixtures/sample-app/<tag>/{package.json,package-lock.json,test.mjs} from data/advisories.seed.json `releases`.
// The lockfiles are static fixtures. NEVER run npm ci or npm install against them (v0.9.0 pins a compromised version).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(readFileSync(join(root, 'data/advisories.seed.json'), 'utf8'));
const out = join(root, 'fixtures/sample-app');

const TEST = `// Smoke test for the sample app. No dependencies, so it runs without an install.
import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'));
let failed = 0;
for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
  const entry = lock.packages['node_modules/' + name];
  if (entry === undefined || entry.version !== range) { console.error('lockfile out of sync: ' + name); failed++; }
}
if (lock.packages[''].version !== pkg.version) { console.error('root version mismatch'); failed++; }
console.log(failed === 0 ? 'ok' : failed + ' failure(s)');
process.exit(failed === 0 ? 0 : 1);
`;

for (const [tag, release] of Object.entries(seed.releases)) {
  const version = tag.slice(1);
  const deps = {};
  const devDeps = {};
  const packages = {};
  for (const [name, { version: v, role }] of Object.entries(release.dependencies)) {
    (role === 'prod' ? deps : devDeps)[name] = v;
  }
  const pkg = {
    name: 'halcyon-status',
    version,
    private: true,
    description: 'Halcyon Status: sample product protected by Hour Zero. Static fixture.',
    type: 'module',
    scripts: { test: 'node test.mjs' },
    dependencies: deps,
    devDependencies: devDeps,
  };
  packages[''] = { name: pkg.name, version, dependencies: deps, devDependencies: devDeps };
  for (const [name, { version: v, role }] of Object.entries(release.dependencies).sort(([a], [b]) => a.localeCompare(b))) {
    packages[`node_modules/${name}`] = {
      version: v,
      resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${v}.tgz`,
      ...(role === 'dev' ? { dev: true } : {}),
      license: 'MIT',
    };
  }
  const lock = { name: pkg.name, version, lockfileVersion: 3, requires: true, packages };
  const dir = join(out, tag);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(dir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  writeFileSync(join(dir, 'test.mjs'), TEST);
  writeFileSync(join(dir, 'SUPPORT'), `${release.supportStatus}\n`);
}
console.log(`fixtures written to ${out}`);
