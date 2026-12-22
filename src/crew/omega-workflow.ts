import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep } from '@future-agi/omega-core';
import type { AgentWorkflowCheckpoint, AgentWorkflowStreamEvent } from '@future-agi/omega-core';
import type { Advisory } from '../contracts/types.js';
import { toAdvisory, loadSeed } from '../seed.js';
import { analyseAll } from './archaeologist.js';

/**
 * Recipe 39 shape: tool steps, one per superstep, checkpoint saved before the next step starts. Keyless: no agent step, no model.
 * Pass the advisory when the caller has it (live items are not in the seed, and a duplicate
 * delivery must be analysed under its canonical id). Without it the feed item is looked up in the seed.
 */
export function advisoryWorkflow(tags: string[], advisory?: Advisory) {
  const seed = advisory === undefined ? loadSeed() : undefined;
  const analyse = tool({
    name: 'analyse_advisory',
    description: 'Per-release exposure for one advisory (plain code, no model).',
    inputSchema: { feedItemId: 'string' },
    execute: ({ feedItemId }: { feedItemId: string }) => {
      let target = advisory;
      if (target === undefined) {
        const item = seed?.items.find((i) => i.feedItemId === feedItemId);
        if (item === undefined) throw new Error(`unknown feed item ${feedItemId}`);
        target = toAdvisory(item);
      }
      return { exposures: analyseAll(target, tags) as unknown as never };
    },
  });
  const workflow = defineWorkflow({
    id: 'hz-advisory',
    name: 'Hour Zero advisory',
    steps: [inputStep(), toolStep('analyse', 'analyse_advisory', { arguments: { feedItemId: '{{input.feedItemId}}' }, retry: { maxAttempts: 2, backoffMs: 10 } }), outputStep('final', { inputFrom: 'nodes.analyse.content' })],
  }).workflow;
  const tools = new ToolRegistry();
  tools.register(analyse);
  return { workflow, tools };
}

export function runAdvisory(feedItemId: string, tags: string[], onCheckpoint: (c: AgentWorkflowCheckpoint) => void, resumeFrom?: AgentWorkflowCheckpoint, advisory?: Advisory) {
  const { workflow, tools } = advisoryWorkflow(tags, advisory);
  const onEvent = (e: AgentWorkflowStreamEvent): void => {
    if (e.kind === 'workflow.checkpointed' && 'checkpoint' in e) onCheckpoint((e as unknown as { checkpoint: AgentWorkflowCheckpoint }).checkpoint);
  };
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const runner = new AgentWorkflowRunner({ runtime, onEvent });
  const input = { input: { feedItemId } };
  return resumeFrom === undefined ? runner.run(workflow, input) : runner.resume(workflow, input, { checkpoint: resumeFrom });
}
