import { readFileSync } from 'node:fs';
import { saveEvidence } from './evidence.js';
import { remediate } from './remediate.js';
import { suggest } from './suggest.js';
import { compare } from './compare.js';
import { discover } from './discovery.js';

const [command, base, candidate, ...extra] = process.argv.slice(2);
try {
  if (command === 'discover' && base && !candidate) {
    console.log(JSON.stringify(await discover(base), null, 2));
  } else if (command === 'suggest' && base && !candidate) {
    console.log(JSON.stringify(await suggest(base), null, 2));
  } else if (command === 'remediate' && base && candidate && !extra.length) {
    const result = await remediate(base, JSON.parse(readFileSync(candidate, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    // A successful draft is still review-only; only compare can verify a candidate.
  } else if (command === 'compare' && base && candidate && extra.length <= 1) {
    const report = compare(base, candidate);
    if (extra[0]) saveEvidence(extra[0], report);
    console.log(JSON.stringify(report, null, 2));
    if (report.decision !== 'VERIFIED') process.exitCode = 1;
  } else {
    throw new Error('Expected discover ROOT, suggest ROOT, remediate ROOT REQUEST.json or compare TRUSTED_BASE CANDIDATE [NEW_EVIDENCE_DIR]');
  }
} catch (error) {
  console.log(JSON.stringify({ decision: 'INCONCLUSIVE', reason: error instanceof Error ? error.message : 'Verification failed' }));
  process.exitCode = 2;
}
