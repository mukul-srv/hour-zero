import type { Files, Run } from './native.js';

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Expected a supported single direct pin and matching offline resolution');
}

function version(value: string) {
  check(/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(value));
  return value.split('.').map(Number);
}

// Only numeric triples reach sed. Require a unique occurrence even in metadata.
function edit(run: Run, path: string, text: string, old: string, target: string) {
  const before = version(old);
  const after = version(target);
  const first = before.findIndex((part, i) => part !== after[i]);
  check(first >= 0 && before[first]! < after[first]! && text.split(old).length === 2);
  run('sed', '-i', `s/${old.replaceAll('.', '\\.')}/${target}/`, path);
  const expected = text.replace(old, target);
  return () => check(run('cat', path) === expected);
}

function ruby(files: Files, name: string, target: string, run: Run) {
  const text = files.Gemfile!;
  const pin = /^source "https:\/\/rubygems\.org"\n\n?gem "([a-z][a-z0-9_-]*)", "([\d.]+)"\n$/.exec(text);
  check(pin && pin[1] === name);
  const lock = files['Gemfile.lock']!;
  const bundler = /\nBUNDLED WITH\n {3}(2\.\d+\.\d+)\n$/.exec(lock);
  check(bundler);
  const expected = (v: string) => `GEM\n  remote: https://rubygems.org/\n  specs:\n    ${name} (${v})\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  ${name} (= ${v})\n\nBUNDLED WITH\n   ${bundler[1]}\n`;
  check(lock === expected(pin[2]!));
  const verify = edit(run, 'Gemfile', text, pin[2]!, target);
  run('env', 'BUNDLE_IGNORE_CONFIG=1', 'BUNDLE_PLUGINS=false', 'BUNDLE_FORCE_RUBY_PLATFORM=true',
    'BUNDLE_VERSION=system', 'bundle', 'lock', '--local');
  verify();
  check(run('cat', 'Gemfile.lock') === expected(target));
}

// Match the entire document, not a dependency fragment inside arbitrary XML.
const pom = /^<project(?: xmlns="http:\/\/maven\.apache\.org\/POM\/4\.0\.0")?>\s*<modelVersion>4\.0\.0<\/modelVersion>\s*<groupId>([a-zA-Z][\w.-]*)<\/groupId>\s*<artifactId>([a-zA-Z][\w.-]*)<\/artifactId>\s*<version>([\d.]+)<\/version>\s*<dependencies>\s*<dependency>\s*<groupId>([a-zA-Z][\w.-]*)<\/groupId>\s*<artifactId>([a-zA-Z][\w.-]*)<\/artifactId>\s*<version>([\d.]+)<\/version>\s*<\/dependency>\s*<\/dependencies>\s*<\/project>\s*$/;

function maven(files: Files, name: string, target: string, run: Run) {
  const text = files['pom.xml']!;
  const pin = pom.exec(text);
  check(pin && `${pin[4]}:${pin[5]}` === name && `${pin[1]}:${pin[2]}` !== name);
  version(pin[3]!);
  const verify = edit(run, 'pom.xml', text, pin[6]!, target);
  run('mvn', '-o', '-B', 'org.apache.maven.plugins:maven-dependency-plugin:3.8.1:tree', '-DoutputFile=tree.txt');
  verify();
  check(run('cat', 'tree.txt') === `${pin[1]}:${pin[2]}:jar:${pin[3]}\n\\- ${name}:jar:${target}:compile\n`);
}

const project = /^<Project Sdk="Microsoft\.NET\.Sdk">\s*<PropertyGroup>\s*<TargetFramework>net8\.0<\/TargetFramework>\s*<\/PropertyGroup>\s*<ItemGroup>\s*<PackageReference Include="([A-Za-z][\w.-]*)" Version="\[([\d.]+)\]"\s*\/>\s*<\/ItemGroup>\s*<\/Project>\s*$/;

function dotnet(files: Files, name: string, target: string, run: Run) {
  const text = files['App.csproj']!;
  const pin = project.exec(text);
  check(pin && pin[1] === name);
  function validate(lock: string, v: string) {
    const hash = /"contentHash":\s*"([A-Za-z0-9+/]{86}==)"/.exec(lock);
    check(hash);
    const expected = { version: 1, dependencies: { 'net8.0': { [name]: {
      type: 'Direct', requested: `[${v}, ${v}]`, resolved: v, contentHash: hash[1],
    } } } };
    // Comparing serialized text also rejects repeated JSON keys.
    check(lock.trimEnd() === JSON.stringify(expected, null, 2));
  }
  validate(files['packages.lock.json']!, pin[2]!);
  const verify = edit(run, 'App.csproj', text, pin[2]!, target);
  run('dotnet', 'restore', 'App.csproj', '--source', '/nuget', '--use-lock-file', '--force-evaluate',
    '-p:NuGetAudit=false', '-p:ImportDirectoryBuildProps=false', '-p:ImportDirectoryBuildTargets=false');
  verify();
  validate(run('cat', 'packages.lock.json'), target);
}

export const managedAdapters = {
  ruby: { paths: ['Gemfile', 'Gemfile.lock'], update: ruby },
  maven: { paths: ['pom.xml'], update: maven },
  dotnet: { paths: ['App.csproj', 'packages.lock.json'], update: dotnet },
};
