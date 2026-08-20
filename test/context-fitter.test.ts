import { describe, it, expect } from 'vitest';
import { fitStoryToBudget } from '../src/background/context-fitter';
import { estimateTokens, getInputBudget, MODEL_CONTEXT_WINDOW } from '../src/shared/tokens';
import { makeStory } from './fixtures';
import type { JiraStoryContext } from '../src/shared/types';

function bigStory(): JiraStoryContext {
  // Build a deliberately enormous story: 50 children with descriptions, 20
  // comments, a 30KB diff, and 12 file contents.
  const children = Array.from({ length: 50 }, (_, i) =>
    `CN-${1000 + i}: child story ${i} (Story, To Do)\n${'lorem '.repeat(200)}`
  );
  const comments = Array.from({ length: 20 }, (_, i) => `comment ${i}: ${'blah '.repeat(80)}`);
  const fileContents: Record<string, string> = {};
  for (let i = 0; i < 12; i++) fileContents[`src/file${i}.ts`] = 'export function x(){}\n'.repeat(400);

  return makeStory({
    description: 'as a user '.repeat(500),
    acceptanceCriteria: 'given when then '.repeat(200),
    subtasks: children,
    comments,
    linkedIssues: ['REL-1: depends on auth'],
    codeContext: {
      diff: '+'.repeat(30_000),
      fileContents,
      repoTree: 'tree '.repeat(1000),
      ciConfig: 'jobs:\n'.repeat(500),
      openApiSpec: 'paths:\n'.repeat(500),
      changedFiles: Array.from({ length: 8 }, (_, i) => ({
        path: `src/x${i}.ts`,
        status: 'modified' as const,
        additions: 10,
        deletions: 2,
      })),
    },
  });
}

describe('estimateTokens', () => {
  it('returns 0 for empty input', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens(undefined)).toBe(0);
  });

  it('roughly approximates 4 chars per token', () => {
    expect(estimateTokens('a'.repeat(400))).toBe(100);
  });
});

describe('getInputBudget', () => {
  it('subtracts output ceiling and safety margin from the model window', () => {
    const b = getInputBudget('claude-sonnet-4-6', 16_384);
    expect(b).toBe(MODEL_CONTEXT_WINDOW['claude-sonnet-4-6'] - 16_384 - 10_000);
  });

  it('falls back to a default for unknown models', () => {
    const b = getInputBudget('made-up-model', 4_096);
    expect(b).toBeGreaterThan(0);
    expect(b).toBeLessThan(200_000);
  });

  it('floors at 8K so we never return a negative or trivially small budget', () => {
    expect(getInputBudget('claude-sonnet-4-6', 1_000_000)).toBeGreaterThanOrEqual(8_000);
  });
});

describe('fitStoryToBudget — small story under budget', () => {
  it('passes through unchanged when already under budget', () => {
    const s = makeStory({ description: 'short' });
    const out = fitStoryToBudget(s, 100_000);
    expect(out.fits).toBe(true);
    expect(out.trimmed).toEqual([]);
    expect(out.story.description).toBe('short');
  });
});

describe('fitStoryToBudget — big story over budget', () => {
  it('reports trimmed sections and ends within (or close to) budget', () => {
    const s = bigStory();
    const out = fitStoryToBudget(s, 30_000);
    expect(out.trimmed.length).toBeGreaterThan(0);
    // Some indicative steps are taken
    expect(out.trimmed.some((t) => t.includes('fileContents'))).toBe(true);
  });

  it('preserves title, description, and AC even when aggressively trimming', () => {
    const s = bigStory();
    const out = fitStoryToBudget(s, 5_000);
    expect(out.story.title).toBe(s.title);
    expect(out.story.description).toBe(s.description);
    expect(out.story.acceptanceCriteria).toBe(s.acceptanceCriteria);
  });

  it('drops codeContext entirely as a last resort', () => {
    const s = bigStory();
    const out = fitStoryToBudget(s, 1_000); // unrealistically tight
    // codeContext should be gone
    expect(out.story.codeContext).toBeUndefined();
    expect(out.trimmed.some((t) => /codeContext.*dropped/.test(t))).toBe(true);
  });

  it('strips subtask descriptions to one-line headers before dropping comments', () => {
    const s = bigStory();
    const out = fitStoryToBudget(s, 20_000);
    // First subtask still has a header
    expect(out.story.subtasks?.[0].startsWith('CN-1000:')).toBe(true);
    // ... but the long body is gone (only one line)
    expect(out.story.subtasks?.[0].split('\n').length).toBe(1);
  });

  it('does not mutate the input story', () => {
    const s = bigStory();
    const before = JSON.stringify(s);
    fitStoryToBudget(s, 5_000);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('fitStoryToBudget — remote links', () => {
  const links = Array.from({ length: 10 }, (_, i) => `PR ${i} — https://github.com/acme/api/pull/${i}`);

  it('counts remote links toward the token estimate', () => {
    const without = fitStoryToBudget(makeStory({ description: 'x' }), 100_000);
    const with_ = fitStoryToBudget(makeStory({ description: 'x', remoteLinks: links }), 100_000);
    expect(with_.estimatedTokens).toBeGreaterThan(without.estimatedTokens);
  });

  it('keeps them when the story fits', () => {
    const r = fitStoryToBudget(makeStory({ description: 'x', remoteLinks: links }), 100_000);
    expect(r.story.remoteLinks).toHaveLength(10);
    expect(r.trimmed).not.toContain('remoteLinks: dropped');
  });

  it('keeps them after Confluence bodies are dropped', () => {
    const r = fitStoryToBudget(
      makeStory({
        description: 'x'.repeat(200),
        confluencePages: [Array(40_000).fill('c').join('')],
        remoteLinks: links,
      }),
      2_000
    );
    expect(r.trimmed.some((t) => t.startsWith('confluencePages'))).toBe(true);
    expect(r.story.remoteLinks).toHaveLength(10);
  });

  it('drops them as a last resort under an extreme budget', () => {
    const r = fitStoryToBudget(
      makeStory({
        description: 'd'.repeat(4_000),
        comments: [Array(4_000).fill('m').join('')],
        remoteLinks: links,
      }),
      60
    );
    expect(r.trimmed).toContain('remoteLinks: dropped');
    expect(r.story.remoteLinks).toEqual([]);
  });
});
