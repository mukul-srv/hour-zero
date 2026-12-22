# Feedback notes (draft; do not send)

## Tirion
- A 3B local model made no edit on a one-command prompt; the deterministic fallback had to land the change. Guidance on small-model prompts would help.
- Headless output has no stable run-id or machine-readable result; the wrapper guesses from stdout.
- Confirmation prompts and approval holds interrupt unattended use; a clear non-interactive mode is needed.
- Provider/profile env vars (BUILD_PROVIDER_PROFILE and related) are hard to discover.

## Omega
- Recipes mix `@omega` and `@future-agi` package names; `npx omega` fetches an unrelated package.
- The CLI worker cannot run custom tools.
- Recipe 39 warns OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: tool calls re-run on resume without a tool journal. Documentation on setting one up is thin.
