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

export async function callAnthropic(
  settings: AppSettings,
  prompt: string,
  signal?: AbortSignal,
  maxTokens = 2048
): Promise<string> {
  return withRetry('anthropic', async () => {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': settings.anthropicApiKey,
        'anthropic-version': '2023-06-01',
        // Required for any request carrying a browser Origin — a side panel and
        // an extension service worker both do. Without it Anthropic rejects the
        // call before it reaches the model.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
      // Caller signal AND a deadline. `??` applied the timeout only when no
      // caller signal existed, so every cancellable call ran unbounded.
      signal: withDeadline(signal),
    });

    if (!resp.ok) {
      const body = await resp.text();
      const message = formatAnthropicError(resp.status, body);
      if (resp.status === 429 || resp.status === 529 || resp.status === 503) {
        throw new RateLimitError(message, resp.status);
      }
      const err = new Error(message) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

    const data = (await resp.json()) as {
      content: Array<{ type: string; text: string }>;
    };
    return data.content[0]?.text ?? '';
  }, signal);
}

export async function streamAnthropic(
  settings: AppSettings,
  prompt: string,
  skillType: SkillType,
  filename: string,
  signal?: AbortSignal,
  depth: 'Shallow' | 'Standard' | 'Deep' = 'Standard'
): Promise<StreamResult> {
  const maxTokensByDepth = { Shallow: 4096, Standard: 8192, Deep: 16384 };

  return withRetry('anthropic', async () => {
    // Idle, not total: a Deep generation may legitimately run for minutes, but a
    // stream that goes silent is dead and must not hang the run.
    const deadline = createStreamDeadline(signal);
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': settings.anthropicApiKey,
        'anthropic-version': '2023-06-01',
        // Required for any request carrying a browser Origin — a side panel and
        // an extension service worker both do. Without it Anthropic rejects the
        // call before it reaches the model.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: maxTokensByDepth[depth],
        stream: true,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: deadline.signal,
    });

    if (!resp.ok) {
      const body = await resp.text();
      const message = formatAnthropicError(resp.status, body);
      if (resp.status === 429 || resp.status === 529 || resp.status === 503) {
        throw new RateLimitError(message, resp.status);
      }
      const err = new Error(message) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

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
              type: string;
              delta?: { type: string; text?: string; stop_reason?: string };
              usage?: { output_tokens: number };
              message?: { usage: { input_tokens: number; output_tokens: number } };
            };
            events++;

            // Anthropic can emit {type:'error'} after a 200.
            const streamError = errorInEvent(event);
            if (streamError) throw new StreamPayloadError(streamError);

            if (event.type === 'message_delta' && event.delta?.stop_reason) {
              finishReason = event.delta.stop_reason;
            }

            if (event.type === 'message_start' && event.message?.usage) {
              inputTokens = event.message.usage.input_tokens;
            }
            if (event.type === 'message_delta' && event.usage?.output_tokens) {
              outputTokens = event.usage.output_tokens;
            }
            if (event.type === 'content_block_delta' && event.delta?.text) {
              contentChunks++;
              content += event.delta.text;
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skillType, filename, chunk: event.delta.text, reset: false },
              });
            }
          } catch (parseErr: unknown) {
            // Provider-reported errors propagate; malformed JSON is skipped.
            if (parseErr instanceof StreamPayloadError) throw parseErr;
          }
        }
      }
    } finally {
      deadline.dispose();
      reader.releaseLock();
    }

    assertProducedContent({ contentChunks, finishReason, inputTokens, outputTokens, events });

    return { inputTokens, outputTokens, content };
  }, signal);
}

function formatAnthropicError(status: number, body: string): string {
  if (status === 401) return 'Invalid Anthropic API key. Check your settings.';
  if (status === 429) return 'Anthropic rate limit exceeded. Wait a moment and try again.';
  if (status === 529) return 'Anthropic API is overloaded. Try again shortly.';
  return `Anthropic API error ${status}: ${body}`;
}
