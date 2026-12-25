import { summarise } from '../llm/ollama.js';
import { discover } from './discovery.js';
import { templates, type Proposal } from './probes/templates.js';

/** Review artifacts only: never install a policy, start the application or invoke a check. */
export async function suggest(root: string, env: NodeJS.ProcessEnv = process.env) {
  const proposals: Proposal[] = env.HZ_BEHAVIOR_SPEC === undefined ? [] : templates(env.HZ_BEHAVIOR_SPEC);
  let priority: string | undefined;
  let generationWarning: string | undefined;
  if (env.HZ_BEHAVIOR_BRIEF) {
    if (env.HZ_BEHAVIOR_SPEC !== undefined || env.HZ_BEHAVIOR_BRIEF.length > 2048) {
      throw new Error('Use one brief (up to 2048 characters) or a structured spec, not both');
    }
    const draft = await summarise(
      'Convert the following behavior description to one JSON object, no markdown or commands. ' +
      'Use only explicitly stated facts. Allowed keys: path (GET route starting /), port (integer), ' +
      'text (visible label), maxMs (integer), cli (Node script filename), data (JSON records filename). ' +
      'Omit unknown fields. Description: ' + JSON.stringify(env.HZ_BEHAVIOR_BRIEF),
      '', { HZ_LLM_MODEL: env.HZ_LLM_MODEL, OLLAMA_HOST: '127.0.0.1:11434' },
    );
    try {
      for (const proposal of templates(draft)) {
        proposal.evidence = proposal.evidence.map(e => e.replace('HZ_BEHAVIOR_SPEC:', 'Unconfirmed model interpretation:'));
        proposals.push(proposal);
      }
    } catch {
      generationWarning = 'No valid local model proposal. Supply HZ_BEHAVIOR_SPEC or author a check manually.';
    }
  } else if (proposals.length && env.HZ_LLM_MODEL) {
    // Only validated operator evidence, never repository metadata, source or executable text.
    const choices = proposals.map(({ category, evidence }) => ({ category, evidence }));
    const answer = await summarise(
      `Which behavior should a reviewer check first? Return only one category. ${JSON.stringify(choices)}`,
      '', { HZ_LLM_MODEL: env.HZ_LLM_MODEL, OLLAMA_HOST: '127.0.0.1:11434' },
    );
    priority = proposals.find(p => p.category === answer)?.check.id;
  }
  const profile = discover(root);
  for (const check of profile.suggestedChecks) {
    proposals.push({ category: 'suite', check,
      evidence: profile.projects.find(project => project.cwd === check.cwd)!.manifests.map(name => `${check.cwd}/${name}`),
      assumptions: ['Review scripts and dependencies. Confirm this suite exercises behavior and produces stable stdout.'],
    });
  }
  return { reviewRequired: true, truncated: profile.truncated, priority, generationWarning, proposals };
}
