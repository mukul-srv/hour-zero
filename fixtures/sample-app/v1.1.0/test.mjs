// Smoke test for the sample app. No dependencies, so it runs without an install.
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
