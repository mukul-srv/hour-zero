// Resolves a command name to an absolute path once, from PATH (and PATHEXT on Windows), so child processes run a
// known file instead of whatever a later PATH lookup finds. Absolute paths are returned unchanged.
import { existsSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

const cache = new Map<string, string>();

export function resolveBin(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (isAbsolute(name) || name.includes('/') || name.includes('\\')) return name;
  const key = `${platform}|${env['PATH'] ?? env['Path'] ?? ''}|${name}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const dirs = (env['PATH'] ?? env['Path'] ?? '').split(platform === 'win32' ? ';' : delimiter).filter((d) => d !== '' && isAbsolute(d));
  const exts = platform === 'win32' ? (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase()) : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        cache.set(key, candidate);
        return candidate;
      }
    }
  }
  return name; // not found: the spawn fails with ENOENT, which callers report
}
