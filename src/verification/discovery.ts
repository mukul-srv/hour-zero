import { lstatSync, opendirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { summarise } from '../llm/ollama.js';
import { describeProject } from './discovery/projects.js';

const ignored = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', 'coverage', 'bin', 'obj', 'venv', '__pycache__', 'out']);
const extensions = new Map(Object.entries({
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', scala: 'Scala', rb: 'Ruby', php: 'PHP',
  cs: 'C#', fs: 'F#', c: 'C', cpp: 'C++', cc: 'C++', swift: 'Swift', ex: 'Elixir', dart: 'Dart', lua: 'Lua', sh: 'Shell',
}));

/** Static evidence only. Even a conventional test command runs arbitrary repository code. */
export function discover(root: string) {
  const base = resolve(root);
  if (!lstatSync(base).isDirectory()) throw new Error('Expected a non-symlink repository directory');
  const languages = new Set<string>();
  const services: string[] = [];
  const contracts: string[] = [];
  const tests: string[] = [];
  const directories = new Map<string, Set<string>>();
  const pending = ['.'];
  let remaining = 10000;
  let truncated = false;
  let readBudget = 2 * 1024 * 1024;
  function manifest(cwd: string, name: string) {
    const path = join(base, cwd, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > Math.min(readBudget, 131072)) {
      truncated = true;
      return '';
    }
    readBudget -= stat.size;
    return readFileSync(path, 'utf8');
  }
  for (const cwd of pending) {
    const files = new Set<string>();
    directories.set(cwd, files);
    const dir = opendirSync(join(base, cwd));
    try {
      for (let entry; (entry = dir.readSync());) {
        if (--remaining < 0) { truncated = true; break; }
        const name = entry.name;
        if (!/^[\w][\w .+-]{0,119}$/.test(name) || /secret|credential|password|token|private.key/i.test(name)) continue;
        const path = cwd === '.' ? name : `${cwd}/${name}`;
        if (entry.isDirectory() && !ignored.has(name)) {
          if (pending.length < 1500 && path.split('/').length <= 10) pending.push(path);
          else truncated = true;
        }
        if (!entry.isFile()) continue;
        files.add(name);
        const language = extensions.get(name.slice(name.lastIndexOf('.') + 1));
        if (language) languages.add(language);
        if (/^(?:dockerfile(?:\..*)?|(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml|Procfile)$/i.test(name)) services.push(path);
        if (/^(?:openapi|swagger|asyncapi).*\.(?:json|ya?ml)$|\.(?:proto|graphqls?|gql|feature|schema\.json)$/i.test(name)) contracts.push(path);
        if (language && /(?:^|\/)(?:tests?|spec|e2e|__tests__)\/|(?:(?:^|\/)test_|[._](?:test|spec)\.|Test\.java$)/.test(path)) tests.push(path);
      }
    } finally { dir.closeSync(); }
    if (remaining < 0) break;
  }
  const projects = [];
  const packageManagers = new Set<string>();
  const suggestedChecks = [];
  const inherited = new Map<string, string>();
  const alphabetical = (a: string, b: string) => a.localeCompare(b, 'en');
  for (const cwd of [...directories.keys()].sort(alphabetical)) {
    const parent = cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '.';
    const project = describeProject(cwd, directories.get(cwd)!, manifest, inherited.get(parent));
    if (project.nodeManager) inherited.set(cwd, project.nodeManager);
    if (!project.manifests.length && cwd !== '.') continue;
    for (const manager of project.packageManagers) packageManagers.add(manager);
    for (const argv of project.testCommands) {
      suggestedChecks.push({ id: `behavior-${suggestedChecks.length + 1}`, kind: 'behavior' as const, argv, cwd });
    }
    projects.push(project);
  }
  return {
    reviewRequired: true, truncated, monorepo: projects.filter(p => p.manifests.some(name => !name.endsWith('.sh'))).length > 1 || projects.some(p => p.workspace),
    languages: [...languages].sort(alphabetical), packageManagers: [...packageManagers].sort(alphabetical), projects,
    services: services.sort(alphabetical), contracts: contracts.sort(alphabetical), tests: tests.sort(alphabetical), suggestedChecks,
  };
}

/** Optional reviewer hint only. Send no paths or source text; accept no model-authored commands. */
export async function suggestReviewPriority(profile: ReturnType<typeof discover>, env = process.env) {
  const candidates = profile.suggestedChecks.slice(0, 40).map(({ id, argv }) => ({ id, argv }));
  if (!candidates.length || !env.HZ_LLM_MODEL) return undefined;
  const answer = await summarise(
    `Which check best exercises application behavior? Return only its id. ${JSON.stringify(candidates)}`,
    '', { HZ_LLM_MODEL: env.HZ_LLM_MODEL, OLLAMA_HOST: '127.0.0.1:11434' },
  );
  return candidates.find(check => check.id === answer)?.id;
}
