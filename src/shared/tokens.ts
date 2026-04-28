// ─── Token estimation + per-model input budgets ────────────────────────────
//
// We don't ship a tokenizer (BPE bundles are 1MB+ and provider-specific). The
// 4-chars-per-token heuristic is good to ~15% for English prose and code,
// which is enough to decide *when* to trim — we always leave a safety margin
// before hitting the real model limit.

const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Total context window per model (input + output combined). */
export const MODEL_CONTEXT_WINDOW: Record<string, number> = {
  // Anthropic Claude 4.x
  'claude-opus-4-7': 200_000,
  'claude-sonnet-4-6': 200_000,
  'claude-haiku-4-5': 200_000,
  // OpenAI
  'gpt-5': 256_000,
  'gpt-5-mini': 256_000,
  'gpt-4.1': 1_000_000,
  'gpt-4.1-mini': 1_000_000,
  // Google Gemini
  'gemini-2.5-pro': 2_000_000,
  'gemini-2.5-flash': 1_000_000,
  'gemini-2.0-flash': 1_000_000,
};

const DEFAULT_WINDOW = 100_000;

/**
 * Compute the safe input-token budget for a call.
 *
 * Subtracts:
 *  - the planned output ceiling (varies by depth: 4K / 8K / 16K)
 *  - a fixed safety margin for tokenizer drift and provider-side overhead
 */
export function getInputBudget(
  model: string,
  maxOutputTokens: number,
  safetyMargin = 10_000
): number {
  const window = MODEL_CONTEXT_WINDOW[model] ?? DEFAULT_WINDOW;
  return Math.max(8_000, window - maxOutputTokens - safetyMargin);
}
