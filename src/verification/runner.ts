import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';

type Side = 'baseline' | 'candidate';
type Check = { id: string; argv: string[]; cwd?: string; timeoutMs?: number };
type Result = { exit: number | null; stdout: string; error?: string };
const windows = process.platform === 'win32';
const tarBin = windows ? 'C:/Windows/System32/tar.exe' : '/usr/bin/tar';
const dockerBin = windows ? 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
  : process.platform === 'darwin' ? '/Applications/Docker.app/Contents/Resources/bin/docker' : '/usr/bin/docker';
const maxArchive = 128 * 1024 * 1024;
const excluded = /^(?:\.git|\.hg|\.svn|node_modules|\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.docker|\.kube|credentials(?:\.json)?|id_(?:rsa|ed25519)|.*\.(?:pem|key|p12|pfx))$/i;

// Inputs must be dedicated, secret-free source snapshots, not live home directories.
// Copy only ordinary files; never let the Docker client traverse repository links.
function archive(root: string): Buffer {
  if (!root || resolve(root) === parse(resolve(root)).root) throw new Error('Invalid snapshot root');
  const stage = mkdtempSync(join(tmpdir(), 'verification-'));
  let remaining = maxArchive;
  function copy(source: string, dest: string) {
    const stat = lstatSync(source);
    remaining -= 1024 + stat.size;
    if (remaining < 0) throw new Error('Snapshot too large');
    if (stat.isDirectory()) {
      mkdirSync(dest, { recursive: true });
      for (const name of readdirSync(source)) {
        if (name === parse(stage).base) throw new Error('Invalid snapshot root');
        if (!excluded.test(name)) copy(join(source, name), join(dest, name));
      }
    } else if (stat.isFile() && stat.nlink === 1 && dest !== stage) {
      copyFileSync(source, dest);
    } else throw new Error('Unsafe snapshot entry');
  }
  try {
    copy(resolve(root), stage);
    const packed = spawnSync(tarBin, ['-cf', '-', '-C', stage, '.'], {
      timeout: 30_000, maxBuffer: maxArchive, killSignal: 'SIGKILL',
    });
    if (packed.error || packed.status !== 0) throw new Error('Snapshot archive failed');
    return packed.stdout;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function docker(args: string[], timeout = 30_000, input?: Buffer): Result {
  const result = spawnSync(dockerBin, args, {
    timeout, input, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL',
  });
  if (result.error || result.status === null) {
    return { exit: null, stdout: '', error: result.error?.message ?? 'Docker interrupted' };
  }
  try {
    const stdout = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result.stdout);
    return { exit: result.status, stdout };
  } catch {
    return { exit: null, stdout: '', error: 'Docker stdout is not valid UTF-8' };
  }
}

// The operator supplies a trusted, preloaded Linux image with sleep and tar.
export function createRunner(baseline: string, candidate: string, image: string) {
  if (!/^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/.test(image)) {
    throw new Error('Expected a digest-pinned verification image');
  }
  const containers = new Map<Side, string>();
  let closed = false;
  function close() {
    closed = true;
    for (const [side, name] of containers) {
      const removed = docker(['rm', '-fv', name]);
      if (removed.exit === 0) containers.delete(side);
    }
  }
  try {
    for (const side of ['baseline', 'candidate'] as const) {
      const input = archive(side === 'baseline' ? baseline : candidate);
      const name = `verification-${randomUUID()}`;
      containers.set(side, name);
      const started = docker(['run', '--detach', '--rm', '--name', name, '--pull=never', '--platform=linux',
        '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
        '--user=1000:1000', '--pids-limit=128', '--memory=1g', '--memory-swap=1g', '--cpus=1',
        '--log-driver=none', '--no-healthcheck', '--tmpfs', '/tmp:rw,nosuid,nodev,size=128m',
        '--tmpfs', '/work:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000',
        '--env=HOME=/tmp', '--entrypoint=sleep', image, '3600']);
      if (started.exit !== 0 || docker(['exec', '-i', name, 'tar', '-xf', '-', '-C', '/work'], 30_000, input).exit !== 0) {
        throw new Error(`Cannot initialize ${side} sandbox`);
      }
    }
  } catch (error) {
    close();
    throw error;
  }
  function run(side: Side, { argv, cwd = '.', timeoutMs = 60_000 }: Check): Result {
    const name = containers.get(side);
    if (closed || !name) return { exit: null, stdout: '', error: 'Sandbox unavailable' };
    if (typeof cwd !== 'string' || isAbsolute(cwd) || /[\\:\0]/.test(cwd) || cwd.split('/').includes('..') ||
        !Array.isArray(argv) || !argv[0] || argv.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
      return { exit: null, stdout: '', error: 'Invalid verification command' };
    }
    const result = docker(['exec', '--workdir', `/work/${cwd}`, name, ...argv], timeoutMs);
    if (result.error) close(); // Killing docker exec alone leaves its process running.
    return result;
  }
  return Object.assign(run, { close });
}
