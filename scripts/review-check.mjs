import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

class Blocked extends Error {}

function requireProof(condition, reason) {
  if (!condition) throw new Blocked(reason);
}

function validId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

// GitHub returns reviews in submission order. A comment is not a new vote.
async function latestVotes(get, path) {
  const votes = new Map();
  for (let page = 1; page <= 100; page++) {
    const reviews = await get(`${path}/reviews?per_page=100&page=${page}`);
    requireProof(Array.isArray(reviews), 'Invalid review list');
    for (const review of reviews) {
      if (['COMMENTED', 'PENDING'].includes(review.state)) continue;
      requireProof(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)
        && validId(review.user?.id) && validId(review.id), 'Unverifiable review');
      votes.set(review.user.id, review);
    }
    if (reviews.length < 100) return votes;
  }
  throw new Blocked('Review history too large to verify');
}

export async function checkReview({ pr, head, get }) {
  const audit = [];
  try {
    requireProof(/^[1-9]\d*$/.test(pr) && validId(Number(pr)) && /^[a-f0-9]{40}$/.test(head),
      'Expected a positive PR number and full lowercase head SHA');
    audit.push(`PR #${pr} · expected head \`${head}\``);
    const path = `/pulls/${pr}`;
    async function readAuthor() {
      const pull = await get(path);
      requireProof(pull.number === Number(pr) && pull.state === 'open' && pull.merged === false,
        'PR is not open');
      requireProof(pull.head?.sha === head, 'PR head differs from expected SHA');
      requireProof(validId(pull.user?.id), 'Unknown author');
      return pull.user.id;
    }
    const author = await readAuthor();
    const votes = await latestVotes(get, path);
    const current = [...votes.values()].filter(v => v.user.id !== author);
    requireProof(!current.some(v => v.state === 'CHANGES_REQUESTED'), 'Outstanding changes requested');
    const approvals = current.filter(v => v.state === 'APPROVED' && v.commit_id === head
      && v.user.type === 'User');
    requireProof(approvals.length, 'No current non-author human approval on this head');
    let approved = false;
    for (const { user, id } of approvals) {
      requireProof(/^[a-zA-Z0-9_-]+$/.test(user.login ?? ''), 'Invalid reviewer login');
      const access = await get(`/collaborators/${user.login}/permission`);
      requireProof(access.user?.id === user.id, 'Reviewer identity not confirmed');
      if (!['write', 'maintain', 'admin'].includes(access.permission)) continue;
      audit.push(`Review ${id} · reviewer \`${user.login}\` (ID ${user.id}) · ${access.permission}`);
      approved = true;
      break;
    }
    requireProof(approved, 'No reviewer with confirmed write access');
    requireProof(await readAuthor() === author, 'PR author changed');
    return { ok: true, audit };
  } catch (error) {
    audit.push(error instanceof Blocked ? error.message : 'GitHub response unavailable or invalid');
    return { ok: false, audit };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_STEP_SUMMARY, PR_NUMBER, EXPECTED_HEAD } = process.env;
  const result = await checkReview({
    pr: PR_NUMBER, head: EXPECTED_HEAD,
    async get(path) {
      requireProof(GITHUB_TOKEN && GITHUB_REPOSITORY, 'Missing GitHub credentials or repository');
      const response = await globalThis.fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      requireProof(response.ok, `GitHub ${path.startsWith('/collaborators/') ? 'permission' : 'PR'} lookup failed (HTTP ${response.status})`);
      return response.json();
    },
  });
  const verdict = result.ok ? 'PASS' : 'BLOCKED';
  appendFileSync(GITHUB_STEP_SUMMARY, `## Backport review: ${verdict}\n\n${result.audit.join('\n\n')}\n`);
  if (!result.ok) process.exitCode = 1;
}
