import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildSampleRepo, tmp } from './helpers.js';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../src/config.js';
import { loadSeed } from '../src/seed.js';

const seed = loadSeed();
const read = (tag: string, file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, 'fixtures/sample-app', tag, file), 'utf8')) as Record<string, unknown>;

describe('sample app fixtures', () => {
  for (const [tag, release] of Object.entries(seed.releases)) {
    it(`${tag} lockfile pins match the seed releases block`, () => {
      const lock = read(tag, 'package-lock.json') as { lockfileVersion: number; packages: Record<string, { version: string; dev?: boolean }> };
      expect(lock.lockfileVersion).toBe(3);
      for (const [name, dep] of Object.entries(release.dependencies)) {
        const entry = lock.packages[`node_modules/${name}`];
        expect(entry?.version, name).toBe(dep.version);
        expect(entry?.dev === true ? 'dev' : 'prod', name).toBe(dep.role);
      }
    });
  }

  it('tests service status on each tag and rejects broken outage handling with unchanged pins', () => {
    const cwd = join(tmp(), 'clone');
    execFileSync('git', ['clone', '-q', buildSampleRepo(), cwd]);
    for (const tag of Object.keys(seed.releases)) {
      execFileSync('git', ['checkout', '-q', tag], { cwd });
      execFileSync(process.execPath, ['test.mjs'], { cwd });
    }
    const file = join(cwd, 'status.mjs');
    writeFileSync(file, readFileSync(file, 'utf8').replace("return 'outage'", "return 'operational'"));
    const result = spawnSync(process.execPath, ['test.mjs'], { cwd, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('outage takes priority');
  });

  it('v0.9.0 keeps the compromised pin as a static fixture', () => {
    const lock = read('v0.9.0', 'package-lock.json') as { packages: Record<string, { version: string }> };
    expect(lock.packages['node_modules/eslint-config-prettier']?.version).toBe('8.10.1');
  });
});
