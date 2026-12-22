import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep } from '@future-agi/omega-core';
import type { AgentWorkflowCheckpoint, AgentWorkflowStreamEvent } from '@future-agi/omega-core';
import { toAdvisory, loadSeed } from '../seed.js';
import { analyseAll } from './archaeologist.js';

/** Recipe 39 shape: tool steps, one per superstep, checkpoint saved before the next step starts. Keyless: no agent step, no model. */
export function advisoryWorkflow(tags: string[]) {
  const seed = loadSeed();
  const analyse = tool({
    name: 'analyse_advisory',
    description: 'Per-release exposure for one advisory (plain code, no model).',
    inputSchema: { feedItemId: 'string' },
    execute: ({ feedItemId }: { feedItemId: string }) => {
      const item = seed.items.find((i) => i.feedItemId === feedItemId);
      if (item === undefined) throw new Error(`unknown feed item ${feedItemId}`);
      return { exposures: analyseAll(toAdvisory(item), tags) as unknown as never };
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

export function runAdvisory(feedItemId: string, tags: string[], onCheckpoint: (c: AgentWorkflowCheckpoint) => void, resumeFrom?: AgentWorkflowCheckpoint) {
  const { workflow, tools } = advisoryWorkflow(tags);
  const onEvent = (e: AgentWorkflowStreamEvent): void => {
    if (e.kind === 'workflow.checkpointed' && 'checkpoint' in e) onCheckpoint((e as unknown as { checkpoint: AgentWorkflowCheckpoint }).checkpoint);
  };
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const runner = new AgentWorkflowRunner({ runtime, onEvent });
  const input = { input: { feedItemId } };
  return resumeFrom === undefined ? runner.run(workflow, input) : runner.resume(workflow, input, { checkpoint: resumeFrom });
}
