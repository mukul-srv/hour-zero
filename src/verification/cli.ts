import { compare } from './compare.js';
import { discover } from './discovery.js';

const [command, base, candidate, ...extra] = process.argv.slice(2);
try {
  if (command === 'discover' && base && !candidate) {
    console.log(JSON.stringify(await discover(base), null, 2));
  } else if (command === 'compare' && base && candidate && !extra.length) {
    const report = compare(base, candidate);
    console.log(JSON.stringify(report, null, 2));
    if (report.decision !== 'VERIFIED') process.exitCode = 1;
  } else {
    throw new Error('Expected discover PATH or compare TRUSTED_BASE CANDIDATE');
  }
} catch (error) {
  console.log(JSON.stringify({ decision: 'INCONCLUSIVE', reason: error instanceof Error ? error.message : 'Verification failed' }));
  process.exitCode = 2;
}
