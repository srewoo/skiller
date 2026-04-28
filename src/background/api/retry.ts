// ─── Exponential backoff with circuit breaker ───────────────────────────────
//
// Caps API retries at 3 attempts (1s, 2s, 4s) with full-jitter backoff.
// Tracks 429s per provider and trips a 60s cooldown after 2 consecutive
// rate-limits so we stop hammering an exhausted quota.

export type Provider = 'anthropic' | 'openai' | 'gemini';

interface BreakerState {
  consecutive429s: number;
  cooldownUntil: number; // epoch ms; 0 = closed
}

const breakerState: Record<Provider, BreakerState> = {
  anthropic: { consecutive429s: 0, cooldownUntil: 0 },
  openai: { consecutive429s: 0, cooldownUntil: 0 },
  gemini: { consecutive429s: 0, cooldownUntil: 0 },
};

const COOLDOWN_MS = 60_000;
const TRIP_AFTER = 2;
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 1000;

export class CircuitOpenError extends Error {
  constructor(provider: Provider, retryAfterMs: number) {
    super(
      `${provider} circuit breaker open — too many rate-limit errors. Wait ${Math.ceil(retryAfterMs / 1000)}s and try again.`
    );
    this.name = 'CircuitOpenError';
  }
}

export class RateLimitError extends Error {
  status: number;
  constructor(message: string, status = 429) {
    super(message);
    this.name = 'RateLimitError';
    this.status = status;
  }
}

function isRetriable(err: unknown): boolean {
  if (err instanceof RateLimitError) return true;
  const e = err as { status?: number; name?: string; message?: string };
  if (e?.name === 'AbortError') return false;
  if (typeof e?.status === 'number') {
    return e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504 || e.status === 529;
  }
  // Network errors thrown as Error("Failed to fetch") etc.
  if (typeof e?.message === 'string' && /network|fetch|timeout/i.test(e.message)) return true;
  return false;
}

function isRateLimit(err: unknown): boolean {
  if (err instanceof RateLimitError) return true;
  const e = err as { status?: number };
  return e?.status === 429;
}

/**
 * Run an async operation with exponential backoff (1s, 2s, 4s) and full jitter.
 * Trips a per-provider 60s circuit breaker after 2 consecutive 429s.
 */
export async function withRetry<T>(
  provider: Provider,
  op: (attempt: number) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  const state = breakerState[provider];

  if (state.cooldownUntil > Date.now()) {
    throw new CircuitOpenError(provider, state.cooldownUntil - Date.now());
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const result = await op(attempt);
      // Success closes the breaker
      state.consecutive429s = 0;
      state.cooldownUntil = 0;
      return result;
    } catch (err) {
      lastErr = err;

      if (isRateLimit(err)) {
        state.consecutive429s++;
        if (state.consecutive429s >= TRIP_AFTER) {
          state.cooldownUntil = Date.now() + COOLDOWN_MS;
          throw new CircuitOpenError(provider, COOLDOWN_MS);
        }
      } else if (!isRetriable(err)) {
        // Non-retriable: don't reset the breaker, just rethrow
        throw err;
      } else {
        // Other transient error — reset 429 counter (breaker only cares about 429 streaks)
        state.consecutive429s = 0;
      }

      if (attempt < MAX_ATTEMPTS - 1) {
        const base = BASE_DELAY_MS * Math.pow(2, attempt);
        const delay = Math.floor(Math.random() * base) + base / 2; // full jitter, 0.5x–1.5x base
        await sleep(delay, signal);
      }
    }
  }
  throw lastErr ?? new Error('withRetry exhausted');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort);
  });
}

// ─── Test helpers (only used by unit tests) ──────────────────────────────────

export function _resetBreakerForTests(): void {
  for (const k of Object.keys(breakerState) as Provider[]) {
    breakerState[k] = { consecutive429s: 0, cooldownUntil: 0 };
  }
}
