# Review behavior suggestions

Run `npm run verify-app -- suggest ROOT` from the trusted tooling checkout. This reads static project evidence and lists existing suite commands; it never invokes the target, edits policy or verifies a repair. An empty list means no checks were inferred. `truncated` means discovery was incomplete.

For generated probes, supply a trusted, non-secret JSON specification directly in your own environment. Never load this variable from the target checkout or PR. Example (PowerShell):

```powershell
$env:HZ_BEHAVIOR_SPEC = '{"path":"/items","port":3000,"text":"Inventory","maxMs":500,"cli":"bin/app.js","data":"out/items.json"}'
npm run verify-app -- suggest ../baseline
Remove-Item Env:HZ_BEHAVIOR_SPEC
```

Use any subset with at least one of `path`, `cli`, `data`. `path` is a simple absolute route (letters, digits, underscores, hyphens and slashes only), checked via loopback GET for HTTP 200 and stable body. Optional port defaults to 3000. With a path, `text` adds a Playwright visible-text check and `maxMs` (1–10000) adds a single-request latency ceiling, not a benchmark. `cli` checks Node `--help` usage and `data` checks a nonempty JSON record array. Use simple relative file names without traversal. Invalid specifications fail closed.

For natural-language generation, set `HZ_LLM_MODEL` and use `HZ_BEHAVIOR_BRIEF` **instead of** the spec, e.g. `GET /items on port 3000 shows Inventory within 500 ms`. Only send non-secret operator text (up to 2048 characters). Local Ollama proposes fields for the same templates. Check every inferred value against requirements. Invalid output produces a warning and no model probes.

With an explicit spec, optional `HZ_LLM_MODEL` asks local Ollama at `127.0.0.1:11434` to prioritize one generated probe. Only validated spec-derived evidence and categories are sent, never repository contents. Use a trusted local endpoint. Missing model, failure or unknown reply leaves deterministic proposals unchanged. No model output becomes code.

Review each proposal's evidence, assumptions and entire `check.argv`, including indirect scripts. Confirm expected results with the maintainer. Only copy approved **check objects** into the trusted baseline `.hourzero.json` checks array. Provide a pinned offline image, reviewed setup (including service readiness), file allowlist and a separate repair check with a known failing baseline exit. Browser dependencies must already be available. Keep responses small, non-secret and stable across repetitions; variable logs, dynamic data or tight timing thresholds can invalidate comparisons. Never pipe suggestions into a runner.
