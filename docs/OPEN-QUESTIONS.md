# Open questions

## Still open

- **Omega tool journal.** Resuming a workflow prints OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: tool calls re-run on resume. Ledger step keys make the re-run harmless here. How is a journal set up for a local runner?
- **Omega handoffs on small models.** Is there a supported way to make a 3B or 7B model hand off reliably, other than a fixed-order team?
- **Tirion run id.** Headless output has no stable run id. The wrapper uses one if Tirion prints it, otherwise a hash of the request.
- **Tirion context window.** Tirion loads the Ollama model with a 32768 context even when `OLLAMA_CONTEXT_LENGTH` is lower.
- **Tirion as an Omega worker** (recipe 52, `CommandSubagentRunner`): not tried. The Fixer calls Tirion directly.

## Answered (22 Dec 2026)

- **Package names.** The real packages are `@future-agi/omega-*`; the cookbook's `@omega` names are not used.
- **Agents.** They run on a local Ollama model and comment only (`docs/evidence/omega-agents.txt`).
- **Scheduling.** Heartbeat and Scribe tick go through the recipe 41 scheduler with a queue file, which survives a restart of the crew.
- **Tirion headless.** It works on a local model once `TIRION_BUILD_PROVIDER_PROFILE` and `TIRION_BUILD_BASE_MODEL` are set. Without them it uses the user's saved model, which is what made the first dry run fail (`docs/evidence/tirion-local.txt`).
- **SonarQube Cloud.** The PR gate is read from `api/qualitygates/project_status`. Automatic analysis answered within 38 s on the sample app.
- **Live mode.** Run against CISA KEV and OSV (`docs/evidence/live-mode.txt`).
- **Deadlines.** 24 h and 72 h follow CRA Article 14(2). Still a template; nothing here is a filing or legal advice.
