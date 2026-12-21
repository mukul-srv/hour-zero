// Usage: node scripts/assert-invariants.mjs <ledger.jsonl> <awareness-before.txt>
// Asserts I1 to I5 after a kill -9 and restart. Exits 1 on the first failure.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const [ledgerPath, beforePath] = process.argv.slice(2);
const lines = (p) => readFileSync(p, 'utf8').split('\n').filter((l) => l.endsWith('}'));
const entries = lines(ledgerPath).map((l) => JSON.parse(l));
const fail = (m) => {
  console.error(`FAIL ${m}`);
  process.exit(1);
};
const verify = (p) => spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'verify-ledger', p], { encoding: 'utf8' });

const awareness = entries.filter((e) => e.type === 'awareness');
const ids = awareness.map((e) => e.advisoryId);
if (new Set(ids).size !== ids.length) fail('I1: more than one awareness entry for an advisory');
const before = lines(beforePath);
const now = new Set(lines(ledgerPath));
for (const line of before) if (!now.has(line)) fail('I1/I3: an awareness entry changed after restart (not byte-for-byte equal)');
console.log(`ok I1: ${awareness.length} awareness entries, ${before.length} saved from before the kill are byte-identical`);

const base = awareness[0];
if (!base || Date.parse(base.recordedAt) !== Date.parse(JSON.parse(before[0]).recordedAt)) fail('I2: clock start moved');
console.log('ok I2: clock start unchanged');

if (entries.filter((e) => e.type === 'resume').length < 1) fail('I3: no resume entry');
if (verify(ledgerPath).status !== 0) fail('I3: chain invalid after restart');
console.log('ok I3: resume entry appended, chain valid');

for (const m of entries.filter((e) => e.type === 'merge')) {
  if (m.actor !== 'verifier' || m.payload.mergeAllowed !== true) fail('I4: bad merge entry');
}
console.log('ok I4: every merge written by verifier with mergeAllowed');

const tampered = `${ledgerPath}.tampered`;
const all = lines(ledgerPath);
all[1] = all[1].replace(/"actor":"[a-z]+"/, '"actor":"scribe"').replace('"type":"exposure"', '"type":"note"');
writeFileSync(tampered, `${all.join('\n')}\n`);
copyFileSync(`${ledgerPath}.head`, `${tampered}.head`);
if (verify(tampered).status === 0) fail('I5: tampered ledger passed verification');
console.log('ok I5: verify-ledger rejects an edited ledger');
