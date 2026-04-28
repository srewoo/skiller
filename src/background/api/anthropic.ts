import type { AppSettings } from '../../shared/types';
import type { SkillType } from '../../shared/types';
import { withRetry, RateLimitError } from './retry';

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
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: signal ?? AbortSignal.timeout(60_000),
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
): Promise<{ inputTokens: number; outputTokens: number }> {
  const maxTokensByDepth = { Shallow: 4096, Standard: 8192, Deep: 16384 };

  return withRetry('anthropic', async () => {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': settings.anthropicApiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: maxTokensByDepth[depth],
        stream: true,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal,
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

    try {
      while (true) {
        const { done, value } = await reader.read();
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
              delta?: { type: string; text: string };
              usage?: { output_tokens: number };
              message?: { usage: { input_tokens: number; output_tokens: number } };
            };

            if (event.type === 'message_start' && event.message?.usage) {
              inputTokens = event.message.usage.input_tokens;
            }
            if (event.type === 'message_delta' && event.usage?.output_tokens) {
              outputTokens = event.usage.output_tokens;
            }
            if (event.type === 'content_block_delta' && event.delta?.text) {
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skillType, filename, chunk: event.delta.text, reset: false },
              });
            }
          } catch {
            // Skip malformed SSE events
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return { inputTokens, outputTokens };
  }, signal);
}

function formatAnthropicError(status: number, body: string): string {
  if (status === 401) return 'Invalid Anthropic API key. Check your settings.';
  if (status === 429) return 'Anthropic rate limit exceeded. Wait a moment and try again.';
  if (status === 529) return 'Anthropic API is overloaded. Try again shortly.';
  return `Anthropic API error ${status}: ${body}`;
}
