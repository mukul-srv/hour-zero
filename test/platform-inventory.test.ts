import { expect, it } from 'vitest';
import { advisorySource, parseNotices } from '../src/platform/advisories.js';
import { inventory, isManifest } from '../src/platform/inventory.js';

it('selects manifests by basename, not directory name or arbitrary suffix', () => {
  for (const file of ['package-lock.json', 'npm-shrinkwrap.json', 'requirements-dev.txt', 'pom.xml', 'go.mod', 'Dockerfile.prod', 'ci.Dockerfile', 'Containerfile']) {
    expect(isManifest(`apps/service/${file}`)).toBe(true);
  }
  for (const file of ['package.json', 'go.mod.bak', 'pom.xml/script', 'Dockerfile.dockerignore']) expect(isManifest(file)).toBe(false);
});

it('keeps nested npm versions, scopes, aliases and source manifests, deduplicating within each file', () => {
  const path = 'packages/app/package-lock.json';
  const result = inventory({
    [path]: JSON.stringify({ packages: {
      '': { version: '1.0.0' },
      'node_modules/@org/lib': { version: '2.0.0' },
      'node_modules/a/node_modules/@org/lib': { version: '1.0.0' },
      'node_modules/alias': { name: '@org/lib', version: '2.0.0' },
    } }),
    'npm-shrinkwrap.json': JSON.stringify({ dependencies: { a: { version: '0.1.0', dependencies: { '@org/lib': { version: '1.0.0' } } } } }),
  });
  expect(result.warnings).toEqual([]);
  expect(result.components).toEqual([
    { ecosystem: 'npm', path: 'npm-shrinkwrap.json', name: 'a', version: '0.1.0' },
    { ecosystem: 'npm', path: 'npm-shrinkwrap.json', name: '@org/lib', version: '1.0.0' },
    { ecosystem: 'npm', path, name: '@org/lib', version: '2.0.0' },
    { ecosystem: 'npm', path, name: '@org/lib', version: '1.0.0' },
  ]);
});

it('reads exact Python pins without following includes or evaluating markers', () => {
  const path = 'app/requirements.txt';
  const result = inventory({ [path]: `# header
My_Lib[extra] == 1.2.0 # comment
other==2.0; python_version < '3'
-r elsewhere.txt
b>=1
c==1.*` });
  expect(result.components).toEqual([
    { ecosystem: 'PyPI', name: 'my-lib', version: '1.2.0', path },
    { ecosystem: 'PyPI', name: 'other', version: '2.0', path },
  ]);
  expect(result.warnings).toHaveLength(2);
});

it('matches equivalent PyPI pins once per version without folding npm names', async () => {
  const names = ['my.package', 'My_Package', 'my-package'];
  const { components } = inventory({ 'requirements.txt': [...names.map(n => `${n}==1.2.3`), 'My_Package==2'].join('\n') });
  expect(components.map(c => c.version)).toEqual(['1.2.3', '2']);
  for (const name of names) {
    const notice = { ...components[0], id: 'TEST', summary: 'Test', fixes: [], name };
    const lookup = advisorySource(parseNotices([notice, { ...notice, ecosystem: 'npm' }]), false);
    expect(await lookup(components[0]!)).toHaveLength(1);
    expect(await lookup(components[1]!)).toEqual([]);
    expect(await lookup({ ...components[0]!, ecosystem: 'npm' })).toHaveLength(Number(name === 'my-package'));
  }
});

it('joins Maven text around comments in pins and properties without resolving parents', () => {
  const dep = (v: string) => `<dependency><groupId>g</groupId><artifactId>a</artifactId><version>${v}</version></dependency>`;
  const result = inventory({ 'pom.xml': `<project><parent><version>2.3</version></parent>
    <properties><v>1.<!-- note -->2.3</v></properties><dependencies>
    ${dep('1.<!-- note -->2.3')}${dep('${v}')}${dep('${parent.version}')}</dependencies></project>` });
  expect(result.components.map(c => c.version)).toEqual(['1.2.3']);
  expect(result.warnings.join(' ')).toMatch(/parent not resolved.*Unresolved Maven/);
});

it('reads direct Maven coordinates and literal local version properties only', () => {
  const path = 'pom.xml';
  const dep = (v: string) => `<dependency><groupId>org.test</groupId><artifactId>lib</artifactId><version>${v}</version></dependency>`;
  const result = inventory({ [path]: `<project xmlns="urn:maven">
    <dependencyManagement><dependencies>${dep('4')}</dependencies></dependencyManagement>
    <dependencies><!-- ${dep('0')} -->${dep('${lib.version}')}${dep('${missing}')}</dependencies>
    <properties><lib.version>1.0</lib.version></properties></project>` });
  expect(result.components).toEqual([{ ecosystem: 'Maven', name: 'org.test:lib', version: '1.0', path }]);
  expect(result.warnings).toHaveLength(2);
});

it('normalizes Go require lines and blocks and warns about replacements', () => {
  const path = 'go.mod';
  const result = inventory({ [path]: `module example.org/app
require example.org/a 1.0.0
require (
  example.org/b v2.0.0+incompatible // indirect
)
replace example.org/a => ../a` });
  expect(result.components).toEqual([
    { ecosystem: 'Go', name: 'example.org/a', version: 'v1.0.0', path },
    { ecosystem: 'Go', name: 'example.org/b', version: 'v2.0.0+incompatible', path },
  ]);
  expect(result.warnings[0]).toMatch(/replacement/);
});

it('prefers OCI digests over tags and skips stage references, scratch and variables', () => {
  const path = 'docker/Dockerfile';
  const digest = `sha256:${'a'.repeat(64)}`;
  const result = inventory({ [path]: `FROM --platform=$BUILDPLATFORM localhost:5000/team/app:1@${digest} AS Build
FROM build AS final
FROM scratch
from alpine:3.19
FROM $BASE
FROM node` });
  expect(result.components).toEqual([
    { ecosystem: 'OCI', name: 'localhost:5000/team/app', version: digest, path },
    { ecosystem: 'OCI', name: 'alpine', version: '3.19', path },
  ]);
  expect(result.warnings[0]).toMatch(/unresolved/i);
});

it('reports incomplete and empty inventories without executing or expanding input', () => {
  const result = inventory({ 'package-lock.json': '{', 'pom.xml': '<!DOCTYPE project SYSTEM "file:///private"><project/>', 'go.mod': 'require (' });
  expect(result.components).toEqual([]);
  for (const file of ['package-lock.json', 'pom.xml', 'go.mod']) expect(result.warnings.some(w => w.startsWith(file))).toBe(true);
  expect(inventory({}).warnings).toContainEqual(expect.stringMatching(/no inventory/i));
});
