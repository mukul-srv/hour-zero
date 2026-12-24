import { expect, it } from 'vitest';

const script = '../scripts/review-check.mjs';
const { checkReview } = await import(script);
const head = 'a'.repeat(40);
const old = 'b'.repeat(40);
const pull = { number: 7, state: 'open', merged: false, user: { id: 1 }, head: { sha: head } };
const user = { id: 2, login: 'reviewer', type: 'User' };
const vote = { id: 10, commit_id: head, state: 'APPROVED', user };
const permission = { permission: 'write', user };

async function verify(reviews: unknown[], access: unknown = permission, final = pull) {
  let reads = 0;
  return checkReview({
    pr: '7', head,
    async get(path: string) {
      if (path === '/pulls/7') return ++reads === 1 ? pull : final;
      if (path === '/collaborators/reviewer/permission') {
        if (access instanceof Error) throw access;
        return access;
      }
      const page = /^\/pulls\/7\/reviews\?per_page=100&page=(\d+)$/.exec(path);
      if (!page) throw new Error('Unexpected path');
      const end = Number(page[1]) * 100;
      return reviews.slice(end - 100, end);
    },
  });
}

it.each(['write', 'maintain', 'admin'])('records the current human approval with %s access', async role => {
  const result = await verify([
    { ...vote, id: 9, state: 'CHANGES_REQUESTED' }, vote, { state: 'COMMENTED' },
  ], { user, permission: role });
  expect(result.ok).toBe(true);
  expect(result.audit.join(' ')).toContain(head);
  expect(result.audit.join(' ')).toContain(`Review 10 · reviewer \`reviewer\` (ID 2) · ${role}`);
});

it('rejects missing, stale, self, bot, dismissed and conflicting votes', async () => {
  for (const reviews of [
    [], [{ ...vote, commit_id: old }], [{ ...vote, user: { ...user, id: 1 } }],
    [{ ...vote, user: { ...user, type: 'Bot' } }],
    [vote, { ...vote, id: 11, state: 'DISMISSED' }],
    [vote, { ...vote, id: 11, state: 'CHANGES_REQUESTED', user: { id: 3 } }],
    [vote, { ...vote, id: 11, commit_id: old }], [vote, { state: 'UNKNOWN' }],
  ]) expect((await verify(reviews)).ok).toBe(false);
});

it('honors a later page that revokes an approval', async () => {
  const first = [vote, ...Array(99).fill({ state: 'COMMENTED' })];
  expect((await verify(first)).ok).toBe(true);
  expect((await verify([...first, { ...vote, id: 11, state: 'CHANGES_REQUESTED' }])).ok).toBe(false);
});

it('blocks insufficient, unknown, mismatched and unavailable permissions without logging secrets', async () => {
  for (const access of [{ user, permission: 'read' }, { user }, { ...permission, user: { id: 3 } }, new Error('secret')]) {
    const result = await verify([vote], access);
    expect(result.ok).toBe(false);
    expect(result.audit.join(' ')).not.toContain('secret');
  }
});

it('rechecks the PR before passing', async () => {
  for (const change of [{ head: { sha: old } }, { state: 'closed' }, { merged: true }, { user: { id: 5 } }]) {
    expect((await verify([vote], permission, { ...pull, ...change })).ok).toBe(false);
  }
});

it('rejects invalid dispatch inputs before any requests', async () => {
  let called = false;
  for (const input of [{ pr: '7/../8', head }, { pr: '7', head: 'abcdef' }]) {
    expect((await checkReview({ ...input, get: () => { called = true; } })).ok).toBe(false);
  }
  expect(called).toBe(false);
});
