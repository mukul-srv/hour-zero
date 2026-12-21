// MOCK: teammate replaces test + gate checks. The merge rule below is the contract: keep it.
import type { FixResult, GateResult } from '../contracts/types.js';
import { readQualityGate } from '../sonar/gate.js';

export function verifyFix(fix: FixResult, now: Date = new Date()): GateResult {
  const prRef = fix.prUrl ?? fix.branch;
  const testsPassed = true; // MOCK: real verifier runs the sample app's tests
  const sonarGate = readQualityGate(prRef);
  return {
    prRef,
    testsPassed,
    sonarGate,
    mergeAllowed: testsPassed && sonarGate === 'OK' && !fix.needsHuman,
    checkedAt: now.toISOString(),
  };
}
