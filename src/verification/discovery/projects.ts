const nodeLocks = new Map([
  ['pnpm-lock.yaml', 'pnpm'], ['pnpm-workspace.yaml', 'pnpm'], ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'],
]);

// Only emit fixed argv from known conventions, never script bodies or README examples.
const conventions: [RegExp, string, string, string][] = [
  [/^go\.mod$/, 'go', 'go test ./...', 'go build ./...'],
  [/^Cargo\.toml$/, 'cargo', 'cargo test', 'cargo build'],
  [/^pom\.xml$/, 'maven', 'mvn test', 'mvn package'],
  [/^build\.gradle(?:\.kts)?$/, 'gradle', 'gradle test', 'gradle build'],
  [/\.(?:csproj|fsproj|vbproj|sln|slnx)$/, 'dotnet', 'dotnet test', 'dotnet build'],
  [/^Gemfile$/, 'bundler', 'bundle exec rake test', ''],
  [/^composer\.json$/, 'composer', 'vendor/bin/phpunit', ''],
  [/^Package\.swift$/, 'swift', 'swift test', 'swift build'],
  [/^mix\.exs$/, 'mix', 'mix test', 'mix compile'],
  [/^pubspec\.yaml$/, 'pub', 'dart test', ''],
  [/^deno\.jsonc?$/, 'deno', 'deno test', ''],
  [/^CMakeLists\.txt$/, 'cmake', 'ctest --test-dir build', 'cmake --build build'],
];

export function describeProject(cwd: string, files: Set<string>, read: (cwd: string, name: string) => string, inherited?: string) {
  const manifests: string[] = [];
  const managers = new Set<string>();
  const testCommands: string[][] = [];
  const buildCommands: string[][] = [];
  let workspace = ['pnpm-workspace.yaml', 'go.work', 'settings.gradle', 'settings.gradle.kts', 'nx.json', 'lerna.json'].some(name => files.has(name));
  let nodeManager = [...nodeLocks].find(([lock]) => files.has(lock))?.[1] ?? inherited;
  if (files.has('package.json')) {
    manifests.push('package.json');
    const text = read(cwd, 'package.json');
    let pkg;
    try { pkg = JSON.parse(text); } catch { /* Keep manifest evidence even when malformed. */ }
    const declared = typeof pkg?.packageManager === 'string' && /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager)?.[1];
    nodeManager = declared || nodeManager || 'npm';
    managers.add(nodeManager!);
    workspace ||= !!pkg?.workspaces;
    for (const key of ['test', 'test:unit', 'test:integration', 'test:e2e', 'e2e', 'smoke', 'build']) {
      const script = pkg?.scripts?.[key];
      if (typeof script !== 'string' || !script.trim() || script.includes('no test specified')) continue;
      (key === 'build' ? buildCommands : testCommands).push([nodeManager!, 'run', key]);
    }
  }
  const python = ['pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'Pipfile', 'pytest.ini'].filter(name => files.has(name));
  if (python.length) {
    manifests.push(...python);
    const manager = files.has('uv.lock') ? 'uv' : files.has('poetry.lock') ? 'poetry' : files.has('Pipfile') ? 'pipenv' : 'pip';
    managers.add(manager);
    testCommands.push(manager === 'pip' ? ['python', '-m', 'pytest'] : [manager, 'run', 'pytest']);
    if (files.has('pyproject.toml')) buildCommands.push(['python', '-m', 'build']);
  }
  for (const [pattern, manager, test, build] of conventions) {
    const matches = [...files].filter(name => pattern.test(name)).sort((a, b) => a.localeCompare(b, 'en'));
    if (!matches.length) continue;
    manifests.push(...matches);
    managers.add(manager);
    if (test) testCommands.push(test.split(' '));
    if (build) buildCommands.push(build.split(' '));
  }
  for (const [name, tool] of [['Makefile', 'make'], ['justfile', 'just'], ['Justfile', 'just']] as const) {
    if (!files.has(name)) continue;
    manifests.push(name);
    const text = read(cwd, name);
    for (const match of text.matchAll(/^(test|check|smoke|e2e|build)\s*:(?!=)/gm)) {
      const target = match[1]!;
      (target === 'build' ? buildCommands : testCommands).push([tool, target]);
    }
  }
  for (const name of ['test.sh', 'smoke.sh', 'build.sh']) {
    if (!files.has(name)) continue;
    manifests.push(name);
    (name === 'build.sh' ? buildCommands : testCommands).push(['sh', name]);
  }
  return { cwd, manifests, workspace, nodeManager, packageManagers: [...managers], testCommands, buildCommands };
}
