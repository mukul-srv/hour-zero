import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adapters, type Files } from './adapters/native.js';
import { createRunner } from './runner.js';

// The operator, never the repository, selects the trusted toolchain image.
export function remediate(root: string, request: unknown) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid request');
  const { ecosystem, dependency, target, image } = request as Record<string, unknown>;
  if (Object.keys(request).length !== 4 || !['dependency', 'ecosystem', 'image', 'target'].every(key => Object.hasOwn(request, key)) ||
      typeof ecosystem !== 'string' || !Object.hasOwn(adapters, ecosystem) ||
      typeof dependency !== 'string' || dependency.length > 255 || typeof image !== 'string' ||
      typeof target !== 'string' || target.length > 64 ||
      !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(ecosystem === 'go' && target.startsWith('v') ? target.slice(1) : target) ||
      (ecosystem === 'go' && !target.startsWith('v'))) throw new Error('Invalid remediation request');
  const adapter = adapters[ecosystem as keyof typeof adapters];
  if (!root || !lstatSync(root).isDirectory()) throw new Error('Expected a project directory');
  const stage = mkdtempSync(join(tmpdir(), 'remediation-'));
  try {
    const files: Files = {};
    for (const path of adapter.paths) {
      const source = join(root, path);
      const stat = lstatSync(source);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 900_000) throw new Error(`Unsafe input: ${path}`);
      const bytes = readFileSync(source);
      files[path] = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      writeFileSync(join(stage, path), bytes);
    }
    const runner = createRunner(stage, stage, image);
    try {
      const outputs: Files = {};
      function run(...argv: string[]) {
        const result = runner('candidate', { id: 'remediate', argv });
        if (result.exit !== 0) throw new Error(`Offline remediation failed: ${argv[0]}`);
        if (argv[0] === 'cat') outputs[argv[1]!] = result.stdout;
        return result.stdout;
      }
      adapter.update(files, dependency, target, run);
      const changes = adapter.paths.map(path => ({ path, before: files[path]!, after: outputs[path] ?? run('cat', path) }))
        .filter(change => change.before !== change.after);
      if (!changes.length) throw new Error('No changes generated');
      return { status: 'review-only' as const, ecosystem, dependency, target, changes };
    } finally {
      runner.close();
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
