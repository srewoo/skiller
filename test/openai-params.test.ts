/**
 * Covers the OpenAI request shape: reasoning models need
 * `max_completion_tokens`, reject `temperature`, and need a larger budget
 * because reasoning tokens count against it. `repairBody` self-heals a model
 * family the heuristic does not know about yet.
 */
import { describe, it, expect } from 'vitest';
import {
  isReasoningModel,
  buildChatBody,
  repairBody,
  tokenBudgetFor,
  REASONING_TOKEN_MULTIPLIER,
} from '../src/background/api/openai-params';

// The exact body OpenAI returned in the reported failure.
const UNSUPPORTED_MAX_TOKENS = JSON.stringify({
  error: {
    message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
    type: 'invalid_request_error',
    param: 'max_tokens',
    code: 'unsupported_parameter',
  },
});

describe('isReasoningModel', () => {
  it.each(['o1', 'o1-mini', 'o3', 'o3-pro', 'o4-mini', 'gpt-5', 'gpt-5-mini', 'GPT-5'])(
    'treats %s as a reasoning model',
    (m) => expect(isReasoningModel(m)).toBe(true)
  );

  it.each(['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4-turbo', '', 'chatgpt-4o-latest'])(
    'treats %s as a chat model',
    (m) => expect(isReasoningModel(m)).toBe(false)
  );
});

describe('buildChatBody', () => {
  it('uses max_completion_tokens for a reasoning model', () => {
    const body = buildChatBody({ model: 'gpt-5', prompt: 'hi', maxTokens: 8192 });
    expect(body).not.toHaveProperty('max_tokens');
    expect(body.max_completion_tokens).toBe(8192 * REASONING_TOKEN_MULTIPLIER);
  });

  it('uses max_tokens for a chat model', () => {
    const body = buildChatBody({ model: 'gpt-4.1', prompt: 'hi', maxTokens: 8192 });
    expect(body.max_tokens).toBe(8192);
    expect(body).not.toHaveProperty('max_completion_tokens');
  });

  it('never sends temperature to a reasoning model', () => {
    expect(buildChatBody({ model: 'o3', prompt: 'hi', maxTokens: 100 })).not.toHaveProperty('temperature');
  });

  it('adds stream options only when streaming', () => {
    const streamed = buildChatBody({ model: 'gpt-5', prompt: 'hi', maxTokens: 100, stream: true });
    expect(streamed.stream).toBe(true);
    expect(streamed.stream_options).toEqual({ include_usage: true });
    expect(buildChatBody({ model: 'gpt-5', prompt: 'hi', maxTokens: 100 })).not.toHaveProperty('stream');
  });

  it('gives reasoning models headroom for thinking tokens', () => {
    expect(tokenBudgetFor('gpt-5', 4096)).toBe(4096 * REASONING_TOKEN_MULTIPLIER);
    expect(tokenBudgetFor('gpt-4.1', 4096)).toBe(4096);
  });
});

describe('repairBody', () => {
  it('swaps max_tokens for max_completion_tokens on the reported error', () => {
    const original = { model: 'some-future-model', max_tokens: 2048, messages: [] };
    const repaired = repairBody(original, 400, UNSUPPORTED_MAX_TOKENS);
    expect(repaired).not.toBeNull();
    expect(repaired).not.toHaveProperty('max_tokens');
    expect(repaired?.max_completion_tokens).toBe(2048);
  });

  it('does not mutate the original body', () => {
    const original = { model: 'x', max_tokens: 2048, messages: [] };
    repairBody(original, 400, UNSUPPORTED_MAX_TOKENS);
    expect(original.max_tokens).toBe(2048);
  });

  it('applies the reasoning multiplier when the model looks like one', () => {
    const repaired = repairBody({ model: 'gpt-5-turbo', max_tokens: 1000, messages: [] }, 400, UNSUPPORTED_MAX_TOKENS);
    expect(repaired?.max_completion_tokens).toBe(1000 * REASONING_TOKEN_MULTIPLIER);
  });

  it('swaps back the other way for an older model', () => {
    const body = { model: 'gpt-5-legacy-alias', max_completion_tokens: 4096, messages: [] };
    const err = JSON.stringify({
      error: { message: "Unsupported parameter: 'max_completion_tokens'.", code: 'unsupported_parameter', param: 'max_completion_tokens' },
    });
    const repaired = repairBody(body, 400, err);
    expect(repaired?.max_tokens).toBe(4096);
    expect(repaired).not.toHaveProperty('max_completion_tokens');
  });

  it('drops a rejected temperature', () => {
    const err = JSON.stringify({
      error: { message: "Unsupported value: 'temperature' does not support 0.3.", code: 'unsupported_value', param: 'temperature' },
    });
    const repaired = repairBody({ model: 'o3', temperature: 0.3, max_completion_tokens: 10 }, 400, err);
    expect(repaired).not.toHaveProperty('temperature');
  });

  it('matches on the message when param is absent', () => {
    const err = JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported." } });
    expect(repairBody({ model: 'x', max_tokens: 100 }, 400, err)?.max_completion_tokens).toBe(100);
  });

  it.each([
    ['a 401', 401, UNSUPPORTED_MAX_TOKENS],
    ['a 429', 429, UNSUPPORTED_MAX_TOKENS],
    ['a non-parameter 400', 400, JSON.stringify({ error: { message: 'Invalid model', code: 'model_not_found' } })],
    ['a non-JSON body', 400, '<html>bad gateway</html>'],
  ])('returns null for %s — retrying would fail the same way', (_l, status, body) => {
    expect(repairBody({ model: 'x', max_tokens: 100 }, status, body)).toBeNull();
  });

  it('returns null when the named parameter is not in the body', () => {
    expect(repairBody({ model: 'x', messages: [] }, 400, UNSUPPORTED_MAX_TOKENS)).toBeNull();
  });
});
