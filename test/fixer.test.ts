import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as commands from '../src/sample/git.js';
import { analyseAll } from '../src/crew/archaeologist.js';
import { branchFor, proposeFix, takeInBase, type FixerOptions } from '../src/crew/fixer.js';
import { git, gitOk } from '../src/sample/git.js';
import { gitSource } from '../src/sample/source.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import { buildSampleRepo, tmp } from './helpers.js';

const seed = loadSeed();
const TAGS = ['v0.9.0', 'v1.0.0', 'v1.1.0'];
const advisory = (id: string) => toAdvisory(seed.items.find((i) => i.deliveredAs === id)!);

function setup() {
  const repo = buildSampleRepo();
  const opts: FixerOptions = { env: {}, sampleDir: repo, workDir: join(tmp(), 'work') };
  const exposures = (id: string) => analyseAll(advisory(id), TAGS, { source: gitSource(repo) });
  const pin = (ref: string, name: string) => {
    const pkg = JSON.parse(git(repo, ['show', `${ref}:package.json`])) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    return pkg.dependencies[name] ?? pkg.devDependencies[name];
  };
  const commits = (ref: string) => Number(git(repo, ['rev-list', '--count', ref]));
  return { repo, opts, exposures, pin, commits };
}

describe('fixer (real git, mock Tirion)', () => {
  it('commits only the pin on hz/fix-<pkg>-<tag>, branched from the release branch', () => {
    const { repo, opts, exposures, pin, commits } = setup();
    const [v09, v100, v110] = exposures('CVE-2021-21315');
    expect(v110!.status).toBe('not-exposed');
    expect(proposeFix(v09!, 'systeminformation', [], opts)).toBeUndefined(); // end-of-support: no PR
    expect(gitOk(repo, ['rev-parse', '--verify', '--quiet', branchFor('systeminformation', 'v0.9.0')])).toBe(false);

    const fix = proposeFix(v100!, 'systeminformation', [], opts)!;
    expect(fix).toMatchObject({ branch: 'hz/fix-systeminformation-v1.0.0', needsHuman: false });
    expect(fix.prUrl).toBeUndefined();
    expect(fix.tirionRunId).toMatch(/^mock-/);
    expect(fix.diffStat).toMatch(/package-lock.json/);
    expect(fix.diffStat).toMatch(/2 files changed/);
    expect(pin(fix.branch, 'systeminformation')).toBe('5.3.1');
    expect(pin('release/1.0', 'systeminformation')).toBe('5.0.4');
    expect(git(repo, ['diff', '--name-only', `release/1.0...${fix.branch}`]).split('\n').sort()).toEqual(['package-lock.json', 'package.json']);
    expect(git(repo, ['log', '-1', '--format=%B', fix.branch])).toContain(`Tirion-Run: ${fix.tirionRunId}`);
    expect(commits(fix.branch)).toBe(commits('release/1.0') + 1);
  });

  it('is idempotent: a second call reuses the branch and runs no new commit', () => {
    const { opts, exposures, commits } = setup();
    const v100 = exposures('CVE-2021-21315')[1]!;
    const first = proposeFix(v100, 'systeminformation', [], opts)!;
    const n = commits(first.branch);
    const second = proposeFix(v100, 'systeminformation', [], opts)!;
    expect(second).toEqual(first);
    expect(commits(first.branch)).toBe(n);
  });

  it('does not build on an unverified commit left by a killed agent before the pin', () => {
    const { repo, opts, exposures } = setup();
    const branch = branchFor('systeminformation', 'v1.0.0');
    const head = git(repo, ['commit-tree', 'release/1.0^{tree}', '-p', 'release/1.0', '-m', 'interrupted agent']);
    git(repo, ['branch', branch, head]);
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], opts)!;
    expect(fix).toMatchObject({ needsHuman: true, reason: 'missing Fixer provenance' });
    expect(git(repo, ['rev-parse', branch])).toBe(head);
  });

  it('accepts a fast-forward to a merge already in the upstream release history', () => {
    const { repo, opts, exposures } = setup();
    const merge = git(repo, ['commit-tree', 'release/1.0^{tree}', '-p', 'release/1.0', '-p', 'main', '-m', 'upstream']);
    git(repo, ['update-ref', 'refs/remotes/origin/release/1.0', merge]);
    git(repo, ['branch', branchFor('systeminformation', 'v1.0.0'), merge]);
    expect(proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], opts)?.needsHuman).toBe(false);
  });

  it('rejects an unexpected merge left by a killed agent', () => {
    const { repo, opts, exposures } = setup();
    const other = git(repo, ['commit-tree', 'main^{tree}', '-p', 'release/1.0', '-m', 'other']);
    const merge = git(repo, ['commit-tree', 'release/1.0^{tree}', '-p', 'release/1.0', '-p', other, '-m', 'unverified merge']);
    git(repo, ['branch', branchFor('systeminformation', 'v1.0.0'), merge]);
    expect(proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], opts)).toMatchObject({ needsHuman: true, reason: 'missing Fixer provenance' });
  });

  it('does not publish a matching pin without Fixer provenance', () => {
    const { opts, exposures } = setup();
    const exposure = exposures('CVE-2021-21315')[1]!;
    proposeFix(exposure, 'systeminformation', [], opts);
    const tree = join(opts.workDir!, 'hz_fix-systeminformation-v1.0.0');
    git(tree, ['commit', '-q', '--amend', '-m', 'unverified pin']);
    const fix = proposeFix(exposure, 'systeminformation', [], { ...opts, env: { HZ_PUBLISH: '1' } })!;
    expect(fix).toMatchObject({ needsHuman: true, reason: 'missing Fixer provenance' });
    expect(fix.prUrl).toBeUndefined();
  });

  it('vite: per-line targets, then CVE-2026-140097 supersedes on the same branch and flags the major bump', () => {
    const { opts, exposures, pin } = setup();
    const fix04 = exposures('CVE-2025-31125').flatMap((e) => proposeFix(e, 'vite', [], opts) ?? []);
    expect(fix04.map((f) => [f.tag, pin(f.branch, 'vite')])).toEqual([['v1.0.0', '5.4.16'], ['v1.1.0', '6.2.4']]);
    const fix08 = exposures('CVE-2026-140097').flatMap((e) => proposeFix(e, 'vite', fix04, opts) ?? []);
    const [v100, v110] = fix08;
    expect(v110).toMatchObject({ branch: 'hz/fix-vite-v1.1.0', supersedes: 'CVE-2025-31125:v1.1.0', needsHuman: false });
    expect(pin(v110!.branch, 'vite')).toBe('6.4.6');
    expect(v100).toMatchObject({ needsHuman: true, reason: 'major bump, no backport' });
    expect(pin(v100!.branch, 'vite')).toBe('6.4.6');
  });

  it('a duplicate delivery (same target already on the branch) does not run Tirion again', () => {
    const { opts, exposures, commits } = setup();
    const first = proposeFix(exposures('CVE-2025-31125')[2]!, 'vite', [], opts)!;
    const n = commits(first.branch);
    const dup = proposeFix(exposures('GHSA-4r4m-qw57-chr8')[2]!, 'vite', [], opts)!;
    expect(dup.tirionRunId).toBe(first.tirionRunId);
    expect(commits(first.branch)).toBe(n);
  });

  it('rejects a Tirion edit outside package.json/package-lock.json and leaves no commit', () => {
    const { repo, opts, exposures, commits } = setup();
    const fake = join(tmp(), 'bad-tirion.mjs');
    writeFileSync(fake, "import { writeFileSync } from 'node:fs'; writeFileSync('evil.js', 'x'); writeFileSync('package.json', '{}');\n");
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], {
      ...opts,
      env: { HZ_TIRION: 'real' },
      tirion: { bin: process.execPath, prefixArgs: [fake] },
      npm: { bin: process.execPath, prefixArgs: [fake] },
    })!;
    expect(fix.needsHuman).toBe(true);
    expect(fix.reason).toMatch(/outside the pin: evil.js/);
    expect(commits(fix.branch)).toBe(commits('release/1.0'));
    expect(git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('after a kill mid-fix, a dirty leftover worktree is reset and the fix completes', () => {
    const { opts, exposures, pin } = setup();
    const v100 = exposures('CVE-2021-21315')[1]!;
    const fake = join(tmp(), 'crash-tirion.mjs');
    writeFileSync(fake, "import { writeFileSync } from 'node:fs'; writeFileSync('package.json', 'half-written'); process.exit(137);\n");
    const crashed = proposeFix(v100, 'systeminformation', [], { ...opts, env: { HZ_TIRION: 'real' }, tirion: { bin: process.execPath, prefixArgs: [fake] }, npm: { bin: process.execPath, prefixArgs: [fake] } })!;
    expect(crashed.reason).toMatch(/tirion exit 137/);
    // Simulate kill -9 between Tirion's write and the Fixer's cleanup: leave the worktree dirty.
    const tree = join(opts.workDir!, 'hz_fix-systeminformation-v1.0.0');
    writeFileSync(join(tree, 'package.json'), 'half-written');
    writeFileSync(join(tree, 'stray.tmp'), 'x');
    const fix = proposeFix(v100, 'systeminformation', [], opts)!;
    expect(fix.needsHuman).toBe(false);
    expect(pin(fix.branch, 'systeminformation')).toBe('5.3.1');
  });
});

