import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunner } from '../src/verification/runner.js';
import { expect, it, vi } from 'vitest';
import { adapters } from '../src/verification/adapters/native.js';

for (const [ecosystem, name] of [['cargo', 'serde'], ['composer', 'vendor/lib']] as const) {
  const adapter = adapters[ecosystem];
  const files = Object.fromEntries(adapter.paths.map(path => [path, 'before']));
  const target = '1.10.0';
  function sandbox(old = '1.9.0', resolved = target, stale = '') {
    return vi.fn((...args: string[]) => {
      if (args[0] === 'python') return args.at(-1) === 'edit' ? old : resolved;
      if (args[0] === 'cat') return args[1] === stale ? 'before' : 'after';
      return '';
    });
  }
  it.runIf(process.env.REMEDIATION_PYTHON_IMAGE)(`${ecosystem} parses real pins and refuses ambiguous locks in isolation`, () => {
    const root = mkdtempSync(join(tmpdir(), 'pins-'));
    const manifest = ecosystem === 'cargo' ? '[package]\nname="app"\n[dependencies]\nserde = "=1.9.0"'
      : '{"require":{"vendor/lib":"1.9.0"}}';
    const entry = '[[package]]\nname="serde"\nversion="1.9.0"\nsource="registry+https://github.com/rust-lang/crates.io-index"\n';
    const pkg = { name, version: 'v1.9.0' };
    try {
      for (const count of [1, 2]) {
        writeFileSync(join(root, adapter.paths[0]!), manifest);
        writeFileSync(join(root, adapter.paths[1]!), ecosystem === 'cargo' ? entry.repeat(count) : JSON.stringify({ packages: Array(count).fill(pkg) }));
        const runner = createRunner(root, root, process.env.REMEDIATION_PYTHON_IMAGE!);
        try {
          const run = sandbox();
          adapter.update(files, name, target, run);
          const result = runner('candidate', { id: 'pins', argv: run.mock.calls[0]! });
          if (count === 1) {
            expect(result.exit).toBe(0);
            expect(result.stdout.trim()).toBe('1.9.0');
          } else expect(result.exit).toBe(1);
        } finally { runner.close(); }
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 120_000);
  it(`${ecosystem} resolves offline and checks both outputs`, () => {
    const run = sandbox();
    adapter.update(files, name, target, run);
    expect(run.mock.calls[1]).toEqual(ecosystem === 'cargo'
      ? ['cargo', 'update', '--offline', '-p', name, '--precise', target]
      : ['env', 'COMPOSER_DISABLE_NETWORK=1', 'composer', 'update', name, '--no-install', '--no-plugins', '--no-scripts', '--no-interaction', '--no-audit']);
    for (const path of adapter.paths) expect(run).toHaveBeenCalledWith('cat', path);
  });
  it(`${ecosystem} refuses invalid names, downgrades and stale outputs`, () => {
    const run = sandbox('2.0.0');
    expect(() => adapter.update(files, '--help', target, run)).toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(() => adapter.update(files, name, target, run)).toThrow(/downgrade/);
    expect(run).toHaveBeenCalledTimes(1);
    expect(() => adapter.update(files, name, target, sandbox(undefined, '1.11.0'))).toThrow();
    for (const path of adapter.paths) expect(() => adapter.update(files, name, target, sandbox(undefined, target, path))).toThrow();
  });
}

it('rejects numeric downgrades across the original registries including npm range resolutions', () => {
  const dependencies = { lib: '^1.0.0' };
  const npm = { 'package.json': JSON.stringify({ dependencies }), 'package-lock.json': JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies }, 'node_modules/lib': { version: '1.10.0' } },
  }) };
  const py = { 'requirements.in': 'lib==1.10', 'requirements.txt': 'lib==1.10' };
  const run = vi.fn(() => JSON.stringify({ Require: [{ Path: 'org/lib', Version: 'v1.10.0' }] }));
  expect(() => adapters.npm.update(npm, 'lib', '1.9.0', run)).toThrow(/downgrade/);
  expect(() => adapters.python.update(py, 'lib', '1.9.0', run)).toThrow(/downgrade/);
  expect(() => adapters.go.update({}, 'org/lib', 'v1.9.0', run)).toThrow(/downgrade/);
  expect(run).toHaveBeenCalledTimes(1);
});
