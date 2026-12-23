# Night Shift feedback form

Required owner step. Paste the answers below into the short feedback form. Not sent.

## Tirion

**What worked:** With a short prompt and only the shell tool, headless Tirion completed 12 of 12 dependency pins on a local 3B model with one retry allowed. It also prepared all five PRs in our unattended run.

**What broke:** Headless mode used the saved Build model when we expected a local model. We ran on a cloud model without realizing it. Approval prompts also stalled unattended work.

**What was missing:** Show the resolved provider and model before execution. A documented non-interactive mode that stops on unapproved actions, plus a JSON result with a run ID, would remove the need to parse console output.

## Future AGI Omega

**What worked:** The fixed-order team took all nine advisories through all five agents. We used workflow checkpoints for exposure analysis and the scheduler for heartbeats and reports.

**What broke:** When the model chose handoffs, all five agents were reached for 0 of 9 advisories on 3B and 2 of 9 on 7B. Mixed package names in the recipes also made setup confusing.

**What was missing:** Please use consistent `@future-agi` install examples and show how to configure a tool journal in recipe 39 so resuming a workflow does not repeat tool calls.
