# Feedback notes (draft; do not send)

## Tirion
- A 3B local model landed 12 of 12 dependency pins with one retry, after a short system prompt, only the shell tool and no subagents. Guidance on small-model setups would help.
- Headless runs silently use the saved Build model. We believed a local model was running while a cloud model was.
- Headless output has no stable run-id or machine-readable result; the wrapper guesses from stdout.
- Confirmation prompts and approval holds interrupt unattended use; a clear non-interactive mode is needed.
- Provider/profile env vars (TIRION_BUILD_PROVIDER_PROFILE, TIRION_BUILD_BASE_MODEL) are hard to discover.
- OLLAMA_CONTEXT_LENGTH does not cap the context Tirion asks Ollama for.

## Omega
- Recipes mix `@omega` and `@future-agi` package names; `npx omega` fetches an unrelated package.
- The CLI worker cannot run custom tools.
- Handoffs chosen by the model rarely completed on local models (0 of 9 on a 3B, 2 of 9 on a 7B); the fixed-order team was reliable.
- Recipe 39 warns OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: tool calls re-run on resume without a tool journal. Documentation on setting one up is thin.
