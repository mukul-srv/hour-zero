import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

interface Node { textContent: string; children: Node[]; [key: string]: unknown }

// Just enough DOM to run the demo script with other incidents.
function node(): Node {
  const classes: string[] = [];
  const el: Node = {
    textContent: '', children: [], dataset: {}, classes,
    classList: { add: (name: string) => classes.push(name) },
    append: (...added: Node[]) => { el.children.push(...added); },
    replaceChildren: (...added: Node[]) => { el.children = added; },
    setAttribute: () => {}, focus: () => {},
    get lastElementChild() { return el.children.at(-1); },
  };
  return el;
}

it('reports nothing blocked and shrinks the band when metrics are missing', async () => {
  const found = new Map<string, Node>();
  const get = (id: string) => found.get(id) ?? found.set(id, node()).get(id)!;
  const source = readFileSync('demo/app.js', 'utf8').replace(/const incidents = \[[\s\S]*?\n\];/,
    "const incidents = [{ id: 'X', name: 'x', fix: '2', version: '1' }];");
  runInNewContext(source, {
    document: { getElementById: get, querySelector: get, querySelectorAll: () => [], createElement: node },
    fetch: () => Promise.reject(new Error('offline')),
  });
  expect(get('verdict').textContent).toBe('1 fix needs review');
  (get('approve').onclick as () => void)();
  expect(get('verdict').textContent).toBe('All fixes reviewed');
  await new Promise(done => setTimeout(done));
  expect(get('footer').classes).toEqual(['quiet']);
});
