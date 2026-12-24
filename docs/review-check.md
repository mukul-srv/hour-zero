# Check a backport review on GitHub

This optional check records GitHub review evidence for a [review-only backport](platform-remediation.md). It does not authenticate a local patch or prove that the PR contains it. Compare the proposed diff with the reviewed backport and check regression evidence separately.

1. In the repository hosting the PR, note the PR number and the **full 40-character lowercase SHA** of its latest head commit, not a merge preview or base commit.
2. Have a non-author teammate with write access review that revision using GitHub's **Approve** action. A comment, label, local sign-off or workflow dispatch is not approval.
3. In **Actions → Backport review check → Run workflow**, select the trusted default branch, enter the PR number and SHA, and run. The workflow must already exist on the default branch. Do not dispatch a modified workflow from a contributor branch.
4. Require a successful run from that branch and a **PASS** summary for the same repository, PR and SHA. Retain the run URL with the review record. The summary identifies the review, reviewer account ID/login and permission. Missing, skipped, failed or cancelled runs are not proof.

GitHub returns reviews in submission order. The latest decisive review per account counts; comments and pending reviews do not replace it. A dismissal invalidates that account's prior vote. Any outstanding non-author request for changes blocks the check, even on a prior revision. At least one other human GitHub account must have approved the exact head and still have write, maintain or admin access. The check reads the open PR again before passing. Very large histories (10,000+ reviews), unreadable responses or API failures block verification.

The workflow reads only the trusted verifier at the dispatch commit and GitHub REST metadata. It uses the ephemeral `GITHUB_TOKEN` with contents and pull requests read access; no OAuth service, personal token, install or PR checkout. If GitHub cannot confirm collaborator permissions (including HTTP 403/404), the check fails closed. Do not substitute author association or grant broader credentials. Use native branch protection and authorized human review if the token cannot supply this evidence.

This is point-in-time evidence, not an atomic merge gate. Reviews, access and the head can change during or after a run. Recheck after changes and enforce repository review rules independently. The workflow never posts, updates or merges a PR, runs PR code or applies a patch.

Offline synthetic tests: `npm test -- test/review-check.test.ts` (with project dev dependencies already installed).
