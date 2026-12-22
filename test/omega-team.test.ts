import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { functionModel } from '@future-agi/omega-core/testing';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { LedgerEntry } from '../src/contracts/types.js';
import { omegaFromEnv, ROLES, runCrewTeam, type OmegaMode, type OmegaSettings } from '../src/crew/omega.js';
import { runCrew } from '../src/crew/orchestrator.js';
import { verifyLedger } from '../src/ledger/verify.js';
import { loadSeed } from '../src/seed.js';
import { FAST, tmp } from './helpers.js';

const roleOf = (system: string): (typeof ROLES)[number] => ROLES.find((r) => system.includes(`You are the ${r}.`))!;

/** Says one line per agent; calls omega_handoff whenever the tool is offered and it has not yet. */
function scripted(mode: OmegaMode = 'model-handoff', timeoutMs = 5_000) {
  const provider = functionModel({
    id: 'fake',
    respond: (request) => {
      const role = roleOf(JSON.stringify(request.messages[0]?.content));
      const next = ROLES[ROLES.indexOf(role) + 1];
      const offered = request.tools?.some((t) => t.name === 'omega_handoff') === true;
      return {
        content: `${role} done`,
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        ...(offered && next !== undefined ? { toolCalls: [{ id: `to-${next}`, name: 'omega_handoff', arguments: { agent: next, reason: 'next' } }] } : {}),
      };
    },
  });
  return { provider, model: 'fake', mode, timeoutMs } satisfies OmegaSettings;
}

const settings = (respond: Parameters<typeof functionModel>[0]['respond'], timeoutMs = 5_000): OmegaSettings => ({ provider: functionModel({ id: 'fake', respond }), model: 'fake', mode: 'model-handoff', timeoutMs });

const run = (runDir: string, omega: OmegaSettings | null) => runCrew({ runDir, runId: 'omega', config: { ...loadConfig(), replaySpeedup: FAST }, seed: loadSeed(), omega });
const ledgerOf = (dir: string): LedgerEntry[] => readFileSync(join(dir, 'ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerEntry);
const notesOf = (dir: string): LedgerEntry[] => ledgerOf(dir).filter((e) => e.payload['event'] === 'omega-team');
/** What the deterministic crew decided, without times, hashes or run-dependent ids. */
const decisions = (dir: string): string[] => ledgerOf(dir).filter((e) => ['awareness', 'exposure', 'fix', 'gate', 'merge'].includes(e.type)).map((e) => `${e.type} ${e.actor} ${e.advisoryId} ${String(e.payload['tag'] ?? '')} ${String(e.payload['mergeAllowed'] ?? '')}`);

describe('omega team', () => {
  it('is off without HZ_OMEGA_MODEL', () => {
    expect(omegaFromEnv({})).toBeUndefined();
    expect(omegaFromEnv({ HZ_OMEGA_MODEL: 'qwen2.5:3b' })?.model).toBe('qwen2.5:3b');
  });

  it('hands off watcher to scribe in order and reports text and usage', async () => {
    const note = await runCrewTeam(scripted(), 'facts');
    expect(note.status).toBe('ok');
    expect(note.agents).toEqual([...ROLES]);
    expect(note.handoffs).toEqual(ROLES.slice(1).map((to, i) => ({ from: ROLES[i], to })));
    expect(note.usage).toEqual({ inputTokens: 5, outputTokens: 10 });
    expect(note.text).toContain('scribe: scribe done');
  });

  it('fixed order runs all five and claims no handoffs', async () => {
    const omega = scripted('fixed-order');
    const note = await runCrewTeam(omega, 'facts');
    expect(note).toMatchObject({ status: 'ok', agents: [...ROLES], handoffs: [] });
    expect(omega.provider.requests.every((r) => (r.tools ?? []).length === 0)).toBe(true);
  });

  it('a model that does not hand off is incomplete, not ok', async () => {
    const note = await runCrewTeam(settings(() => 'just text'), 'facts');
    expect(note).toMatchObject({ status: 'incomplete', agents: ['watcher'], handoffs: [] });
  });

  it('records failure and timeout instead of throwing', async () => {
    const failed = await runCrewTeam(settings(() => new Error('ollama is down')), 'facts');
    expect(failed.status).toBe('error');
    expect(failed.error).toContain('ollama is down');
    const hung = await runCrewTeam(settings(() => new Promise<string>(() => undefined), 50), 'facts');
    expect(hung).toMatchObject({ status: 'timeout', agents: ['watcher'] });
  });
});

describe('omega team inside the crew', () => {
  it('adds one note per non-duplicate advisory, changes no decision, and a resume does not repeat it', async () => {
    const plain = tmp();
    await run(plain, null);
    expect(notesOf(plain)).toEqual([]);

    const dir = tmp();
    const omega = scripted();
    await run(dir, omega);
    const awareness = ledgerOf(dir).filter((e) => e.type === 'awareness');
    expect(notesOf(dir).map((e) => e.advisoryId)).toEqual(awareness.map((e) => e.advisoryId));
    expect(notesOf(dir).every((e) => e.type === 'note' && e.actor === 'orchestrator' && e.payload['status'] === 'ok')).toBe(true);
    expect(decisions(dir)).toEqual(decisions(plain));
    expect(verifyLedger(join(dir, 'ledger.jsonl')).ok).toBe(true);

    const calls = omega.provider.calls;
    await run(dir, omega);
    expect(notesOf(dir)).toHaveLength(awareness.length);
    expect(omega.provider.calls).toBe(calls);
  });

  it('writes the missing reviews when a resumed run finds advisories without one', async () => {
    const dir = tmp();
    await run(dir, null);
    await run(dir, scripted());
    expect(notesOf(dir)).toHaveLength(ledgerOf(dir).filter((e) => e.type === 'awareness').length);
  });

  it('never waits on the model before the next advisory, and records every failure', async () => {
    const dir = tmp();
    const aware = (): number => ledgerOf(dir).filter((e) => e.type === 'awareness').length;
    // The first call only answers once all nine advisories are stamped. A crew that awaited it would time out here.
    const stuck = settings(async () => {
      while (aware() < 9) await new Promise((r) => setTimeout(r, 20));
      return new Error('model failed');
    }, 30_000);
    await run(dir, stuck);
    expect(notesOf(dir).map((e) => e.payload['status'])).toEqual(Array<string>(9).fill('error'));
  }, 60_000);
});
