import type { ModelOption, Provider } from '../../shared/types';
import { ANTHROPIC_MODELS, OPENAI_MODELS, GEMINI_MODELS } from '../../shared/constants';

// ─── Model discovery ─────────────────────────────────────────────────────────
//
// Each provider exposes a list endpoint, so the dropdown is built from what the
// supplied key can actually reach rather than from a hardcoded list that goes
// stale the moment a provider ships a new model.
//
// A failed lookup is never fatal: the caller falls back to the built-in list so
// the dropdown is always usable offline or with an unverified key.

const TIMEOUT_MS = 10_000;

export function builtInModels(provider: Provider): ModelOption[] {
  if (provider === 'anthropic') return [...ANTHROPIC_MODELS];
  if (provider === 'gemini') return [...GEMINI_MODELS];
  return [...OPENAI_MODELS];
}

export class ModelFetchError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ModelFetchError';
    this.status = status;
  }
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new ModelFetchError(
      `Could not reach the provider — ${err instanceof Error ? err.message : String(err)}`,
      0
    );
  }

  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      throw new ModelFetchError('Key rejected — check it and try again.', resp.status);
    }
    throw new ModelFetchError(`Provider returned HTTP ${resp.status}.`, resp.status);
  }

  try {
    return (await resp.json()) as T;
  } catch {
    throw new ModelFetchError('Provider returned a non-JSON body.', resp.status);
  }
}

// ─── Anthropic ───────────────────────────────────────────────────────────────

interface AnthropicModelList {
  data?: Array<{ id?: string; display_name?: string; created_at?: string }>;
}

async function fetchAnthropic(apiKey: string): Promise<ModelOption[]> {
  const body = await getJson<AnthropicModelList>('https://api.anthropic.com/v1/models?limit=100', {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  });

  // Already newest-first from the API; keep that order rather than sorting ids
  // lexically, which would put 4-6 above 5.
  return (body.data ?? [])
    .filter((m): m is { id: string; display_name?: string } => Boolean(m.id))
    .map((m) => ({ value: m.id, label: m.display_name || m.id }));
}

// ─── OpenAI ──────────────────────────────────────────────────────────────────

interface OpenAIModelList {
  data?: Array<{ id?: string; created?: number }>;
}

/** `/v1/models` returns embeddings, TTS, image and moderation models too. */
const OPENAI_CHAT_PREFIXES = [/^gpt-/, /^o\d/, /^chatgpt-/];
const OPENAI_NON_CHAT = [
  'embedding', 'moderation', 'tts', 'whisper', 'transcribe', 'audio',
  'realtime', 'image', 'dall-e', 'davinci', 'babbage', 'instruct', 'codex',
];

export function isOpenAIChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  if (OPENAI_NON_CHAT.some((bad) => lower.includes(bad))) return false;
  return OPENAI_CHAT_PREFIXES.some((re) => re.test(lower));
}

async function fetchOpenAI(apiKey: string): Promise<ModelOption[]> {
  const body = await getJson<OpenAIModelList>('https://api.openai.com/v1/models', {
    Authorization: `Bearer ${apiKey}`,
  });

  return (body.data ?? [])
    .filter((m): m is { id: string; created?: number } => Boolean(m.id) && isOpenAIChatModel(m.id as string))
    // OpenAI returns no display name and no useful order — newest first.
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => ({ value: m.id, label: m.id }));
}

// ─── Gemini ──────────────────────────────────────────────────────────────────

interface GeminiModelList {
  models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>;
}

async function fetchGemini(apiKey: string): Promise<ModelOption[]> {
  // The key goes in the query string for this API; it is not a header.
  const body = await getJson<GeminiModelList>(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=200`,
    {}
  );

  return (body.models ?? [])
    .filter((m) => m.name && (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m) => {
      const id = (m.name as string).replace(/^models\//, '');
      return { value: id, label: m.displayName || id };
    })
    .filter((m) => !m.value.includes('embedding') && !m.value.includes('aqa'));
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/**
 * List the models the supplied key can reach.
 *
 * Results are merged with the built-in list so a model this build knows about
 * never disappears from the dropdown just because a listing omitted it, and
 * de-duplicated with the live entry winning (it carries the real display name).
 */
export async function fetchModels(provider: Provider, apiKey: string): Promise<ModelOption[]> {
  if (!apiKey?.trim()) throw new ModelFetchError('No API key provided.', 0);

  const live =
    provider === 'anthropic'
      ? await fetchAnthropic(apiKey.trim())
      : provider === 'gemini'
        ? await fetchGemini(apiKey.trim())
        : await fetchOpenAI(apiKey.trim());

  if (!live.length) throw new ModelFetchError('Provider listed no usable models.', 0);

  return mergeModels(live, builtInModels(provider));
}

export function mergeModels(live: ModelOption[], builtIn: ModelOption[]): ModelOption[] {
  const seen = new Set<string>();
  const out: ModelOption[] = [];
  for (const m of [...live, ...builtIn]) {
    if (seen.has(m.value)) continue;
    seen.add(m.value);
    out.push(m);
  }
  return out;
}
