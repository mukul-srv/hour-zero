import type { Advisory, LedgerEntry } from '../contracts/types.js';
import type { Ledger } from '../ledger/chain.js';
import type { RunState } from '../state/store.js';

export type WatchResult =
  | { kind: 'new'; canonicalId: string; entry: LedgerEntry }
  | { kind: 'duplicate'; canonicalId: string };

/**
 * Stamps awareness ONCE per advisory (I1). Dedupe is by alias set: any shared alias maps to the first canonical id.
 * Also checks the ledger itself, so a crash between the ledger write and the state write cannot stamp twice.
 * Mutates `state.aliasIndex`; the caller saves state.
 */
export function watch(advisory: Advisory, ledger: Ledger, state: RunState): WatchResult {
  const aliases = [advisory.canonicalId, advisory.deliveredAs, ...advisory.aliases];
  const known = aliases.map((alias) => state.aliasIndex[alias]).find((id) => id !== undefined);
  const canonicalId = known ?? advisory.canonicalId;
  const existing = ledger.find((e) => e.type === 'awareness' && e.advisoryId === canonicalId);
  for (const alias of aliases) state.aliasIndex[alias] = canonicalId;
  if (existing !== undefined || known !== undefined) {
    ledger.append({
      actor: 'watcher',
      type: 'note',
      advisoryId: canonicalId,
      payload: { step: `dup:${advisory.feedItemId}`, event: 'duplicate-delivery', aliases, deliveredAs: advisory.deliveredAs, feedItemId: advisory.feedItemId },
    });
    return { kind: 'duplicate', canonicalId };
  }
  const entry = ledger.append({
    actor: 'watcher',
    type: 'awareness',
    advisoryId: canonicalId,
    payload: { step: `awareness:${canonicalId}`, deliveredAs: advisory.deliveredAs, feedItemId: advisory.feedItemId, aliases: advisory.aliases, package: advisory.package.name, summary: advisory.summary, class: advisory.class },
  });
  return { kind: 'new', canonicalId, entry };
}

export function heartbeat(ledger: Ledger, payload: Record<string, unknown> = {}): LedgerEntry {
  return ledger.append({ actor: 'watcher', type: 'heartbeat', payload });
}
