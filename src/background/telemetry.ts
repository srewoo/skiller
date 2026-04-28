import { sanitizeError } from '../shared/sanitize';

// ─── Telemetry: structured local-only diagnostic log ────────────────────────
//
// Every API call, generation attempt, and error is captured here with a
// stable `errorId` so users can correlate UI errors with logs. Stored in
// chrome.storage.local under TELEMETRY_KEY, capped at MAX_ENTRIES.
//
// Nothing leaves the browser — this is for local diagnostics only.

export const TELEMETRY_KEY = 'skiller_telemetry';
const MAX_ENTRIES = 200;

export type TelemetryLevel = 'info' | 'warn' | 'error';

export interface TelemetryEntry {
  id: string;          // unique error/event id (e.g., "ERR_a1b2c3")
  ts: string;          // ISO timestamp
  level: TelemetryLevel;
  event: string;       // e.g., "api.call", "generation.skill_complete", "generation.error"
  provider?: string;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  skill?: string;
  attempt?: number;
  status?: number;
  message?: string;    // sanitized
}

function shortId(prefix: string): string {
  const r = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${r}`;
}

async function readAll(): Promise<TelemetryEntry[]> {
  try {
    const r = await chrome.storage.local.get(TELEMETRY_KEY);
    return (r[TELEMETRY_KEY] as TelemetryEntry[] | undefined) ?? [];
  } catch {
    return [];
  }
}

async function writeAll(entries: TelemetryEntry[]): Promise<void> {
  try {
    const trimmed = entries.slice(-MAX_ENTRIES);
    await chrome.storage.local.set({ [TELEMETRY_KEY]: trimmed });
  } catch {
    /* storage full or unavailable — drop silently */
  }
}

/** Append a telemetry entry. Returns the assigned id. */
export async function logEvent(entry: Omit<TelemetryEntry, 'id' | 'ts'> & { id?: string }): Promise<string> {
  const id = entry.id ?? shortId(entry.level === 'error' ? 'ERR' : 'EVT');
  const full: TelemetryEntry = {
    id,
    ts: new Date().toISOString(),
    ...entry,
    message: entry.message ? sanitizeError(entry.message) : undefined,
  };
  const all = await readAll();
  all.push(full);
  await writeAll(all);
  return id;
}

export async function getTelemetry(): Promise<TelemetryEntry[]> {
  return readAll();
}

export async function clearTelemetry(): Promise<void> {
  await chrome.storage.local.remove(TELEMETRY_KEY);
}

// ─── Simple in-memory aggregates for the Diagnostics screen ─────────────────

export interface TelemetryAggregates {
  totalEvents: number;
  errors: number;
  avgLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  byProvider: Record<string, { calls: number; errors: number; avgLatencyMs: number }>;
}

export function aggregate(entries: TelemetryEntry[]): TelemetryAggregates {
  const out: TelemetryAggregates = {
    totalEvents: entries.length,
    errors: 0,
    avgLatencyMs: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    byProvider: {},
  };
  let latSum = 0;
  let latN = 0;
  for (const e of entries) {
    if (e.level === 'error') out.errors++;
    if (typeof e.durationMs === 'number') { latSum += e.durationMs; latN++; }
    if (e.inputTokens) out.totalInputTokens += e.inputTokens;
    if (e.outputTokens) out.totalOutputTokens += e.outputTokens;
    if (e.provider) {
      const p = (out.byProvider[e.provider] ??= { calls: 0, errors: 0, avgLatencyMs: 0 });
      p.calls++;
      if (e.level === 'error') p.errors++;
      if (typeof e.durationMs === 'number') {
        p.avgLatencyMs = (p.avgLatencyMs * (p.calls - 1) + e.durationMs) / p.calls;
      }
    }
  }
  out.avgLatencyMs = latN > 0 ? Math.round(latSum / latN) : 0;
  return out;
}
