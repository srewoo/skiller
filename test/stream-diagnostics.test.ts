/**
 * Diagnosing an empty stream.
 *
 * Previously every provider wrapped SSE parsing in `catch {}`, which swallowed
 * both mid-stream error payloads (HTTP 200 followed by `{"error": {...}}`) and
 * `finish_reason`. The only diagnosis available was "the model returned
 * nothing", which is true but useless.
 */
import { describe, it, expect } from 'vitest';
import {
  assertProducedContent,
  errorInEvent,
  EmptyStreamError,
  type StreamOutcome,
} from '../src/background/api/stream-diagnostics';

function outcome(over: Partial<StreamOutcome> = {}): StreamOutcome {
  return { contentChunks: 0, inputTokens: 100, outputTokens: 0, events: 5, ...over };
}

describe('errorInEvent', () => {
  it('extracts an OpenAI mid-stream error', () => {
    expect(errorInEvent({ error: { message: 'model overloaded' } })).toBe('model overloaded');
  });

  it('extracts an Anthropic error event', () => {
    expect(errorInEvent({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }))
      .toBe('Overloaded');
  });

  it('handles a bare string error', () => {
    expect(errorInEvent({ error: 'something broke' })).toBe('something broke');
  });

  it('falls back for an error event with no message', () => {
    expect(errorInEvent({ type: 'error' })).toMatch(/error mid-stream/i);
  });

  it('returns null for ordinary content events', () => {
    expect(errorInEvent({ choices: [{ delta: { content: 'hi' } }] })).toBeNull();
    expect(errorInEvent({ type: 'content_block_delta', delta: { text: 'hi' } })).toBeNull();
  });

  it('returns null for non-objects', () => {
    expect(errorInEvent(null)).toBeNull();
    expect(errorInEvent(undefined)).toBeNull();
    expect(errorInEvent('data')).toBeNull();
  });
});

describe('assertProducedContent', () => {
  it('does nothing when content was produced', () => {
    expect(() => assertProducedContent(outcome({ contentChunks: 12 }))).not.toThrow();
  });

  it('blames the token budget on finish_reason length, naming the tokens spent', () => {
    try {
      assertProducedContent(outcome({ finishReason: 'length', outputTokens: 16384 }));
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(EmptyStreamError);
      const e = err as EmptyStreamError;
      expect(e.message).toContain('16384');
      expect(e.message).toMatch(/reasoning/i);
      expect(e.message).toMatch(/lower the depth/i);
      expect(e.finishReason).toBe('length');
    }
  });

  it('handles finish_reason length with no token count reported', () => {
    expect(() => assertProducedContent(outcome({ finishReason: 'length' })))
      .toThrow(/output token limit/i);
  });

  it('treats max_tokens as the same cause', () => {
    expect(() => assertProducedContent(outcome({ finishReason: 'max_tokens', outputTokens: 8192 })))
      .toThrow(/token budget/i);
  });

  it('reports a content filter distinctly', () => {
    expect(() => assertProducedContent(outcome({ finishReason: 'content_filter' })))
      .toThrow(/content filter/i);
  });

  it('reports a refusal distinctly', () => {
    expect(() => assertProducedContent(outcome({ finishReason: 'refusal' })))
      .toThrow(/blocked/i);
  });

  it('distinguishes an entirely empty stream from one with events', () => {
    expect(() => assertProducedContent(outcome({ events: 0 }))).toThrow(/empty stream/i);
    expect(() => assertProducedContent(outcome({ events: 7 }))).toThrow(/7 events but no file content/i);
  });

  it('includes the stop reason in the generic case', () => {
    expect(() => assertProducedContent(outcome({ events: 3, finishReason: 'weird_reason' })))
      .toThrow(/stop reason: weird_reason/i);
  });

  it('is case-insensitive about the reason', () => {
    expect(() => assertProducedContent(outcome({ finishReason: 'LENGTH', outputTokens: 100 })))
      .toThrow(/token budget/i);
  });

  it('carries the fields the caller needs to decide against retrying', () => {
    try {
      assertProducedContent(outcome({ finishReason: 'length', outputTokens: 2048 }));
    } catch (err) {
      const e = err as EmptyStreamError;
      expect(e.name).toBe('EmptyStreamError');
      expect(e.finishReason).toBe('length');
      expect(e.outputTokens).toBe(2048);
    }
  });
});
