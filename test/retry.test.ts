import { describe, it, expect, beforeEach, vi } from 'vitest';
import { withRetry, RateLimitError, CircuitOpenError, _resetBreakerForTests } from '../src/background/api/retry';

describe('withRetry', () => {
  beforeEach(() => {
    _resetBreakerForTests();
    vi.useFakeTimers();
  });

  it('returns immediately on success', async () => {
    const op = vi.fn().mockResolvedValue('ok');
    const p = withRetry('anthropic', op);
    await vi.runAllTimersAsync();
    expect(await p).toBe('ok');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('retries on retriable network error and eventually succeeds', async () => {
    let calls = 0;
    const op = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls < 3) {
        const e = new Error('Failed to fetch') as Error & { status?: number };
        throw e;
      }
      return 'ok';
    });
    const p = withRetry('openai', op);
    await vi.runAllTimersAsync();
    expect(await p).toBe('ok');
    expect(op).toHaveBeenCalledTimes(3);
  });

  it('does not retry on non-retriable 401', async () => {
    const op = vi.fn().mockImplementation(async () => {
      const e = new Error('unauthorized') as Error & { status?: number };
      e.status = 401;
      throw e;
    });
    const p = withRetry('gemini', op).catch((e) => e);
    await vi.runAllTimersAsync();
    const err = await p;
    expect((err as Error).message).toMatch(/unauthorized/);
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('trips circuit breaker after 2 consecutive 429s', async () => {
    const op = vi.fn().mockImplementation(async () => {
      throw new RateLimitError('rate limited', 429);
    });
    const p = withRetry('anthropic', op).catch((e) => e);
    await vi.runAllTimersAsync();
    const err = await p;
    expect(err).toBeInstanceOf(CircuitOpenError);

    // Subsequent call should fail immediately with CircuitOpenError
    const op2 = vi.fn().mockResolvedValue('would-be-ok');
    const p2 = withRetry('anthropic', op2).catch((e) => e);
    await vi.runAllTimersAsync();
    const err2 = await p2;
    expect(err2).toBeInstanceOf(CircuitOpenError);
    expect(op2).not.toHaveBeenCalled();
  });

  it('keeps providers isolated — one tripped breaker does not affect others', async () => {
    const fail = vi.fn().mockImplementation(async () => { throw new RateLimitError('429', 429); });
    const failP = withRetry('anthropic', fail).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await failP).toBeInstanceOf(CircuitOpenError);

    const ok = vi.fn().mockResolvedValue('ok');
    const okP = withRetry('openai', ok);
    await vi.runAllTimersAsync();
    expect(await okP).toBe('ok');
  });
});
