/**
 * Covers boundary normalisation of a story. Regression guard for the side-panel
 * crash "TypeError: e.slice is not a function", caused by a non-string field
 * from a DOM scrape / REST payload reaching truncate().
 */
import { describe, it, expect } from 'vitest';
import { asString, asStringArray, asNumber, normalizeStory } from '../src/shared/normalize';
import { truncate } from '../src/sidepanel/lib/utils';

describe('asString', () => {
  it.each([
    ['a plain string', 'Sprint 42', 'Sprint 42'],
    ['a number', 7, '7'],
    ['a padded string', '  spaced  ', 'spaced'],
  ])('coerces %s', (_l, input, expected) => expect(asString(input)).toBe(expected));

  it.each([
    ['GitHub milestone', { title: 'v2.2', number: 3 }, 'v2.2'],
    ['GitHub assignee', { login: 'octocat' }, 'octocat'],
    ['GitLab assignee', { username: 'jdoe', name: 'J Doe' }, 'J Doe'],
    ['Jira sprint object', { name: 'Sprint 42', state: 'active' }, 'Sprint 42'],
  ])('unwraps a %s object', (_l, input, expected) => expect(asString(input)).toBe(expected));

  it('takes the first usable entry from a Jira sprint array', () => {
    expect(asString([{ name: 'Sprint 41' }, { name: 'Sprint 42' }])).toBe('Sprint 41');
  });

  it.each([[undefined], [null], [''], ['   '], [{}], [[]], [{ id: 9 }]])(
    'returns undefined for %p',
    (input) => expect(asString(input)).toBeUndefined()
  );
});

describe('asStringArray / asNumber', () => {
  it('filters unusable entries', () => {
    expect(asStringArray(['a', null, { name: 'b' }, '', 3])).toEqual(['a', 'b', '3']);
  });

  it('wraps a bare value into an array', () => {
    expect(asStringArray('solo')).toEqual(['solo']);
  });

  it('returns [] for nullish input', () => {
    expect(asStringArray(undefined)).toEqual([]);
    expect(asStringArray(null)).toEqual([]);
  });

  it('parses numeric strings and rejects the rest', () => {
    expect(asNumber('8')).toBe(8);
    expect(asNumber(5)).toBe(5);
    expect(asNumber('eight')).toBeUndefined();
    expect(asNumber(NaN)).toBeUndefined();
    expect(asNumber(undefined)).toBeUndefined();
  });
});

describe('normalizeStory', () => {
  it('turns object-valued fields into renderable strings', () => {
    const story = normalizeStory({
      key: 'PR-9',
      title: 'Add retry',
      url: 'https://github.com/acme/w/pull/9',
      milestone: { title: 'v2.2' },
      assignee: { login: 'octocat' },
      sprint: [{ name: 'Sprint 42' }],
      labels: [{ name: 'bug' }, 'urgent'],
    });
    expect(story.milestone).toBe('v2.2');
    expect(story.assignee).toBe('octocat');
    expect(story.sprint).toBe('Sprint 42');
    expect(story.labels).toEqual(['bug', 'urgent']);
  });

  it('supplies required fields when the source omits them', () => {
    const story = normalizeStory({});
    expect(story.key).toBe('');
    expect(story.title).toBe('(untitled)');
    expect(story.description).toBe('');
    expect(story.acceptanceCriteria).toBe('');
    expect(story.labels).toEqual([]);
  });

  it('survives a null/undefined story', () => {
    expect(() => normalizeStory(null)).not.toThrow();
    expect(() => normalizeStory(undefined)).not.toThrow();
  });

  it('preserves codeContext untouched', () => {
    const codeContext = { diff: 'a', fileContents: [] };
    expect(normalizeStory({ key: 'X', codeContext }).codeContext).toEqual(codeContext);
  });

  it('makes every truncate() target safe to render', () => {
    const story = normalizeStory({
      milestone: { title: 'v2.2' },
      assignee: { login: 'octocat' },
      sprint: 12,
      epicLink: { key: 'EPIC-1' },
      components: [{ name: 'api' }],
    });
    for (const value of [story.sprint, story.epicLink, story.assignee, story.milestone, ...(story.components ?? [])]) {
      expect(() => truncate(value as string, 20)).not.toThrow();
    }
  });
});

describe('truncate — backstop for unnormalised input', () => {
  it('does not throw on a non-string, the original crash', () => {
    expect(() => truncate({ title: 'v2' } as unknown as string, 20)).not.toThrow();
    expect(truncate(undefined as unknown as string, 20)).toBe('');
    expect(truncate(42 as unknown as string, 20)).toBe('42');
  });

  it('still truncates normally', () => {
    expect(truncate('short', 20)).toBe('short');
    expect(truncate('abcdefghij', 5)).toBe('abcd…');
  });
});
