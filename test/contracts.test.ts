import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../src/config.js';
import { analyseAll } from '../src/crew/archaeologist.js';
import { proposeFix } from '../src/crew/fixer.js';
import { verifyFix } from '../src/crew/verifier.js';
import { runTirion } from '../src/tirion/run.js';
import { readQualityGate } from '../src/sonar/gate.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import { Ledger } from '../src/ledger/chain.js';
import { tmp } from './helpers.js';

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats.default(ajv);
const schema = (name: string) => ajv.compile(JSON.parse(readFileSync(join(ROOT, 'contracts', `${name}.schema.json`), 'utf8')) as object);
const advisory = schema('advisory');
const exposureSchema = schema('exposure-report');
const fixSchema = schema('fix-result');
const gateSchema = schema('gate-result');
const entrySchema = schema('ledger-entry');

const seed = loadSeed();
const TAGS = ['v0.9.0', 'v1.0.0', 'v1.1.0'];

describe('contracts', () => {
  it('every seed item is a valid Advisory', () => {
    for (const item of seed.items) expect(advisory(toAdvisory(item)), JSON.stringify(advisory.errors)).toBe(true);
  });

  it('accepts live version evidence but rejects conflicting endpoints and unexplained negatives', () => {
    const item = { ...toAdvisory(seed.items[0]!), affected: [{ introduced: '0', lastAffected: '1.0.0' }], versions: ['1.2.0'], unsupportedEvidence: ['GIT'], revision: 'a' };
    expect(advisory(item)).toBe(true);
    expect(advisory({ ...item, affected: [{ ...item.affected[0], fixed: '2.0.0' }] })).toBe(false);
    const report = { advisoryId: 'a', tag: 't', support: 'supported', status: 'not-exposed', evidence: { lockfilePath: 'p', commit: 'c' } };
    expect(exposureSchema(report)).toBe(false);
    expect(exposureSchema({ ...report, evidence: { ...report.evidence, note: '  ' } })).toBe(false);
  });

  it('a ledger entry validates', () => {
    const e = new Ledger(join(tmp(), 'l.jsonl'), 'r').append({ actor: 'scribe', type: 'note', payload: {} });
    expect(entrySchema(e), JSON.stringify(entrySchema.errors)).toBe(true);
  });
});

describe('typed mocks', () => {
  it('archaeologist matches the seed expected blocks, is valid, and is idempotent', () => {
    for (const item of seed.items) {
      const a = toAdvisory(item);
      const first = analyseAll(a, TAGS);
      expect(analyseAll(a, TAGS)).toEqual(first);
      for (const r of first) {
        expect(exposureSchema(r), JSON.stringify(exposureSchema.errors)).toBe(true);
        expect(r.status).toBe(item.expected.perRelease[r.tag]!.status);
      }
    }
  });

  it('fixer: major bump needs a human, newer vite fix supersedes the older open one', () => {
    const v04 = seed.items.find((i) => i.feedItemId === 'replay-04')!;
    const v08 = seed.items.find((i) => i.feedItemId === 'replay-08')!;
    const fix04 = analyseAll(toAdvisory(v04), TAGS).flatMap((e) => proposeFix(e, 'vite') ?? []);
    const exp08 = analyseAll(toAdvisory(v08), TAGS);
    const fix08 = exp08.flatMap((e) => proposeFix(e, 'vite', fix04) ?? []);
    for (const f of [...fix04, ...fix08]) expect(fixSchema(f), JSON.stringify(fixSchema.errors)).toBe(true);
    const v100 = fix08.find((f) => f.tag === 'v1.0.0')!;
    expect(v100.needsHuman).toBe(true);
    expect(v100.reason).toMatch(/major/);
    expect(fix08.find((f) => f.tag === 'v1.1.0')!.supersedes).toBe('CVE-2025-31125:v1.1.0');
    expect(proposeFix(exp08[0]!, 'vite', fix04)).toBeUndefined(); // v0.9.0 is end-of-support: report only, no PR
    expect(proposeFix(exp08[1]!, 'vite', fix04)).toEqual(proposeFix(exp08[1]!, 'vite', fix04));
  });

  it('fixer returns nothing for a not-exposed release', () => {
    const decoy = analyseAll(toAdvisory(seed.items[1]!), TAGS)[0]!;
    expect(proposeFix(decoy, 'next')).toBeUndefined();
  });

  it('verifier allows merge only when tests pass, gate OK and no human needed', async () => {
    const base = { advisoryId: 'X', tag: 'v1', branch: 'b', tirionRunId: 't', diffStat: '', needsHuman: false };
    const env = {};
    const ok = await verifyFix({ ...base, prUrl: 'mock://pull/b' }, new Date(), { env });
    expect(gateSchema(ok), JSON.stringify(gateSchema.errors)).toBe(true);
    expect(ok.mergeAllowed).toBe(true);
    expect((await verifyFix({ ...base, prUrl: 'mock://pull/b', needsHuman: true }, new Date(), { env })).mergeAllowed).toBe(false);
    expect((await verifyFix({ ...base, prUrl: 'https://example.invalid/pr/1' }, new Date(), { env })).mergeAllowed).toBe(false);
  });

  it('tirion and sonar mocks are deterministic', async () => {
    const req = { advisoryId: 'X', tag: 'v1', branch: 'hz/x', prompt: 'p' };
    expect(runTirion(req, { env: {} })).toEqual(runTirion(req, { env: {} }));
    expect(await readQualityGate('mock://x')).toBe('OK');
    expect(await readQualityGate('https://example.invalid', { env: {} })).toBe('NONE');
  });
});
