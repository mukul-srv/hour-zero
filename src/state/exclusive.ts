import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// SQLite releases the OS writer lock even when the process is killed.
export async function exclusive<T>(root: string, operation: () => Promise<T>): Promise<T> {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(root, 'writer.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    return await operation();
  } finally { lock.close(); }
}
