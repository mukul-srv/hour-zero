// Omega shell for the crew: five agents joined by omega_handoff (recipe 45) and a fixed-order team (recipe 46).
// STUB: the agents run no model here. The deterministic crew in orchestrator.ts does the work and owns invariants
// I1 to I5. See docs/OPEN-QUESTIONS.md (Q1, Q2) for what is not yet verified against the published package.
import { agent, defineTeam } from '@future-agi/omega-core';

export const ROLES = ['watcher', 'archaeologist', 'fixer', 'verifier', 'scribe'] as const;
export type Role = (typeof ROLES)[number];

const INSTRUCTIONS: Record<Role, string> = {
  watcher: 'Stamp awareness once per advisory alias set, then hand off to the archaeologist. You never file anything with a regulator.',
  archaeologist: 'Work out which tagged releases are exposed from their lockfiles, then hand off to the fixer. Static analysis only.',
  fixer: 'Ask Tirion for a patch and open a draft PR on the release branch, then hand off to the verifier.',
  verifier: 'Nothing merges until tests pass and the quality gate is OK. Hand off to the scribe.',
  scribe: 'Record every step in the ledger and keep the Morning Report current. Drafts only.',
};

/** model is the id of a provider registered on the app (a scripted or echo provider in mock mode). */
export function crewAgents(modelId: string): ReturnType<typeof agent>[] {
  return ROLES.map((role, i) => {
    const next = ROLES[i + 1];
    return agent({ id: role, name: role, instructions: INSTRUCTIONS[role], model: modelId, tools: [], ...(next === undefined ? {} : { handoffs: [next] }) });
  });
}

/** Fixed-order team graph, as in recipe 46. Not run by the CLI yet. */
export function crewTeam(modelId: string): ReturnType<typeof defineTeam> {
  return defineTeam({ name: 'Hour Zero crew', agents: crewAgents(modelId), handoff: 'previous' });
}
