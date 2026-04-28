import type { AppSettings } from '../../shared/types';
import type { SkillType } from '../../shared/types';
import { withRetry, RateLimitError } from './retry';

export async function callGemini(
  settings: AppSettings,
  prompt: string,
  signal?: AbortSignal,
  maxTokens = 2048
): Promise<string> {
  return withRetry('gemini', async () => {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${settings.model}:generateContent?key=${settings.geminiApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: maxTokens,
            temperature: 0.3,
          },
        }),
        signal: signal ?? AbortSignal.timeout(60_000),
      }
    );

    if (!resp.ok) {
      const body = await resp.text();
      const message = formatGeminiError(resp.status, body);
      if (resp.status === 429 || resp.status === 503) throw new RateLimitError(message, resp.status);
      const err = new Error(message) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

    const data = (await resp.json()) as {
      candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
    };
    return data.candidates[0]?.content.parts[0]?.text ?? '';
  }, signal);
}

export async function streamGemini(
  settings: AppSettings,
  prompt: string,
  skillType: SkillType,
  filename: string,
  signal?: AbortSignal,
  depth: 'Shallow' | 'Standard' | 'Deep' = 'Standard'
): Promise<{ inputTokens: number; outputTokens: number }> {
  const maxTokensByDepth = { Shallow: 4096, Standard: 8192, Deep: 16384 };

  return withRetry('gemini', async () => {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${settings.model}:streamGenerateContent?alt=sse&key=${settings.geminiApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: maxTokensByDepth[depth],
            temperature: 0.3,
          },
        }),
        signal,
      }
    );

    if (!resp.ok) {
      const body = await resp.text();
      const message = formatGeminiError(resp.status, body);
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
              candidates?: Array<{ content: { parts: Array<{ text: string }> } }>;
              usageMetadata?: {
                promptTokenCount: number;
                candidatesTokenCount: number;
              };
            };

            if (event.usageMetadata) {
              inputTokens = event.usageMetadata.promptTokenCount;
              outputTokens = event.usageMetadata.candidatesTokenCount;
            }

            const chunk = event.candidates?.[0]?.content?.parts?.[0]?.text;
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

function formatGeminiError(status: number, body: string): string {
  if (status === 401) return 'Invalid Gemini API key. Check your settings.';
  if (status === 429) return 'Gemini rate limit exceeded. Wait a moment and try again.';
  return `Gemini API error ${status}: ${body}`;
}
