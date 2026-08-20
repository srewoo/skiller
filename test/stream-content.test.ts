/**
 * Streaming providers must RETURN the text they streamed.
 *
 * The defect: the background rebuilt each file by listening for the
 * SKILL_STREAM_CHUNK messages the provider had just broadcast, then read the
 * buffer the instant the stream resolved. chrome.runtime.sendMessage delivery is
 * asynchronous with no ordering guarantee relative to that read, so when
 * delivery lost the race the background saw an empty file and reported "the
 * model returned nothing" — for a file whose every chunk had reached the UI.
 *
 * These tests install a chrome stub whose sendMessage DROPS every message. A
 * correct provider still returns the full content; the old design returned ''.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { streamAnthropic } from '../src/background/api/anthropic';
import { streamOpenAI } from '../src/background/api/openai';
import { streamGemini } from '../src/background/api/gemini';
import { _resetBreakerForTests } from '../src/background/api/retry';
import type { AppSettings } from '../src/shared/types';

const SETTINGS: AppSettings = {
  provider: 'anthropic',
  anthropicApiKey: 'sk-ant-test',
  openaiApiKey: 'sk-test',
  geminiApiKey: 'gem-test',
  githubPat: '',
  gitlabPat: '',
  model: 'claude-sonnet-4-6',
  defaultDepth: 'Standard',
  jiraUrlPattern: 'atlassian.net',
  targetAgents: ['claude-code'],
  theme: 'dark',
  customSkills: [],
  templates: [],
};

/** sendMessage that silently drops everything — the race, always lost. */
function installDroppingChrome(): { sent: number } {
  const counter = { sent: 0 };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: 'test-extension-id',
      sendMessage: () => {
        counter.sent++;
        return Promise.resolve();
      },
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
    storage: { local: { get: () => Promise.resolve({}), set: () => Promise.resolve() } },
  };
  return counter;
}

function sse(events: object[], done = '[DONE]'): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      c.enqueue(enc.encode(`data: ${done}\n\n`));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

beforeEach(() => {
  _resetBreakerForTests();
  installDroppingChrome();
});
afterEach(() => vi.unstubAllGlobals());

describe('streamAnthropic returns its content', () => {
  it('returns the full text even when every UI message is dropped', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { type: 'message_start', message: { usage: { input_tokens: 120, output_tokens: 0 } } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: '---\nname: x\n' } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: '---\n\n## Purpose\nhi' } },
          { type: 'message_delta', usage: { output_tokens: 42 } },
        ])
      )
    );

    const r = await streamAnthropic(SETTINGS, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe('---\nname: x\n---\n\n## Purpose\nhi');
    expect(r.inputTokens).toBe(120);
    expect(r.outputTokens).toBe(42);
  });

  it('surfaces a mid-stream error instead of returning empty content', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'partial' } },
          { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
        ])
      )
    );

    await expect(streamAnthropic(SETTINGS, 'p', 'test-case-generation', 'f.md'))
      .rejects.toThrow(/Overloaded/);
  });

  it('throws a specific error when the budget produced no content', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 0 } } },
          { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 16384 } },
        ])
      )
    );

    await expect(streamAnthropic(SETTINGS, 'p', 'test-case-generation', 'f.md'))
      .rejects.toThrow(/16384-token budget/);
  });
});

describe('streamOpenAI returns its content', () => {
  const openai: AppSettings = { ...SETTINGS, provider: 'openai', model: 'gpt-4.1' };

  it('returns the full text with UI messages dropped', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { choices: [{ delta: { content: '## Purpose\n' } }] },
          { choices: [{ delta: { content: 'body text' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 55, completion_tokens: 9 } },
        ])
      )
    );

    const r = await streamOpenAI(openai, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe('## Purpose\nbody text');
    expect(r.inputTokens).toBe(55);
    expect(r.outputTokens).toBe(9);
  });

  it('propagates an error payload sent after HTTP 200', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(sse([{ error: { message: 'context_length_exceeded' } }]))
    );

    await expect(streamOpenAI(openai, 'p', 'test-case-generation', 'f.md'))
      .rejects.toThrow(/context_length_exceeded/);
  });

  it('explains a reasoning model that emitted nothing', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { choices: [{ delta: {}, finish_reason: 'length' }], usage: { prompt_tokens: 6000, completion_tokens: 49152 } },
        ])
      )
    );

    await expect(streamOpenAI({ ...openai, model: 'gpt-5' }, 'p', 'test-case-generation', 'f.md'))
      .rejects.toThrow(/49152-token budget/);
  });

  it('still skips genuinely malformed SSE JSON', async () => {
    const enc = new TextEncoder();
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(enc.encode('data: {not json\n\n'));
              c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`));
              c.enqueue(enc.encode('data: [DONE]\n\n'));
              c.close();
            },
          }),
          { status: 200 }
        )
      )
    );

    const r = await streamOpenAI(openai, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe('ok');
  });
});

describe('streamGemini returns its content', () => {
  const gemini: AppSettings = { ...SETTINGS, provider: 'gemini', model: 'gemini-2.5-flash' };

  it('returns the full text with UI messages dropped', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          { candidates: [{ content: { parts: [{ text: 'alpha ' }] } }] },
          {
            candidates: [{ content: { parts: [{ text: 'beta' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 4 },
          },
        ])
      )
    );

    const r = await streamGemini(gemini, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe('alpha beta');
    expect(r.inputTokens).toBe(30);
    expect(r.outputTokens).toBe(4);
  });

  it('explains MAX_TOKENS with thinking tokens consuming the budget', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([
          {
            candidates: [{ finishReason: 'MAX_TOKENS' }],
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8192 },
          },
        ])
      )
    );

    await expect(streamGemini(gemini, 'p', 'test-case-generation', 'f.md'))
      .rejects.toThrow(/8192-token budget/);
  });
});

describe('content integrity', () => {
  it('preserves chunk boundaries exactly, including whitespace', async () => {
    const parts = ['---\n', 'name: a\n', '---\n', '\n', '## Purpose\n', 'line one\n', '\n', 'line two'];
    vi.stubGlobal('fetch', () =>
      Promise.resolve(sse(parts.map((text) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } }))))
    );

    const r = await streamAnthropic(SETTINGS, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe(parts.join(''));
  });

  it('broadcasts to the UI as well as returning content', async () => {
    const counter = installDroppingChrome();
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        sse([{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } }])
      )
    );

    const r = await streamAnthropic(SETTINGS, 'p', 'test-case-generation', 'f.md');
    expect(r.content).toBe('x');
    // Live streaming still happens — it is just no longer load-bearing.
    expect(counter.sent).toBeGreaterThan(0);
  });
});