describe('fixer ladder (real mode, fake binaries)', () => {
  const pinScript = "var fs = require('fs'); var p = JSON.parse(fs.readFileSync('package.json','utf8')); p.dependencies.systeminformation = '5.3.1'; fs.writeFileSync('package.json', JSON.stringify(p, null, 2) + '\\n');";
  const script = (name: string, body: string): string => {
    const f = join(tmp(), name);
    writeFileSync(f, body);
    return f;
  };

  it('rung 2: a failed first attempt is retried once with the same prompt', () => {
    const { opts, exposures, pin } = setup();
    const flag = join(tmp(), 'flag').replace(/\\/g, '/');
    const fake = script('flaky.cjs', `var fs = require('fs'); if (!fs.existsSync('${flag}')) { fs.writeFileSync('${flag}', '1'); process.exit(2); } ${pinScript}`);
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], { ...opts, env: { HZ_TIRION: 'real' }, tirion: { bin: process.execPath, prefixArgs: [fake] } })!;
    expect(fix).toMatchObject({ how: 'tirion-retry', needsHuman: false });
    expect(pin(fix.branch, 'systeminformation')).toBe('5.3.1');
  });

  it('rung 5: deterministic fallback after tirion fails twice, flagged for a human', () => {
    const { opts, exposures, pin } = setup();
    const bad = script('bad.cjs', 'process.exit(3);');
    const npm = script('npm.cjs', pinScript);
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], {
      ...opts,
      env: { HZ_TIRION: 'real' },
      tirion: { bin: process.execPath, prefixArgs: [bad] },
      npm: { bin: process.execPath, prefixArgs: [npm] },
    })!;
    expect(fix).toMatchObject({ how: 'deterministic-fallback', needsHuman: true, reason: 'deterministic fallback used' });
    expect(pin(fix.branch, 'systeminformation')).toBe('5.3.1');
    // A crash before the result was recorded leaves only the branch as evidence.
    expect(proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], opts)).toEqual(fix);
  });

  it('rejects and rolls back an agent commit even if the remaining edit passes the pin guard', () => {
    const { opts, exposures, commits } = setup();
    const fake = script('commit.cjs', `
      const git = (...args) => require('node:child_process').execFileSync('git', args);
      require('node:fs').writeFileSync('evil.js', 'x');
      git('add', 'evil.js');
      git('-c', 'user.name=agent', '-c', 'user.email=agent@example.invalid', 'commit', '-qm', 'unexpected');
      ${pinScript}`);
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], {
      ...opts, env: { ...process.env, HZ_TIRION: 'real', HZ_PUBLISH: '0' },
      tirion: { bin: process.execPath, prefixArgs: [fake] }, npm: { bin: process.execPath, prefixArgs: [fake] },
    })!;
    expect(fix).toMatchObject({ needsHuman: true, reason: 'unexpected agent commit or branch change' });
    expect(commits(fix.branch)).toBe(commits('release/1.0'));
  });

  it('rung 4: groq rung runs when GROQ_API_KEY is set and logs a token estimate', () => {
    const { opts, exposures } = setup();
    const flag = join(tmp(), 'gflag').replace(/\\/g, '/');
    const fake = script('groq.cjs', `var fs = require('fs'); if (process.env.HZ_TIRION_PROVIDER !== 'groq') process.exit(2); console.log('RESULT: done'); ${pinScript}`);
    void flag;
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], { ...opts, env: { HZ_TIRION: 'real', GROQ_API_KEY: 'x' }, tirion: { bin: process.execPath, prefixArgs: [fake] } })!;
    expect(fix.how).toBe('tirion-groq');
    expect(fix.tokenSpend).toBeGreaterThan(0);
  });

  it('all rungs fail: no commit, needsHuman with every rung listed', () => {
    const { repo, opts, exposures, commits } = setup();
    const bad = script('bad2.cjs', 'process.exit(3);');
    const fix = proposeFix(exposures('CVE-2021-21315')[1]!, 'systeminformation', [], {
      ...opts,
      env: { HZ_TIRION: 'real' },
      tirion: { bin: process.execPath, prefixArgs: [bad] },
      npm: { bin: process.execPath, prefixArgs: [bad] },
    })!;
    expect(fix.needsHuman).toBe(true);
    expect(fix.reason).toMatch(/rung 1 tirion.*rung 2 tirion-retry.*rung 3 deterministic-fallback/);
    expect(commits(fix.branch)).toBe(commits('release/1.0'));
    expect(git(repo, ['status', '--porcelain'])).toBe('');
  });
});

