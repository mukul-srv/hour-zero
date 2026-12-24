# Local pilot: outbound notifications

`npm run platform -- preview` prints simulated Slack, Teams and Jira JSON for the first finding in the bundled synthetic pilot. It uses a placeholder dashboard and Jira project, needs no credentials or prior scan, reads no saved evidence, writes no state and sends nothing. It accepts no flags.

## Live delivery

Only the explicit CLI `notify` action should call `deliver`. Scans, reviews and dashboard views do not opt in. Use a private state directory and set the following variables in the process environment, not in tracked files. Select only destinations authorized to receive vulnerability metadata.

- `HZ_NOTIFY_TARGETS`: comma-separated `slack`, `teams`, `jira` (no default).
- `HZ_DASHBOARD_URL`: shareable HTTPS dashboard URL, e.g. `https://dashboard.example.org/hour-zero`. Use a lowercase DNS host and optional simple path (letters, digits, `_`, `-`, `/`). No credentials, port, query, fragment or secret path. The dashboard must already be accessible to recipients; delivery does not host or fetch it.
- Slack: `HZ_SLACK_WEBHOOK_URL` is a channel-specific incoming webhook on `https://hooks.slack.com/services/…`.
- Teams: `HZ_TEAMS_WEBHOOK_URL` is the signed Teams Workflows URL for **When a Teams webhook request is received**, with a workflow that posts the adaptive card to the intended channel. Use `https://<environment>.environment.api.powerplatform.com[:443]/powerautomate/automations/direct/workflows/<id>/triggers/manual/paths/invoke?…&sig=…`. Legacy connectors are not supported. A successful response indicates workflow acceptance, not downstream posting.
- Jira Cloud: `HZ_JIRA_SITE=https://example.atlassian.net` (no trailing slash), `HZ_JIRA_PROJECT=SEC`, `HZ_JIRA_EMAIL` and `HZ_JIRA_TOKEN` (API token for email-based Basic auth to that site). The account must be allowed to create `Task` issues without extra mandatory fields. This creates issues, not drafts.

Each selected target gets one message or issue per case. It includes a recognized CVE/GHSA identifier when available, action, UTC deadline, opaque case fingerprint and dashboard link. It excludes source, free text, package and repository details, credentials and patches. Use a trusted dashboard URL. Webhook URLs themselves are secrets.

Requests time out after 10 seconds and do not follow redirects. Treat any returned errors as failure; other destinations may already have succeeded. Rerun `notify` with the same state directory to retry. Local `delivery/` receipt directories are hashes of target, endpoint, Jira project if applicable, and case key. A new webhook URL (including rotation), project or empty state will send again; changing the dashboard link or Jira credentials alone will not. This is not exactly-once delivery: check remote outcomes after timeouts before retrying. A stale `.pending` directory blocks sending after a crash. With no sender running, verify the remote result, then rename that directory to remove the `.pending` suffix if accepted, or delete the empty pending directory to retry. Do not share state across machines.
