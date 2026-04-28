import type { AppSettings } from '../../shared/types';
import type { SkillType } from '../../shared/types';
import { withRetry, RateLimitError } from './retry';

export async function callOpenAI(
  settings: AppSettings,
  prompt: string,
  signal?: AbortSignal,
  maxTokens = 2048
): Promise<string> {
  return withRetry('openai', async () => {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.openaiApiKey}`,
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
      const message = formatOpenAIError(resp.status, body);
      if (resp.status === 429 || resp.status === 503) throw new RateLimitError(message, resp.status);
      const err = new Error(message) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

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
): Promise<{ inputTokens: number; outputTokens: number }> {
  const maxTokensByDepth = { Shallow: 4096, Standard: 8192, Deep: 16384 };

  return withRetry('openai', async () => {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.openaiApiKey}`,
      },
      body: JSON.stringify({
        model: settings.model,
        max_tokens: maxTokensByDepth[depth],
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal,
    });

    if (!resp.ok) {
      const body = await resp.text();
      const message = formatOpenAIError(resp.status, body);
      if (resp.status === 429 || resp.status === 503) throw new RateLimitError(message, resp.status);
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
              choices: Array<{ delta: { content?: string } }>;
              usage?: { prompt_tokens: number; completion_tokens: number };
            };

            if (event.usage) {
              inputTokens = event.usage.prompt_tokens;
              outputTokens = event.usage.completion_tokens;
            }

            const chunk = event.choices[0]?.delta?.content;
            if (chunk) {
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skillType, filename, chunk, reset: false },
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

function formatOpenAIError(status: number, body: string): string {
  if (status === 401) return 'Invalid OpenAI API key. Check your settings.';
  if (status === 429) return 'OpenAI rate limit exceeded. Wait a moment and try again.';
  return `OpenAI API error ${status}: ${body}`;
}
