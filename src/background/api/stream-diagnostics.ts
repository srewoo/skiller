/**
 * Explains why a stream produced no content.
 *
 * ── The problem ──────────────────────────────────────────────────────────────
 *
 * Each provider's SSE loop wrapped `JSON.parse` in `catch {}` to skip malformed
 * events. That also swallowed two things that matter:
 *
 *   - Mid-stream error payloads. OpenAI can return HTTP 200 and then emit
 *     `{"error": {...}}` in the stream. It was discarded, so a real API failure
 *     surfaced as an empty file with no cause.
 *   - `finish_reason`. A reasoning model that spends its entire token budget on
 *     reasoning returns zero content with `finish_reason: "length"`. Without it
 *     an empty result is indistinguishable from a stall.
 *
 * So "the model returned nothing" was the only diagnosis available. This module
 * turns that into a specific, actionable cause.
 */

/**
 * What a streaming call delivered.
 *
 * `content` is the authoritative text. It used to be reassembled in the
 * background by listening for the SKILL_STREAM_CHUNK messages the provider
 * itself had just broadcast — an async round-trip through the message bus with
 * no delivery guarantee, read the moment the stream resolved. When delivery
 * lost that race the background saw an empty file and reported "the model
 * returned nothing" even though every chunk had arrived in the UI.
 *
 * The provider already holds the text, so it returns it. sendMessage is now
 * only for live UI streaming, where a dropped frame is cosmetic.
 */
export interface StreamResult {
  inputTokens: number;
  outputTokens: number;
  content: string;
}

/** What a stream actually delivered. */
export interface StreamOutcome {
  /** Number of non-empty content deltas seen. */
  contentChunks: number;
  /** Provider's stop reason, when it sent one. */
  finishReason?: string;
  inputTokens: number;
  outputTokens: number;
  /** Total SSE events parsed — distinguishes "no stream" from "no content". */
  events: number;
}

/** A stream that completed but delivered no usable content. */
export class EmptyStreamError extends Error {
  readonly finishReason?: string;
  readonly outputTokens: number;

  constructor(message: string, finishReason: string | undefined, outputTokens: number) {
    super(message);
    this.name = 'EmptyStreamError';
    this.finishReason = finishReason;
    this.outputTokens = outputTokens;
  }
}

/** An error the provider sent inside the stream body, after HTTP 200. */
export class StreamPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamPayloadError';
  }
}

/**
 * Extract an error message from an SSE event, if it carries one.
 * Shapes: OpenAI `{error:{message}}`, Anthropic `{type:'error',error:{message}}`,
 * Gemini `{error:{message}}` or an array containing one.
 */
export function errorInEvent(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as {
    type?: string;
    error?: { message?: string; type?: string } | string;
  };
  if (!e.error && e.type !== 'error') return null;
  if (typeof e.error === 'string') return e.error;
  const message = e.error?.message;
  if (message) return message;
  return e.type === 'error' ? 'Provider reported an error mid-stream.' : null;
}

/**
 * Throw a specific explanation when a stream yielded no content.
 * Returns normally when content was produced.
 */
export function assertProducedContent(outcome: StreamOutcome): void {
  if (outcome.contentChunks > 0) return;

  const reason = outcome.finishReason?.toLowerCase();

  // Budget exhausted. On reasoning models this is the common case: the whole
  // allowance went to hidden reasoning tokens, leaving nothing to emit.
  if (reason === 'length' || reason === 'max_tokens') {
    throw new EmptyStreamError(
      outcome.outputTokens > 0
        ? `The model used its entire ${outcome.outputTokens}-token budget without emitting any file content. `
          + 'On reasoning models the budget is consumed by internal reasoning — lower the depth for this '
          + 'skill, or pick a non-reasoning model in Settings.'
        : 'The model hit its output token limit before writing anything. Lower the depth for this skill, '
          + 'or pick a different model in Settings.',
      outcome.finishReason,
      outcome.outputTokens
    );
  }

  // Refusal or safety stop.
  if (reason === 'content_filter' || reason === 'refusal') {
    throw new EmptyStreamError(
      'The provider blocked this response (content filter). The ticket text may have triggered it — '
      + 'try removing quoted logs or credentials from the issue, or generate a different skill.',
      outcome.finishReason,
      outcome.outputTokens
    );
  }

  // The stream carried no events at all — the connection opened and closed.
  if (outcome.events === 0) {
    throw new EmptyStreamError(
      'The provider accepted the request but sent an empty stream. This is usually a transient '
      + 'provider fault — retry.',
      outcome.finishReason,
      outcome.outputTokens
    );
  }

  throw new EmptyStreamError(
    `The provider streamed ${outcome.events} events but no file content`
    + `${outcome.finishReason ? ` (stop reason: ${outcome.finishReason})` : ''}. Retry, or pick a `
    + 'different model in Settings.',
    outcome.finishReason,
    outcome.outputTokens
  );
}