describe('fixer publish (HZ_PUBLISH=1, fake gh, bare origin)', () => {
  it.each(['fetch', 'push', 'list', 'create', 'edit'])('fails closed on %s failure without leaking command errors', (stage) => {
    const { repo, opts, exposures } = setup();
    const exposure = exposures('CVE-2021-21315')[1]!;
    const origin = join(tmp(), 'origin.git');
    git(tmp(), ['init', '-q', '--bare', origin]);
    git(repo, ['remote', 'add', 'origin', origin]);
    if (stage !== 'fetch') git(repo, ['push', '-q', 'origin', 'release/1.0']);
    if (stage === 'push') git(repo, ['remote', 'set-url', '--push', 'origin', join(tmp(), 'missing.git')]);
    const calls: string[] = [];
    const cmd = commands.cmd;
    const spy = vi.spyOn(commands, 'cmd').mockImplementation((bin, args, ...rest) => {
      if (bin !== 'gh') return cmd(bin, args, ...rest);
      calls.push(args[1]!);
      return { ok: args[1] !== stage, stdout: stage === 'edit' ? 'https://example.invalid/pull/7' : '', stderr: 'secret' };
    });
    try {
      const fix = proposeFix(exposure, 'systeminformation', [], { ...opts, env: { HZ_PUBLISH: '1' } })!;
      expect(fix.needsHuman).toBe(true);
      expect(fix.prUrl).toBeUndefined();
      expect(fix.reason).toBe(stage === 'fetch' ? 'release branch fetch or merge failed' : 'draft PR publication failed');
      expect(calls).toEqual(stage === 'fetch' || stage === 'push' ? [] : stage === 'list' ? ['list'] : ['list', stage]);
    } finally {
      spy.mockRestore();
    }
  });

  it('takes in the squash merge of its earlier fix, so the next fix on the branch does not conflict', () => {
    const conflicts = (takeIn: boolean): boolean => {
      const { repo, opts, exposures, pin } = setup();
      const origin = join(tmp(), 'origin.git');
      git(tmp(), ['init', '-q', '--bare', origin]);
      git(repo, ['remote', 'add', 'origin', origin]);
      const first = proposeFix(exposures('CVE-2025-31125')[2]!, 'vite', [], opts)!;
      git(repo, ['push', '-q', 'origin', 'release/1.1']);
      // What GitHub does on a squash merge: the branch's tree as one new commit on the release branch.
      const squash = git(repo, ['commit-tree', `${first.branch}^{tree}`, '-p', 'release/1.1', '-m', 'squash']);
      git(repo, ['push', '-q', 'origin', `${squash}:refs/heads/release/1.1`]);
      if (takeIn) expect(takeInBase(join(opts.workDir!, 'hz_fix-vite-v1.1.0'), 'release/1.1')).toBe(true);
      const next = proposeFix(exposures('CVE-2026-140097')[2]!, 'vite', [first], opts)!;
      expect(pin(next.branch, 'vite')).toBe('6.4.6');
      return !gitOk(repo, ['merge-tree', '--write-tree', squash, next.branch]);
    };
    expect(conflicts(false)).toBe(true);
    expect(conflicts(true)).toBe(false);
  });

  it('takeInBase reports a real conflict and leaves the branch clean', () => {
    const { repo, opts, exposures, pin } = setup();
    const origin = join(tmp(), 'origin.git');
    git(tmp(), ['init', '-q', '--bare', origin]);
    git(repo, ['remote', 'add', 'origin', origin]);
    const first = proposeFix(exposures('CVE-2025-31125')[2]!, 'vite', [], opts)!;
    proposeFix(exposures('CVE-2026-140097')[2]!, 'vite', [first], opts);
    const other = git(repo, ['commit-tree', `${first.branch}~1^{tree}`, '-p', 'release/1.1', '-m', 'other pin']);
    git(repo, ['push', '-q', 'origin', `${other}:refs/heads/release/1.1`]);
    const tree = join(opts.workDir!, 'hz_fix-vite-v1.1.0');
    expect(takeInBase(tree, 'release/1.1')).toBe(false);
    expect(git(tree, ['status', '--porcelain'])).toBe('');
    expect(pin(first.branch, 'vite')).toBe('6.4.6');
  });

  it.skipIf(process.platform === 'win32')('pushes the branch, opens a draft PR once, then reuses it', () => {
    const { repo, opts, exposures } = setup();
    const origin = join(tmp(), 'origin.git');
    git(tmp(), ['init', '-q', '--bare', origin]);
    git(repo, ['remote', 'add', 'origin', origin]);
    git(repo, ['push', '-q', 'origin', 'release/1.0']);
    const bin = join(tmp(), 'bin');
    const log = join(bin, 'gh.log');
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/sh\necho "$@" >> "${log}"\ncase "$2" in\n  list) [ -f "${bin}/created" ] && echo https://github.com/o/s/pull/7 ;;\n  create) touch "${bin}/created"; echo https://github.com/o/s/pull/7 ;;\nesac\nexit 0\n`,
    );
    chmodSync(join(bin, 'gh'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}`, HZ_PUBLISH: '1' };
    const v100 = exposures('CVE-2021-21315')[1]!;
    const first = proposeFix(v100, 'systeminformation', [], { ...opts, env })!;
    expect(first.prUrl).toBe('https://github.com/o/s/pull/7');
    expect(git(origin, ['rev-parse', first.branch])).toBe(git(repo, ['rev-parse', first.branch]));
    const second = proposeFix(v100, 'systeminformation', [], { ...opts, env })!;
    expect(second.prUrl).toBe(first.prUrl);
    const calls = readFileSync(log, 'utf8');
    expect(calls.match(/pr create --draft --base release\/1.0/g)).toHaveLength(1);
    expect(calls).toMatch(/pr edit/);
  });
});
