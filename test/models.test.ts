/**
 * Covers dynamic model discovery: per-provider listing endpoints, chat-model
 * filtering, merge with the built-in list, and error classification.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  fetchModels,
  builtInModels,
  mergeModels,
  isOpenAIChatModel,
  ModelFetchError,
} from '../src/background/api/models';

let urls: string[];
let headers: Array<Record<string, string>>;

function stub(handler: (url: string) => unknown | { status: number }): void {
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    urls.push(url);
    headers.push((init.headers ?? {}) as Record<string, string>);
    const out = handler(url);
    if (out && typeof out === 'object' && 'status' in out && Object.keys(out).length === 1) {
      return Promise.resolve(new Response('{"error":{"message":"nope"}}', { status: (out as { status: number }).status }));
    }
    return Promise.resolve(
      new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
  });
}

beforeEach(() => { urls = []; headers = []; });
afterEach(() => vi.unstubAllGlobals());

describe('builtInModels', () => {
  it.each(['anthropic', 'openai', 'gemini'] as const)('returns a non-empty list for %s', (p) => {
    expect(builtInModels(p).length).toBeGreaterThan(0);
  });

  it('returns a copy, so callers cannot mutate the constant', () => {
    const list = builtInModels('anthropic');
    list.push({ value: 'x', label: 'x' });
    expect(builtInModels('anthropic')).not.toContainEqual({ value: 'x', label: 'x' });
  });
});

describe('anthropic', () => {
  it('maps id + display_name and preserves API order', async () => {
    stub(() => ({
      data: [
        { id: 'claude-opus-5', display_name: 'Claude Opus 5' },
        { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
      ],
    }));
    const models = await fetchModels('anthropic', 'sk-ant-key');
    expect(models[0]).toEqual({ value: 'claude-opus-5', label: 'Claude Opus 5' });
    expect(models[1].value).toBe('claude-sonnet-4-6');
  });

  it('sends the version and browser-access headers', async () => {
    stub(() => ({ data: [{ id: 'claude-opus-5' }] }));
    await fetchModels('anthropic', 'sk-ant-key');
    expect(urls[0]).toContain('https://api.anthropic.com/v1/models');
    expect(headers[0]['x-api-key']).toBe('sk-ant-key');
    expect(headers[0]['anthropic-version']).toBe('2023-06-01');
    expect(headers[0]['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('falls back to the id when display_name is missing', async () => {
    stub(() => ({ data: [{ id: 'claude-future-9' }] }));
    expect((await fetchModels('anthropic', 'k'))[0].label).toBe('claude-future-9');
  });
});

describe('openai', () => {
  it('keeps chat models and drops the rest', async () => {
    stub(() => ({
      data: [
        { id: 'gpt-5', created: 300 },
        { id: 'o3', created: 200 },
        { id: 'text-embedding-3-large', created: 250 },
        { id: 'tts-1', created: 250 },
        { id: 'whisper-1', created: 250 },
        { id: 'dall-e-3', created: 250 },
        { id: 'gpt-4.1', created: 100 },
        { id: 'gpt-4o-realtime-preview', created: 250 },
      ],
    }));
    const values = (await fetchModels('openai', 'sk-key')).map((m) => m.value);
    expect(values.slice(0, 3)).toEqual(['gpt-5', 'o3', 'gpt-4.1']); // newest first
    expect(values).not.toContain('text-embedding-3-large');
    expect(values).not.toContain('tts-1');
    expect(values).not.toContain('dall-e-3');
    expect(values).not.toContain('gpt-4o-realtime-preview');
  });

  it('authenticates with a bearer token', async () => {
    stub(() => ({ data: [{ id: 'gpt-5' }] }));
    await fetchModels('openai', 'sk-key');
    expect(headers[0].Authorization).toBe('Bearer sk-key');
  });
});

describe('isOpenAIChatModel', () => {
  it.each(['gpt-5', 'gpt-5-mini', 'o1', 'o3-pro', 'gpt-4.1', 'chatgpt-4o-latest'])(
    'keeps %s',
    (id) => expect(isOpenAIChatModel(id)).toBe(true)
  );

  it.each([
    'text-embedding-3-small', 'tts-1-hd', 'whisper-1', 'dall-e-2',
    'omni-moderation-latest', 'gpt-4o-audio-preview', 'davinci-002',
    'gpt-3.5-turbo-instruct', 'sora-2',
  ])('drops %s', (id) => expect(isOpenAIChatModel(id)).toBe(false));
});

describe('gemini', () => {
  it('keeps only generateContent models and strips the models/ prefix', async () => {
    stub(() => ({
      models: [
        { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/aqa', supportedGenerationMethods: ['generateAnswer'] },
      ],
    }));
    const models = await fetchModels('gemini', 'AIza-key');
    expect(models[0]).toEqual({ value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' });
    expect(models.map((m) => m.value)).not.toContain('text-embedding-004');
    expect(models.map((m) => m.value)).not.toContain('gemini-embedding-001');
  });

  it('puts the key in the query string, not a header', async () => {
    stub(() => ({ models: [{ name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }] }));
    await fetchModels('gemini', 'AIza-key');
    expect(urls[0]).toContain('key=AIza-key');
    expect(headers[0]).toEqual({});
  });
});

describe('merge with the built-in list', () => {
  it('keeps built-in models the listing omitted', async () => {
    stub(() => ({ data: [{ id: 'claude-brand-new', display_name: 'Brand New' }] }));
    const values = (await fetchModels('anthropic', 'k')).map((m) => m.value);
    expect(values[0]).toBe('claude-brand-new');
    expect(values).toContain('claude-sonnet-4-6'); // from the built-in list
  });

  it('de-duplicates with the live entry winning', () => {
    const merged = mergeModels(
      [{ value: 'a', label: 'Live A' }],
      [{ value: 'a', label: 'Built-in A' }, { value: 'b', label: 'B' }]
    );
    expect(merged).toEqual([{ value: 'a', label: 'Live A' }, { value: 'b', label: 'B' }]);
  });
});

describe('errors', () => {
  it('rejects an empty key without calling out', async () => {
    stub(() => ({}));
    await expect(fetchModels('openai', '   ')).rejects.toThrow(/No API key provided/);
    expect(urls).toHaveLength(0);
  });

  it.each([[401], [403]])('reports a rejected key on %i', async (status) => {
    stub(() => ({ status }));
    await expect(fetchModels('openai', 'bad')).rejects.toThrow(/Key rejected/);
  });

  it('reports other statuses with the code', async () => {
    stub(() => ({ status: 500 }));
    await expect(fetchModels('openai', 'k')).rejects.toThrow(/HTTP 500/);
  });

  it('wraps a network failure', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('ECONNRESET')));
    const err = await fetchModels('openai', 'k').catch((e) => e);
    expect(err).toBeInstanceOf(ModelFetchError);
    expect((err as ModelFetchError).message).toMatch(/Could not reach the provider/);
  });

  it('reports an empty listing rather than an empty dropdown', async () => {
    stub(() => ({ data: [] }));
    await expect(fetchModels('anthropic', 'k')).rejects.toThrow(/listed no usable models/);
  });

  it('reports a non-JSON body', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 200 })));
    await expect(fetchModels('openai', 'k')).rejects.toThrow(/non-JSON body/);
  });
});
