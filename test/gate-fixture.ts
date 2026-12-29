import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../src/sample/git.js';

/** One approved transition in the test repository. Tests stub only the sandbox execution. */
export function approveSample(repo: string): string {
  git(repo, ['checkout', '-q', 'release/1.0']);
  writeFileSync(join(repo, '.hourzero.json'), JSON.stringify({ version: 1, image: `test@sha256:${'a'.repeat(64)}`,
    allowedFiles: ['package.json', 'package-lock.json'],
    dependency: { path: 'package-lock.json', name: 'systeminformation', from: '5.0.4', to: '5.3.1' },
    checks: [{ id: 'behavior', kind: 'behavior', argv: ['node', 'behavior.js'] },
      { id: 'repair', kind: 'repair', argv: ['node', 'repair.js'], baselineExit: 10 }],
  }));
  git(repo, ['add', '.hourzero.json']);
  git(repo, ['commit', '-qm', 'review baseline']);
  return git(repo, ['rev-parse', 'HEAD']);
}
