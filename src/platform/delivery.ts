import { createHash } from 'node:crypto';
import { mkdir, rename, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Case, Report } from './types.js';

interface Target {
  url: string;
  project?: string;
  authorization?: string;
  payload: (summary: string) => object;
}

function slackPayload(summary: string, dashboard: string) {
  return {
    text: `${summary} ${dashboard}`, mrkdwn: false, unfurl_links: false, unfurl_media: false,
    blocks: [
      { type: 'section', text: { type: 'plain_text', text: summary } },
      { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open dashboard' }, url: dashboard }] },
    ],
  };
}

function teamsPayload(summary: string, dashboard: string) {
  return { type: 'message', attachments: [{
    contentType: 'application/vnd.microsoft.card.adaptive', content: {
      type: 'AdaptiveCard', version: '1.2', body: [{ type: 'TextBlock', text: summary, wrap: true }],
      actions: [{ type: 'Action.OpenUrl', title: 'Open dashboard', url: dashboard }],
    },
  }] };
}

function jiraPayload(summary: string, dashboard: string, project: string) {
  return { fields: {
    project: { key: project }, issuetype: { name: 'Task' }, summary,
    description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Open Hour Zero dashboard', marks: [{ type: 'link', attrs: { href: dashboard } }] },
    ] }] },
  } };
}

function destination(name: string, env: NodeJS.ProcessEnv, dashboard: string): Target | undefined {
  if (name === 'slack') {
    const url = env.HZ_SLACK_WEBHOOK_URL ?? '';
    if (!/^https:\/\/hooks\.slack\.com\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url)) return;
    return { url, payload: summary => slackPayload(summary, dashboard) };
  }
  if (name === 'teams') {
    const url = env.HZ_TEAMS_WEBHOOK_URL ?? '';
    if (!/^https:\/\/[a-z0-9-]+\.environment\.api\.powerplatform\.com(?::443)?\/powerautomate\/automations\/direct\/workflows\/[\w-]+\/triggers\/manual\/paths\/invoke\?[\w%=&.+/-]+$/.test(url) || !new URL(url).searchParams.get('sig')) return;
    return { url, payload: summary => teamsPayload(summary, dashboard) };
  }
  if (name === 'jira') {
    const { HZ_JIRA_SITE: site = '', HZ_JIRA_PROJECT: project = '', HZ_JIRA_EMAIL: email = '', HZ_JIRA_TOKEN: token } = env;
    if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(site) || !/^[A-Z][A-Z0-9]+$/.test(project) ||
      !/^[^\s:@]+@[^\s:@]+$/.test(email) || !token?.trim()) return;
    return {
      url: `${site}/rest/api/3/issue`, project,
      authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`,
      payload: summary => jiraPayload(summary, dashboard, project),
    };
  }
}

const digest = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');

// Never interpolate repository, package, source, advisory prose or proposal text.
function summarize(item: Case): string {
  const id = /^(CVE-\d{4}-\d{4,12}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})$/.test(item.id) ? item.id : 'Advisory';
  const action = item.proposal.status === 'review' ? 'Review proposed fix' : 'Investigate blocked fix';
  const due = new Date(item.deadline).toISOString();
  return `Hour Zero: ${id}. ${action} by ${due}. Case ${digest([item.key]).slice(0, 12)}`;
}

export function preview(item: Case) {
  const summary = `[SIMULATED] ${summarize(item)}`;
  const dashboard = 'https://dashboard.invalid/pilot';
  return {
    slack: slackPayload(summary, dashboard),
    teams: teamsPayload(summary, dashboard),
    jira: jiraPayload(summary, dashboard, 'DEMO'),
  };
}

async function sent(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isDirectory()) throw new Error();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function send(name: string, target: Target, item: Case, dir: string): Promise<string | undefined> {
  const receipt = join(dir, digest([name, target.url, target.project, item.key]));
  const pending = `${receipt}.pending`;
  if (await sent(receipt)) return;
  await mkdir(pending);
  let accepted = false;
  try {
    if (await sent(receipt)) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (target.authorization) headers.Authorization = target.authorization;
    const body = JSON.stringify(target.payload(summarize(item)));
    try {
      const response = await fetch(target.url, {
        method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok || name !== 'slack') await response.body?.cancel().catch(() => undefined);
      if (!response.ok) return `${name}: HTTP ${response.status}`;
      if (name === 'slack' && (await response.text()).trim() !== 'ok') return 'slack: missing acknowledgement';
      if (name === 'jira' && response.status !== 201) return 'jira: issue creation not confirmed';
      accepted = true;
    } catch {
      return `${name}: request failed or timed out`;
    }
    await rename(pending, receipt);
  } finally {
    if (!accepted) await rmdir(pending);
  }
}

export async function deliver(report: Report, stateDir: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const names = new Set((env.HZ_NOTIFY_TARGETS ?? '').split(',').map(value => value.trim()));
  if ([...names].some(name => !['slack', 'teams', 'jira'].includes(name))) return ['Set HZ_NOTIFY_TARGETS to slack, teams or jira'];
  const dashboard = env.HZ_DASHBOARD_URL ?? '';
  if (!/^https:\/\/[a-z0-9.-]+(?:\/[a-zA-Z0-9_/-]*)?$/.test(dashboard) || !URL.canParse(dashboard)) return ['Invalid HZ_DASHBOARD_URL'];
  const errors: string[] = [];
  const dir = join(stateDir, 'delivery');
  for (const name of names) {
    const target = destination(name, env, dashboard);
    if (!target) {
      errors.push(`${name}: invalid destination configuration`);
      continue;
    }
    try {
      await mkdir(dir, { recursive: true });
      for (const assessment of report.assessments) {
        for (const item of assessment.cases) {
          if (item.review) continue;
          const error = await send(name, target, item, dir);
          if (error) errors.push(error);
        }
      }
    } catch {
      errors.push(`${name}: check report, delivery state or pending receipt`);
    }
  }
  return errors;
}
