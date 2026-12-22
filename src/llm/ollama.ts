// Optional local model. Used only for the Scribe's summary text; everything else is plain code.
// Set HZ_LLM_MODEL (for example qwen2.5:7b-instruct) to enable. Any failure falls back to the given text.

/** Ollama's base URL. Its own OLLAMA_HOST variable often has no scheme. */
export function ollamaBase(env: NodeJS.ProcessEnv): string {
  const host = env['OLLAMA_HOST'] || '127.0.0.1:11434';
  return host.includes('://') ? host : `http://${host}`;
}

export async function summarise(prompt: string, fallback: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const model = env['HZ_LLM_MODEL'];
  if (model === undefined || model === '') return fallback;
  try {
    const res = await fetch(`${ollamaBase(env)}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false, options: { num_predict: 200, temperature: 0 } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return fallback;
    const text = ((await res.json()) as { response?: string }).response?.trim();
    return text === undefined || text === '' ? fallback : text;
  } catch {
    return fallback;
  }
}
