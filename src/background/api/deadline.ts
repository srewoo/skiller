/**
 * Request deadlines for provider calls.
 *
 * ── The bug this fixes ───────────────────────────────────────────────────────
 *
 * Every provider used `signal: signal ?? AbortSignal.timeout(60_000)`. That
 * reads like "time out after 60s", but `??` means the timeout applies ONLY when
 * no caller signal was supplied — and generation, continuation, and repair all
 * pass the cancel controller's signal. So the entire generation path ran with
 * no deadline whatsoever: a provider that accepted the request and then stalled
 * left the await pending forever, and the UI sat on "improving quality…" until
 * the user gave up. The streaming calls passed `signal` raw and never had a
 * timeout at all.
 *
 * A caller signal and a deadline are not alternatives — both must be able to
 * abort the request, so they are combined.
 *
 * ── Two kinds of deadline ────────────────────────────────────────────────────
 *
 * Non-streaming calls get a total budget: the whole response arrives at once,
 * so elapsed time is a fair measure.
 *
 * Streaming calls cannot use a total budget — a legitimate Deep generation may
 * run for minutes, and cutting it off mid-file destroys good work. They get an
 * *idle* deadline instead: the clock resets on every chunk, so a live-but-slow
 * stream is never killed while a silently dead socket is.
 */

/** Total budget for a non-streaming call (planner, continuation, repair). */
export const REQUEST_TIMEOUT_MS = 120_000;

/** How long a stream may produce nothing before it is considered dead. */
export const STREAM_IDLE_TIMEOUT_MS = 60_000;

/** Raised when a deadline fires, so callers can tell it from a user cancel. */
export class DeadlineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeadlineError';
  }
}

/**
 * Combine signals. `AbortSignal.any` exists in Chrome 116+; the manual path is
 * a fallback so an older browser degrades to working rather than throwing.
 */
function anySignal(signals: AbortSignal[]): AbortSignal {
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (typeof any === 'function') return any.call(AbortSignal, signals);

  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

/**
 * A caller signal plus a total-time deadline. Passing only a deadline (no
 * caller signal) is fine — that is the non-cancellable case.
 */
export function withDeadline(signal: AbortSignal | undefined, ms = REQUEST_TIMEOUT_MS): AbortSignal {
  // setTimeout rather than AbortSignal.timeout: it lets the abort carry a
  // DeadlineError with our own message (AbortSignal.timeout raises a bare
  // TimeoutError), and it uses one timer mechanism throughout this module.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DeadlineError(`Provider did not respond within ${Math.round(ms / 1000)}s`)),
    ms
  );
  // Stop the timer once the request settles either way, so it does not hold a
  // pending task after the call is done.
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  if (signal) {
    if (signal.aborted) clearTimeout(timer);
    else signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  return signal ? anySignal([signal, controller.signal]) : controller.signal;
}

export interface StreamDeadline {
  /** Pass this to fetch. */
  readonly signal: AbortSignal;
  /** Call after every chunk to reset the idle clock. */
  touch(): void;
  /** Always call when the stream ends, or the timer leaks. */
  dispose(): void;
  /** True when this deadline aborted the request, rather than the caller. */
  readonly expired: boolean;
}

/**
 * An idle deadline for a streaming response.
 *
 * The timer starts when created (covering the wait for first byte) and resets on
 * every `touch()`. If it fires, the fetch is aborted and `expired` is true so
 * the caller can report a stall rather than a cancellation.
 */
export function createStreamDeadline(
  signal: AbortSignal | undefined,
  idleMs = STREAM_IDLE_TIMEOUT_MS
): StreamDeadline {
  const controller = new AbortController();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const arm = () => {
    timer = setTimeout(() => {
      expired = true;
      controller.abort(new DeadlineError(`Provider sent nothing for ${Math.round(idleMs / 1000)}s`));
    }, idleMs);
  };

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  arm();

  const combined = signal ? anySignal([signal, controller.signal]) : controller.signal;

  return {
    signal: combined,
    touch() {
      clear();
      arm();
    },
    dispose: clear,
    get expired() {
      return expired;
    },
  };
}

/**
 * Turn an abort into a message that distinguishes the three causes, so a stall
 * is never reported as a user cancellation.
 */
export function describeAbort(err: unknown, deadline?: StreamDeadline): string | null {
  const e = err as { name?: string } | null;
  if (e?.name !== 'AbortError' && e?.name !== 'TimeoutError' && e?.name !== 'DeadlineError') return null;
  if (deadline?.expired) return 'The provider stopped responding mid-stream. Nothing was received for a minute — check your connection and try again.';
  if (e?.name === 'TimeoutError') return 'The provider did not respond in time. Try again, or switch model in Settings.';
  return null; // a genuine user cancel
}
