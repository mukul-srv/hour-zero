import type { SeedItem } from '../seed.js';

/** Milliseconds after T0 at which a feed item is delivered: replayOffsetMin / speedup. */
export function dueOffsetMs(item: Pick<SeedItem, 'replayOffsetMin'>, speedup: number): number {
  return (item.replayOffsetMin * 60_000) / speedup;
}

/** Items not yet delivered, in delivery order. `delivered` is persisted in state, so a restart skips them. */
export function pendingItems(items: readonly SeedItem[], delivered: readonly string[]): SeedItem[] {
  const done = new Set(delivered);
  return items.filter((item) => !done.has(item.feedItemId)).sort((a, b) => a.replayOffsetMin - b.replayOffsetMin);
}
