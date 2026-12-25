import { describe, expect, it, vi } from 'vitest';
import { managedAdapters } from '../src/verification/adapters/managed.js';
import type { Files } from '../src/verification/adapters/native.js';

const old = '1.9.0';
const target = '1.10.0';
const examples = [
  {
    key: 'ruby', name: 'rack', command: 'env', result: 'Gemfile.lock',
    input: {
      Gemfile: `source "https://rubygems.org"\n\ngem "rack", "${old}"\n`,
      'Gemfile.lock': `GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (${old})\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rack (= ${old})\n\nBUNDLED WITH\n   2.5.1\n`,
    },
    extra: 'eval_gemfile "other"\n',
  },
  {
    key: 'maven', name: 'org.test:lib', command: 'mvn', result: 'tree.txt',
    input: {
      'pom.xml': `<project><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>app</artifactId><version>1.0.0</version><dependencies><dependency><groupId>org.test</groupId><artifactId>lib</artifactId><version>${old}</version></dependency></dependencies></project>`,
    },
    extra: '<build><plugins/></build>',
  },
  {
    key: 'dotnet', name: 'Library', command: 'dotnet', result: 'packages.lock.json',
    input: {
      'App.csproj': `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Library" Version="[${old}]" /></ItemGroup></Project>`,
      'packages.lock.json': JSON.stringify({ version: 1, dependencies: { 'net8.0': { Library: {
        type: 'Direct', requested: `[${old}, ${old}]`, resolved: old, contentHash: 'A'.repeat(86) + '==',
      } } } }, null, 2),
    },
    extra: '<Import Project="external"/>',
  },
] as const;

for (const { key, name, command, result, input, extra } of examples) {
  const adapter = managedAdapters[key];
  const path = adapter.paths[0]!;
  const files: Files = input;
  const outputs: Files = {
    ...files, 'tree.txt': `example:app:jar:1.0.0\n\\- org.test:lib:jar:${old}:compile\n`,
  };
  function runner(corrupt?: string) {
    return vi.fn((...args: string[]) => {
      if (args[0] !== 'cat') return '';
      const file = args[1]!;
      return outputs[file]!.replaceAll(old, target) + (file === corrupt ? 'unexpected' : '');
    });
  }
  describe(key, () => {
    it('requires the offline manager and checks both outputs', () => {
      const run = runner();
      adapter.update(files, name, target, run);
      expect(run.mock.calls.map(args => args[0])).toEqual(['sed', command, 'cat', 'cat']);
      expect(run.mock.calls[1]).toContain({ ruby: '--local', maven: '-o', dotnet: '/nuget' }[key]);
      for (const file of [path, result]) {
        expect(() => adapter.update(files, name, target, runner(file))).toThrow();
      }
    });
    it('rejects ambiguity, executable content and non-upgrades before staging edits', () => {
      const run = runner();
      for (const value of [old, '1.8.9', '2.0.0-beta', '2.0.0/e']) {
        expect(() => adapter.update(files, name, value, run)).toThrow();
      }
      for (const text of [files[path]! + extra, files[path]!.repeat(2), files[path]!.replace(old, `~${old}`)]) {
        expect(() => adapter.update({ ...files, [path]: text }, name, target, run)).toThrow();
      }
      expect(() => adapter.update(files, 'other', target, run)).toThrow();
      if (result !== 'tree.txt') {
        expect(() => adapter.update({ ...files, [result]: files[result]!.replace(old, target) }, name, target, run)).toThrow();
      }
      expect(run).not.toHaveBeenCalled();
    });
  });
}
