import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { platform } from '../src/platform/cli.js';
import { deliver } from '../src/platform/delivery.js';
import type { Case, Report } from '../src/platform/types.js';

const secret = '<!channel> @everyone [secret](https://bad.example)';
const item: Case = {
  id: 'CVE-2026-1234', key: secret, repo: secret, ref: secret, revision: secret, ecosystem: 'npm',
  name: secret, version: secret, path: secret, summary: secret, fixes: [secret], firstSeen: secret,
  deadline: '2026-12-23T00:00:00Z', proposal: { status: 'blocked', reason: secret, rollback: secret, patch: secret },
};
const report: Report = { generatedAt: '', assessments: [{
  repo: secret, ref: secret, revision: secret, components: [], cases: [item], warnings: [secret],
}] };
const env = {
  HZ_NOTIFY_TARGETS: 'slack,teams,jira', HZ_DASHBOARD_URL: 'https://dashboard.example/pilot',
  HZ_SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/A/B/secret',
  HZ_TEAMS_WEBHOOK_URL: 'https://example.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1&sig=secret',
  HZ_JIRA_SITE: 'https://example.atlassian.net', HZ_JIRA_PROJECT: 'TEST',
  HZ_JIRA_EMAIL: 'test@example.com', HZ_JIRA_TOKEN: 'secret',
};
const post = vi.fn<typeof fetch>();
let dir: string;
beforeEach(async () => {
  vi.stubGlobal('fetch', post.mockReset());
  dir = await mkdtemp(join(tmpdir(), 'hz-delivery-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { force: true, recursive: true });
});

it('previews only simulated pilot payloads without using destinations or state', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const key of Object.keys(env)) vi.stubEnv(key, undefined);
  await platform(['preview'], dir);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await platform(['preview'], dir);
  expect(log).toHaveBeenCalledTimes(2);
  for (const [output] of log.mock.calls) {
    const { simulation, slack, teams, jira } = JSON.parse(output);
    expect(simulation).toBe('Synthetic pilot; nothing sent');
    const summary = jira.fields.summary;
    expect(summary).toMatch(/^\[SIMULATED\] Hour Zero: Advisory\./);
    expect(jira.fields.project.key).toBe('DEMO');
    expect(slack.blocks[0].text.text).toBe(summary);
    expect(teams.attachments[0].content.body[0].text).toBe(summary);
    expect(output).toContain('https://dashboard.invalid/pilot');
    expect(output).not.toMatch(/secret|example|Authorization|@pilot|PILOT-/);
  }
  for (const flag of ['--send', '--github', '--osv', '--targets=other', '--catalog=other']) {
    await expect(platform(['preview', flag], dir)).rejects.toThrow();
  }
  expect(post).not.toHaveBeenCalled();
  expect(await readdir(dir)).toEqual([]);
});

it('never requests action for decisions already recorded', async () => {
  const reviewed = structuredClone(report);
  reviewed.assessments[0]!.cases[0]!.review = { decision: 'rejected', reviewer: 'pilot', at: '2026-12-22T01:00:00Z' };
  expect(await deliver(reviewed, dir, env)).toEqual([]);
  expect(post).not.toHaveBeenCalled();
});

it('sends only the action, safe identifier, deadline and dashboard; isolates Jira credentials', async () => {
  post.mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(new Response('{}', { status: 201 }));
  expect(await deliver(report, dir, env)).toEqual([]);
  expect(post).toHaveBeenCalledTimes(3);
  for (const [url, init] of post.mock.calls) {
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal) });
    for (const text of ['CVE-2026-1234', 'Investigate blocked fix', '2026-12-23', env.HZ_DASHBOARD_URL]) expect(init?.body).toContain(text);
    expect(init?.body).not.toMatch(/secret|@|channel|bad\.example/);
    if (url === `${env.HZ_JIRA_SITE}/rest/api/3/issue`) {
      expect(init?.headers).toHaveProperty('Authorization', `Basic ${Buffer.from('test@example.com:secret').toString('base64')}`);
      expect(JSON.parse(String(init?.body)).fields.project.key).toBe('TEST');
    } else expect(init?.headers).not.toHaveProperty('Authorization');
  }
  expect(await deliver({ ...report, generatedAt: 'later' }, dir, env)).toEqual([]);
  expect(post).toHaveBeenCalledTimes(3);
  expect(await readdir(join(dir, 'delivery'))).toEqual(Array(3).fill(expect.stringMatching(/^[0-9a-f]{64}$/)));
});

it('retries only failed targets, redacts errors and recognizes changed destinations', async () => {
  post.mockResolvedValueOnce(new Response('ok')).mockRejectedValueOnce(new Error(secret))
    .mockResolvedValueOnce(new Response(secret, { status: 403 }));
  expect(await deliver(report, dir, env)).toEqual(['teams: request failed or timed out', 'jira: HTTP 403']);
  post.mockResolvedValueOnce(new Response()).mockResolvedValueOnce(new Response(null, { status: 201 }));
  expect(await deliver(report, dir, env)).toEqual([]);
  expect(post).toHaveBeenCalledTimes(5);
  post.mockResolvedValueOnce(new Response(null, { status: 201 }));
  expect(await deliver(report, dir, { ...env, HZ_JIRA_PROJECT: 'NEW' })).toEqual([]);
  expect(post).toHaveBeenCalledTimes(6);
});

it('rejects missing opt-in, unsafe links and lookalike hosts without posting', async () => {
  for (const config of [
    { HZ_NOTIFY_TARGETS: '' }, { HZ_NOTIFY_TARGETS: secret }, { HZ_DASHBOARD_URL: 'https://token@dashboard.example' },
    { HZ_DASHBOARD_URL: 'https://dashboard.example/?token=secret' }, { HZ_DASHBOARD_URL: 'http://dashboard.example' },
  ]) expect(await deliver(report, dir, { ...env, ...config })).toHaveLength(1);
  expect(await deliver(report, dir, {
    ...env, HZ_SLACK_WEBHOOK_URL: env.HZ_SLACK_WEBHOOK_URL.replace('.com/', '.com.evil/'),
    HZ_TEAMS_WEBHOOK_URL: env.HZ_TEAMS_WEBHOOK_URL.replace('https:', 'http:'),
    HZ_JIRA_SITE: 'https://example.atlassian.net@evil.example',
  })).toHaveLength(3);
  expect(post).not.toHaveBeenCalled();
});

it('omits hostile advisory IDs and does not record failed acknowledgements', async () => {
  const unsafe = { ...report, assessments: report.assessments.map(a => ({ ...a, cases: [{ ...item, id: secret }] })) };
  const slack = { ...env, HZ_NOTIFY_TARGETS: 'slack' };
  post.mockResolvedValueOnce(new Response(secret)).mockResolvedValueOnce(new Response('ok'));
  expect(await deliver(unsafe, dir, slack)).toEqual(['slack: missing acknowledgement']);
  expect(await deliver(unsafe, dir, slack)).toEqual([]);
  expect(post.mock.calls[0]?.[1]?.body).not.toMatch(/secret|@|channel/);
});
