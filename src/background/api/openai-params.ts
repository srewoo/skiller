// ─── OpenAI request shape ────────────────────────────────────────────────────
//
// The token parameter differs per provider, and within OpenAI it differs per
// model family:
//
//   Anthropic  → `max_tokens`                     (required, always)
//   Gemini     → `generationConfig.maxOutputTokens`
//   OpenAI     → `max_tokens` on chat models,
//                `max_completion_tokens` on reasoning models
//
// Reasoning models (o-series, gpt-5) reject `max_tokens` outright:
//   "Unsupported parameter: 'max_tokens' is not supported with this model.
//    Use 'max_completion_tokens' instead."
//
// They also reject a non-default `temperature`. The heuristic below covers the
// families that exist today; `repairBody` covers the ones that do not yet, by
// reading the API's own complaint instead of guessing.

/** o1/o3/o4-style and gpt-5-style models bill reasoning tokens and reject `max_tokens`. */
export function isReasoningModel(model: string): boolean {
  const m = (model ?? '').toLowerCase();
  return /^o\d/.test(m) || /^gpt-5/.test(m);
}

/**
 * Reasoning tokens are charged against `max_completion_tokens`, so a budget
 * sized for visible output alone gets consumed by thinking and returns an empty
 * or truncated completion. Give reasoning models headroom.
 */
export const REASONING_TOKEN_MULTIPLIER = 3;

export function tokenBudgetFor(model: string, requested: number): number {
  return isReasoningModel(model) ? requested * REASONING_TOKEN_MULTIPLIER : requested;
}

export interface ChatBodyInput {
  model: string;
  prompt: string;
  maxTokens: number;
  stream?: boolean;
}

export function buildChatBody({ model, prompt, maxTokens, stream }: ChatBodyInput): Record<string, unknown> {
  const reasoning = isReasoningModel(model);
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: prompt }],
  };

  if (reasoning) {
    body.max_completion_tokens = tokenBudgetFor(model, maxTokens);
    // `temperature` is fixed at 1 on reasoning models — sending any value 400s.
  } else {
    body.max_tokens = maxTokens;
  }

  if (stream) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }

  return body;
}

interface OpenAIErrorEnvelope {
  error?: { message?: string; code?: string; type?: string; param?: string };
}

function parseError(raw: string): OpenAIErrorEnvelope['error'] {
  try {
    return (JSON.parse(raw) as OpenAIErrorEnvelope).error;
  } catch {
    return undefined;
  }
}

/**
 * Repair a request the API rejected on parameter grounds, so a model family the
 * heuristic does not know about still works on the second attempt.
 *
 * Returns a new body, or null when the error is not a parameter incompatibility
 * (in which case retrying would just fail the same way).
 */
export function repairBody(
  body: Record<string, unknown>,
  status: number,
  rawErrorBody: string
): Record<string, unknown> | null {
  if (status !== 400) return null;

  const err = parseError(rawErrorBody);
  const code = err?.code ?? '';
  const message = err?.message ?? '';
  const parameterProblem =
    code === 'unsupported_parameter' || code === 'unsupported_value' || /unsupported (parameter|value)/i.test(message);
  if (!parameterProblem) return null;

  // Read the parameter the error is *about*, not any name quoted in the
  // sentence: "Unsupported parameter: 'max_tokens' … Use 'max_completion_tokens'
  // instead" names both, and matching the recommendation undoes the fix.
  const offending =
    err?.param || message.match(/unsupported (?:parameter|value): '([^']+)'/i)?.[1] || '';
  if (!offending) return null;

  const next = { ...body };

  if (offending === 'max_tokens' && 'max_tokens' in next) {
    next.max_completion_tokens = tokenBudgetFor(String(next.model ?? ''), Number(next.max_tokens) || 2048);
    delete next.max_tokens;
    return next;
  }

  // An older model behind a new-looking id.
  if (offending === 'max_completion_tokens' && 'max_completion_tokens' in next) {
    next.max_tokens = Number(next.max_completion_tokens) || 2048;
    delete next.max_completion_tokens;
    return next;
  }

  // A rejected temperature is always safe to drop — the default is used.
  if (offending === 'temperature' && 'temperature' in next) {
    delete next.temperature;
    return next;
  }

  return null;
}
