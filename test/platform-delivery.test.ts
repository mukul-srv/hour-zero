import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { platform } from '../src/platform/cli.js';
import { dashboard } from '../src/platform/dashboard.js';
import { save } from '../src/platform/evidence.js';
import { deliver } from '../src/platform/delivery.js';
import type { Case, Report } from '../src/platform/types.js';

const secret = '<!channel> @everyone [secret](https://bad.example)';
const item: Case = {
  id: 'CVE-2026-1234', key: secret, repo: secret, ref: secret, revision: secret, ecosystem: 'npm',
  name: secret, version: secret, path: secret, summary: secret, fixes: [secret], firstSeen: secret,
  deadline: '2026-12-23T00:00:00Z', proposal: { status: 'blocked', reason: secret, rollback: secret, patch: secret },
};
const report: Report = { scope: 'Local advisory catalog only', generatedAt: '2026-12-22T00:00:00Z', assessments: [{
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

it('refuses configured pilot sends and crossing state boundaries', async () => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await platform(['pilot'], dir);
  await expect(platform(['notify', '--send'], dir)).rejects.toThrow('pilot');
  await expect(platform(['scan', '--targets', 'fixtures/platform/targets.json', '--osv'], dir)).rejects.toThrow('separate');
  expect(await deliver({ ...report, scope: 'unknown' }, dir, env)).toHaveLength(1);
  expect(post).not.toHaveBeenCalled();
  expect(await readdir(dir)).not.toContain('delivery');
});

function current(data: Report) {
  const copy = structuredClone(data);
  for (const assessment of copy.assessments) for (const c of assessment.cases) c.firstSeen = copy.generatedAt;
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return save(dir, { report: copy, source: 'test', history: { firstSeen: {}, reviews: {} } }, 'test');
}

it('refuses synthetic scope even when every advisory looks real', async () => {
  current({ ...report, scope: 'Local pilot · synthetic advisories' });
  await expect(platform(['notify', '--send'], dir)).rejects.toThrow('synthetic');
  expect(post).not.toHaveBeenCalled();
});

it('retains pending receipts unless retry matches verified evidence, provider confirmation and destination', async () => {
  post.mockRejectedValueOnce(new Error('timeout'));
  const [error] = await deliver(report, dir, { ...env, HZ_NOTIFY_TARGETS: 'jira' });
  const id = error!.split(' ').at(-1)!;
  const args = ['reconcile', id, 'not-sent', '--provider-confirmed'];
  const generation = current(report);
  await expect(platform(args.slice(0, -1), dir)).rejects.toThrow('--provider-confirmed');
  await writeFile(join(generation, 'report.json'), '{}');
  await expect(platform(args, dir)).rejects.toThrow('changed');
  current({ ...report, scope: 'Local pilot · synthetic advisories' });
  await expect(platform(args, dir)).rejects.toThrow('production');
  const reviewed = structuredClone(report);
  reviewed.assessments[0]!.cases[0]!.review = { decision: 'rejected', reviewer: 'r', at: report.generatedAt };
  current(reviewed);
  await expect(platform(args, dir)).rejects.toThrow('open case');
  current({ ...report, assessments: [] });
  await expect(platform(args, dir)).rejects.toThrow('open case');
  current(report);
  vi.stubEnv('HZ_JIRA_PROJECT', 'OTHER');
  await expect(platform(args, dir)).rejects.toThrow('destination');
  vi.stubEnv('HZ_JIRA_PROJECT', env.HZ_JIRA_PROJECT);
  vi.stubEnv('HZ_NOTIFY_TARGETS', 'slack');
  await expect(platform(args, dir)).rejects.toThrow('destination');
  expect(await readdir(join(dir, 'delivery'))).toEqual([`${id}.pending`]);
  vi.stubEnv('HZ_NOTIFY_TARGETS', 'jira');
  await platform(args, dir);
  expect(await readdir(join(dir, 'delivery'))).toEqual([]);
  expect(post).toHaveBeenCalledTimes(1);
});

it('reconciles lost Jira acceptance without creating another issue', async () => {
  const jira = { ...env, HZ_NOTIFY_TARGETS: 'jira' };
  post.mockRejectedValueOnce(new Error('accepted but response lost'));
  const [error] = await deliver(report, dir, jira);
  const id = error!.split(' ').at(-1)!;
  expect(await readdir(join(dir, 'delivery'))).toEqual([`${id}.pending`]);
  expect(await deliver(report, dir, jira)).toEqual([expect.stringContaining(`pending receipt; Case`)]);
  await expect(platform(['reconcile', '../bad', 'accepted'], dir)).rejects.toThrow('receipt ID');
  await expect(platform(['reconcile', id, 'accepted'], dir)).rejects.toThrow('--provider-confirmed');
  await platform(['reconcile', id, 'accepted', '--provider-confirmed'], dir);
  await expect(platform(['reconcile', id, 'not-sent'], dir)).rejects.toThrow('No unresolved');
  expect(await deliver(report, dir, jira)).toEqual([]);
  expect(post).toHaveBeenCalledTimes(1);
});

it('links each message to one repository row despite shared advisory and deadline', async () => {
  const data = { ...report, assessments: ['one', 'two'].map((repo, i) => ({ ...report.assessments[0]!, repo,
    cases: [{ ...item, repo, firstSeen: report.generatedAt, key: String(i).repeat(24) }] })) };
  post.mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(new Response('ok'));
  expect(await deliver(data, dir, { ...env, HZ_NOTIFY_TARGETS: 'slack' })).toEqual([]);
  const rows = dashboard(data).split('<details ').slice(1);
  expect(post).toHaveBeenCalledTimes(2);
  post.mock.calls.forEach(([, init], i) => {
    const ref = String(init?.body).match(/Case [a-f0-9]{12}/)![0];
    expect(rows.filter(row => row.includes(ref))).toEqual([rows[i]]);
    expect(rows[i]).toContain(`data-repo="${data.assessments[i]!.repo}"`);
  });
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
  const errors = await deliver(report, dir, env);
  expect(errors).toEqual([expect.stringMatching(/^teams: request failed or timed out; Case [a-f0-9]{12}; reconcile [a-f0-9]{64}$/), 'jira: HTTP 403']);
  current(report);
  await platform(['reconcile', errors[0]!.split(' ').at(-1)!, 'not-sent', '--provider-confirmed'], dir);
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
  const errors = await deliver(unsafe, dir, slack);
  expect(errors).toEqual([expect.stringMatching(/^slack: missing acknowledgement; Case [a-f0-9]{12}; reconcile [a-f0-9]{64}$/)]);
  expect(await deliver(unsafe, dir, slack)).toEqual([expect.stringContaining('pending receipt')]);
  expect(post).toHaveBeenCalledTimes(1);
  current(report);
  await platform(['reconcile', errors[0]!.split(' ').at(-1)!, 'not-sent', '--provider-confirmed'], dir);
  expect(await deliver(unsafe, dir, slack)).toEqual([]);
  expect(post.mock.calls[0]?.[1]?.body).not.toMatch(/secret|@|channel/);
});
