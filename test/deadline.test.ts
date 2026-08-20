/**
 * Request deadlines.
 *
 * The bug being guarded: `signal ?? AbortSignal.timeout(ms)` applied the timeout
 * only when NO caller signal was supplied. Generation, continuation, and repair
 * all pass a cancel signal, so the whole generation path ran with no deadline
 * and a stalled provider hung forever.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  withDeadline,
  createStreamDeadline,
  describeAbort,
  DeadlineError,
  REQUEST_TIMEOUT_MS,
  STREAM_IDLE_TIMEOUT_MS,
} from '../src/background/api/deadline';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('withDeadline', () => {
  it('aborts on the deadline even when a caller signal is supplied', () => {
    // The regression: previously the caller signal replaced the timeout.
    const caller = new AbortController();
    const signal = withDeadline(caller.signal, 1_000);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1_001);
    expect(signal.aborted).toBe(true);
  });

  it('aborts when the caller cancels, before the deadline', () => {
    const caller = new AbortController();
    const signal = withDeadline(caller.signal, 10_000);
    caller.abort();
    expect(signal.aborted).toBe(true);
  });

  it('works with no caller signal', () => {
    const signal = withDeadline(undefined, 500);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(501);
    expect(signal.aborted).toBe(true);
  });

  it('is already aborted when the caller signal was aborted first', () => {
    const caller = new AbortController();
    caller.abort();
    expect(withDeadline(caller.signal, 1_000).aborted).toBe(true);
  });

  it('does not abort before the deadline elapses', () => {
    const signal = withDeadline(new AbortController().signal, 5_000);
    vi.advanceTimersByTime(4_999);
    expect(signal.aborted).toBe(false);
  });

  it('defaults to a bounded, non-zero budget', () => {
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(REQUEST_TIMEOUT_MS)).toBe(true);
  });
});

describe('createStreamDeadline', () => {
  it('aborts when nothing arrives at all', () => {
    const d = createStreamDeadline(undefined, 1_000);
    expect(d.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1_001);
    expect(d.signal.aborted).toBe(true);
    expect(d.expired).toBe(true);
  });

  it('is idle-based: a slow but live stream is never killed', () => {
    const d = createStreamDeadline(undefined, 1_000);
    // Ten chunks, each arriving just before the idle limit. Total elapsed time
    // is 9s — far past a 1s total budget — but the stream stays alive.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(900);
      d.touch();
    }
    expect(d.signal.aborted).toBe(false);
    expect(d.expired).toBe(false);
    d.dispose();
  });

  it('aborts once a live stream then goes silent', () => {
    const d = createStreamDeadline(undefined, 1_000);
    vi.advanceTimersByTime(500);
    d.touch();
    vi.advanceTimersByTime(1_001);
    expect(d.signal.aborted).toBe(true);
    expect(d.expired).toBe(true);
  });

  it('a caller cancel aborts without being reported as expired', () => {
    const caller = new AbortController();
    const d = createStreamDeadline(caller.signal, 10_000);
    caller.abort();
    expect(d.signal.aborted).toBe(true);
    expect(d.expired).toBe(false);
    d.dispose();
  });

  it('dispose stops the timer so a finished stream cannot abort later', () => {
    const d = createStreamDeadline(undefined, 1_000);
    d.dispose();
    vi.advanceTimersByTime(5_000);
    expect(d.signal.aborted).toBe(false);
    expect(d.expired).toBe(false);
  });

  it('dispose is safe to call twice', () => {
    const d = createStreamDeadline(undefined, 1_000);
    d.dispose();
    expect(() => d.dispose()).not.toThrow();
  });

  it('touch after dispose re-arms rather than throwing', () => {
    const d = createStreamDeadline(undefined, 1_000);
    d.dispose();
    expect(() => d.touch()).not.toThrow();
    d.dispose();
  });

  it('has a bounded default idle window', () => {
    expect(STREAM_IDLE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(STREAM_IDLE_TIMEOUT_MS)).toBe(true);
  });
});

describe('describeAbort', () => {
  it('reports a stall when the deadline expired', () => {
    const d = createStreamDeadline(undefined, 10);
    vi.advanceTimersByTime(11);
    const msg = describeAbort({ name: 'AbortError' }, d);
    expect(msg).toMatch(/stopped responding/i);
  });

  it('returns null for a genuine user cancel, so it is not shown as an error', () => {
    const caller = new AbortController();
    const d = createStreamDeadline(caller.signal, 10_000);
    caller.abort();
    expect(describeAbort({ name: 'AbortError' }, d)).toBeNull();
    d.dispose();
  });

  it('reports a timeout for TimeoutError with no stream deadline', () => {
    expect(describeAbort({ name: 'TimeoutError' })).toMatch(/did not respond in time/i);
  });

  it('returns null for errors that are not aborts', () => {
    expect(describeAbort(new Error('boom'))).toBeNull();
    expect(describeAbort(null)).toBeNull();
    expect(describeAbort(undefined)).toBeNull();
  });

  it('recognises DeadlineError by name', () => {
    const d = createStreamDeadline(undefined, 10);
    vi.advanceTimersByTime(11);
    expect(describeAbort(new DeadlineError('x'), d)).toMatch(/stopped responding/i);
  });
});
