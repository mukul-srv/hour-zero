import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchKev } from '../src/feed/kev.js';
import { fetchOsv } from '../src/feed/osv.js';
import { ollamaBase, summarise } from '../src/llm/ollama.js';

const reply = (body: unknown, ok = true): Response => ({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) }) as Response;
const mockFetch = (r: Response | Error): void => {
  vi.stubGlobal('fetch', vi.fn(() => (r instanceof Error ? Promise.reject(r) : Promise.resolve(r))));
};

afterEach(() => vi.unstubAllGlobals());

describe('kev and osv', () => {
  it('fetchKev returns vulnerabilities and throws on HTTP error', async () => {
    mockFetch(reply({ vulnerabilities: [{ cveID: 'CVE-1' }] }));
    expect(await fetchKev('http://x')).toHaveLength(1);
    mockFetch(reply({}, false));
    await expect(fetchKev('http://x')).rejects.toThrow(/KEV/);
  });

  it('fetchOsv returns the record and throws on HTTP error', async () => {
    mockFetch(reply({ id: 'GHSA-1', aliases: ['CVE-1'] }));
    expect((await fetchOsv('GHSA-1', 'http://x')).aliases).toEqual(['CVE-1']);
    mockFetch(reply({}, false));
    await expect(fetchOsv('GHSA-1', 'http://x')).rejects.toThrow(/OSV/);
  });
});

describe('summarise', () => {
  it('accepts OLLAMA_HOST with or without a scheme', () => {
    expect(ollamaBase({})).toBe('http://127.0.0.1:11434');
    expect(ollamaBase({ OLLAMA_HOST: '127.0.0.1:9' })).toBe('http://127.0.0.1:9');
    expect(ollamaBase({ OLLAMA_HOST: 'https://h' })).toBe('https://h');
  });
  it('returns the fallback without a model', async () => {
    expect(await summarise('p', 'fb', {})).toBe('fb');
  });
  it('returns model text, and the fallback on error, bad status or empty text', async () => {
    const env = { HZ_LLM_MODEL: 'm' };
    mockFetch(reply({ response: ' hi ' }));
    expect(await summarise('p', 'fb', env)).toBe('hi');
    mockFetch(reply({ response: '' }));
    expect(await summarise('p', 'fb', env)).toBe('fb');
    mockFetch(reply({}, false));
    expect(await summarise('p', 'fb', env)).toBe('fb');
    mockFetch(new Error('down'));
    expect(await summarise('p', 'fb', env)).toBe('fb');
  });
});
