import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Actor, EntryType, ISO, LedgerEntry } from '../contracts/types.js';

export const GENESIS = 'GENESIS';

/** JSON with object keys sorted at every level, so the hash does not depend on key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const parts = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${parts.join(',')}}`;
}

export function hashEntry(entry: Omit<LedgerEntry, 'hash'>): string {
  return createHash('sha256').update(canonicalJson(entry)).digest('hex');
}

export interface NewEntry {
  actor: Actor;
  type: EntryType;
  advisoryId?: string;
  payload: Record<string, unknown>;
}

export interface LedgerHead {
  seq: number;
  hash: string;
}

export const headPath = (ledgerPath: string): string => `${ledgerPath}.head`;

/** Parses the ledger file. Lines that fail to parse come back as `corrupt` so verify can report them. */
export function readLedgerFile(path: string): { entries: LedgerEntry[]; corrupt: number[] } {
  if (!existsSync(path)) return { entries: [], corrupt: [] };
  const entries: LedgerEntry[] = [];
  const corrupt: number[] = [];
  readFileSync(path, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (line.trim() === '') return;
      try {
        const entry = JSON.parse(line) as LedgerEntry;
        if (!entry || typeof entry.runId !== 'string' || !entry.runId || !Number.isSafeInteger(entry.seq) ||
            !entry.payload || typeof entry.payload !== 'object' || Array.isArray(entry.payload)) throw new Error('Invalid ledger entry');
        entries.push(entry);
      } catch {
        corrupt.push(index + 1);
      }
    });
  return { entries, corrupt };
}

export function readHead(ledgerPath: string): LedgerHead | undefined | null {
  return parseHead(headPath(ledgerPath));
}

export function commitHead(path: string): void {
  renameSync(`${headPath(path)}.tmp`, headPath(path));
  if (process.platform !== 'win32') {
    const dir = openSync(dirname(path), 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  }
}

export function parseHead(path: string): LedgerHead | undefined | null {
  if (!existsSync(path)) return undefined;
  try {
    const head = JSON.parse(readFileSync(path, 'utf8')) as LedgerHead;
    return Number.isSafeInteger(head?.seq) && head.seq >= 0 && typeof head.hash === 'string' && /^[a-f0-9]{64}$/.test(head.hash) ? head : null;
  } catch {
    return null;
  }
}

/** Append-only hash-chained JSONL ledger. Entries are written whole and fsynced before append() returns. */
export class Ledger {
  constructor(
    readonly path: string,
    readonly runId: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    mkdirSync(dirname(path), { recursive: true });
  }

  // The run directory has one writer. Verification still reads the file independently.
  private rows?: LedgerEntry[];
  private readonly steps = new Map<string, LedgerEntry>();

  private index(entry: LedgerEntry): void {
    const step = entry.payload['step'];
    if (typeof step === 'string') this.steps.set(step, entry);
  }

  entries(): readonly LedgerEntry[] {
    if (!this.rows) {
      this.rows = readLedgerFile(this.path).entries;
      for (const row of this.rows) this.index(row);
    }
    return this.rows;
  }

  step(key: string): LedgerEntry | undefined {
    this.entries();
    return this.steps.get(key);
  }

  find(predicate: (entry: LedgerEntry) => boolean): LedgerEntry | undefined {
    return this.entries().find(predicate);
  }

  /** Only discard an incomplete JSON suffix beyond the last committed head. */
  repairTornTail(): boolean {
    if (!existsSync(this.path)) return false;
    const text = readFileSync(this.path, 'utf8');
    if (text === '' || text.endsWith('\n')) return false;
    const cut = text.lastIndexOf('\n') + 1;
    try {
      JSON.parse(text.slice(cut));
      appendFileSync(this.path, '\n', { flush: true });
      return true;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const head = readHead(this.path);
    const { entries, corrupt } = readLedgerFile(this.path);
    const last = entries.at(-1);
    if (!head || head.seq !== last?.seq || head.hash !== last.hash || corrupt.length !== 1) return false;
    truncateSync(this.path, Buffer.byteLength(text.slice(0, cut)));
    delete this.rows;
    this.steps.clear();
    return true;
  }

  append(input: NewEntry): LedgerEntry {
    assertWritable(input);
    const all = this.entries();
    const last = all.at(-1);
    const body: Omit<LedgerEntry, 'hash'> = {
      seq: last === undefined ? 0 : last.seq + 1,
      recordedAt: this.now().toISOString() as ISO,
      runId: this.runId,
      actor: input.actor,
      type: input.type,
      ...(input.advisoryId === undefined ? {} : { advisoryId: input.advisoryId }),
      payload: input.payload,
      prevHash: last === undefined ? GENESIS : last.hash,
    };
    const entry: LedgerEntry = { ...body, hash: hashEntry(body) };
    const head: LedgerHead = { seq: entry.seq, hash: entry.hash };
    writeFileSync(`${headPath(this.path)}.tmp`, JSON.stringify(head), { flush: true });
    const fd = openSync(this.path, 'a');
    try {
      writeSync(fd, `${JSON.stringify(entry)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    commitHead(this.path);
    this.rows!.push(entry);
    this.index(entry);
    return entry;
  }
}

/** Write-time guard for invariant I4. verify.ts checks the same rule on read. */
export function assertWritable(input: NewEntry): void {
  if (input.type !== 'merge') return;
  if (input.actor !== 'verifier') throw new Error('I4: only the verifier may write merge entries');
  if (input.payload['mergeAllowed'] !== true) throw new Error('I4: merge entry needs mergeAllowed === true');
}

// Kept for scripts that append a raw line (tests tamper with the file directly).
export const appendRaw = (path: string, line: string): void => appendFileSync(path, line);
