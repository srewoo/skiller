import type { AppSettings } from '../../shared/types';
import type { SkillType } from '../../shared/types';
import { withRetry, RateLimitError } from './retry';
import { withDeadline, createStreamDeadline } from './deadline';
import {
  assertProducedContent,
  errorInEvent,
  StreamPayloadError,
  type StreamResult,
} from './stream-diagnostics';
import { buildChatBody, repairBody } from './openai-params';

export const ENDPOINT = 'https://api.openai.com/v1/chat/completions';

function headers(apiKey: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
}

/**
 * POST a chat completion, repairing the request once if OpenAI rejects it on
 * parameter grounds (e.g. a reasoning model that needs `max_completion_tokens`
 * instead of `max_tokens`). Throws with a formatted message otherwise.
 */
async function postChat(
  apiKey: string,
  body: Record<string, unknown>,
  signal: AbortSignal | undefined
): Promise<Response> {
  let resp = await fetch(ENDPOINT, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify(body),
    signal,
  });
  if (resp.ok) return resp;

  const errorBody = await resp.text();
  const repaired = repairBody(body, resp.status, errorBody);
  if (repaired) {
    resp = await fetch(ENDPOINT, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(repaired),
      signal,
    });
    if (resp.ok) return resp;
    throw toError(resp.status, await resp.text());
  }

  throw toError(resp.status, errorBody);
}

function toError(status: number, body: string): Error {
  const message = formatOpenAIError(status, body);
  if (status === 429 || status === 503) return new RateLimitError(message, status);
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  return err;
}

export async function callOpenAI(
  settings: AppSettings,
  prompt: string,
  signal?: AbortSignal,
  maxTokens = 2048
): Promise<string> {
  return withRetry('openai', async () => {
    const resp = await postChat(
      settings.openaiApiKey,
      buildChatBody({ model: settings.model, prompt, maxTokens }),
      // Caller signal AND a deadline — `??` dropped the timeout whenever a
      // cancel controller was passed, which is every generation call.
      withDeadline(signal)
    );

    const data = (await resp.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0]?.message.content ?? '';
  }, signal);
}

export async function streamOpenAI(
  settings: AppSettings,
  prompt: string,
  skillType: SkillType,
  filename: string,
  signal?: AbortSignal,
  depth: 'Shallow' | 'Standard' | 'Deep' = 'Standard'
): Promise<StreamResult> {
  const maxTokensByDepth = { Shallow: 4096, Standard: 8192, Deep: 16384 };

  return withRetry('openai', async () => {
    // Idle deadline — see anthropic.ts.
    const deadline = createStreamDeadline(signal);
    const resp = await postChat(
      settings.openaiApiKey,
      buildChatBody({ model: settings.model, prompt, maxTokens: maxTokensByDepth[depth], stream: true }),
      deadline.signal
    );

    const reader = resp.body?.getReader();
    if (!reader) throw new Error('No response body');

    const decoder = new TextDecoder();
    let buffer = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let contentChunks = 0;
    let content = '';
    let events = 0;
    let finishReason: string | undefined;

    try {
      while (true) {
        const { done, value } = await reader.read();
        deadline.touch();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;

          try {
            const event = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
              usage?: { prompt_tokens: number; completion_tokens: number };
            };
            events++;

            // HTTP 200 followed by an error payload in the body. Previously
            // swallowed by the catch below, which is why a real API failure
            // looked like an empty file.
            const streamError = errorInEvent(event);
            if (streamError) throw new StreamPayloadError(streamError);

            if (event.usage) {
              inputTokens = event.usage.prompt_tokens;
              outputTokens = event.usage.completion_tokens;
            }
            if (event.choices?.[0]?.finish_reason) {
              finishReason = event.choices[0].finish_reason ?? undefined;
            }

            const chunk = event.choices?.[0]?.delta?.content;
            if (chunk) {
              contentChunks++;
              content += chunk;
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skillType, filename, chunk, reset: false },
              });
            }
          } catch (parseErr: unknown) {
            // A provider-reported error must propagate; only genuinely
            // malformed JSON is skipped.
            if (parseErr instanceof StreamPayloadError) throw parseErr;
          }
        }
      }
    } finally {
      deadline.dispose();
      reader.releaseLock();
    }

    // Explain an empty result instead of returning a successful-looking zero.
    assertProducedContent({ contentChunks, finishReason, inputTokens, outputTokens, events });

    return { inputTokens, outputTokens, content };
  }, signal);
}

function formatOpenAIError(status: number, body: string): string {
  if (status === 401) return 'Invalid OpenAI API key. Check your settings.';
  if (status === 429) return 'OpenAI rate limit exceeded. Wait a moment and try again.';
  if (status === 404) return 'That model is not available to your OpenAI key. Pick another in Settings.';

  // Surface the API's own sentence rather than the whole JSON envelope.
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return `OpenAI API error ${status}: ${parsed.error.message}`;
  } catch { /* not JSON — fall through */ }

  return `OpenAI API error ${status}: ${body}`;
}
