// MOCK: teammate replaces this with a read of SonarQube Cloud api/qualitygates/project_status. See docs/OPEN-QUESTIONS.md.
export type SonarGate = 'OK' | 'ERROR' | 'NONE';

/** Deterministic and read-only. */
export function readQualityGate(prRef: string): SonarGate {
  return prRef.startsWith('mock://') ? 'OK' : 'NONE';
}
