// Where the Archaeologist reads lockfiles from. Static reads only: nothing here installs or runs package scripts.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.js';
import { resolveBin } from './bin.js';
import { readTree, type TreeFile } from './git.js';

export interface LockPackage {
  name?: string; // npm aliases can install a package under a different path
  version?: string;
  dev?: boolean;
  devOptional?: boolean;
  optional?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface Lockfile {
  lockfileVersion: number;
  packages: Record<string, LockPackage>;
}

export interface LockfileAtTag {
  lock: Lockfile;
  lockfilePath: string;
  commit: string;
}

export interface LockfileSource {
  read(tag: string): LockfileAtTag | undefined;
  /** JS/TS, package.json and Dockerfiles at the tag. Absent or undefined = the tree cannot be read. */
  files?(tag: string): TreeFile[] | undefined;
}

export const isScript = (path: string): boolean => /\.[cm]?[jt]sx?$/i.test(path);
export const isPackageJson = (path: string): boolean => /(^|\/)package\.json$/.test(path);
export const isDockerfile = (path: string): boolean => {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return /^(Dockerfile|Containerfile)(\..+)?$|\.Dockerfile$/i.test(file) && !/\.dockerignore$/i.test(file);
};
const wanted = (path: string): boolean => !/(^|\/)node_modules\//.test(path) && (isScript(path) || isPackageJson(path) || isDockerfile(path));

const git = (dir: string, args: string[]): string | undefined => {
  const r = spawnSync(resolveBin('git'), ['-C', dir, ...args], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? r.stdout : undefined;
};

/** Reads `<tag>:package-lock.json` from a git clone of the sample app (`git show`, no checkout). */
export function gitSource(repoDir: string): LockfileSource {
  const trees = new Map<string, TreeFile[] | undefined>(); // by commit, so a moved tag is read again
  return {
    files(tag) {
      const commit = git(repoDir, ['rev-parse', '--verify', `${tag}^{commit}`])?.trim();
      if (commit === undefined) return undefined;
      if (!trees.has(commit)) trees.set(commit, readTree(repoDir, commit, wanted));
      return trees.get(commit);
    },
    read(tag) {
      const commit = git(repoDir, ['rev-parse', '--verify', `${tag}^{commit}`])?.trim();
      const text = commit === undefined ? undefined : git(repoDir, ['show', `${commit}:package-lock.json`]);
      if (commit === undefined || text === undefined) return undefined;
      try {
        return { lock: JSON.parse(text) as Lockfile, lockfilePath: 'package-lock.json', commit };
      } catch {
        return undefined;
      }
    },
  };
}

/** Reads the static fixtures in `fixtures/sample-app/<tag>/`. */
export function fixtureSource(dir: string = join(ROOT, 'fixtures/sample-app')): LockfileSource {
  return {
    read(tag) {
      try {
        const lock = JSON.parse(readFileSync(join(dir, tag, 'package-lock.json'), 'utf8')) as Lockfile;
        return { lock, lockfilePath: `fixtures/sample-app/${tag}/package-lock.json`, commit: `fixture:${tag}` };
      } catch {
        return undefined;
      }
    },
  };
}

/** HZ_SAMPLE_DIR set: read the git clone. Otherwise: the fixtures. */
export function defaultSource(env: NodeJS.ProcessEnv = process.env): LockfileSource {
  const dir = env['HZ_SAMPLE_DIR'];
  return dir !== undefined && dir !== '' ? gitSource(dir) : fixtureSource();
}

export function loadSupport(root: string = ROOT): Record<string, 'supported' | 'end-of-support'> {
  return JSON.parse(readFileSync(join(root, 'config/support.json'), 'utf8')) as Record<string, 'supported' | 'end-of-support'>;
}
