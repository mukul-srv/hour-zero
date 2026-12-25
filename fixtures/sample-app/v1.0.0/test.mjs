// Smoke test for the sample app. No dependencies, so it runs without an install.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { overallStatus } from './status.mjs';

assert.equal(overallStatus(['operational', 'operational']), 'operational');
assert.equal(overallStatus(['operational', 'degraded']), 'degraded');
assert.equal(overallStatus(['degraded', 'outage']), 'outage', 'outage takes priority');
assert.equal(overallStatus([]), 'unknown');
assert.equal(overallStatus(['operational', 'missing']), 'unknown');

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
