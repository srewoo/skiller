import { describe, it, expect } from 'vitest';
import { cn, formatDate, slugify, truncate, estimateTokens, bytesToSize } from '../src/sidepanel/lib/utils';

describe('cn', () => {
  it('should merge class names', () => {
    expect(cn('foo', 'bar')).toBe('foo bar');
  });

  it('should deduplicate conflicting Tailwind classes', () => {
    expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500');
  });

  it('should ignore falsy values', () => {
    expect(cn('foo', false && 'bar', undefined, null, '')).toBe('foo');
  });

  it('should handle conditional objects', () => {
    expect(cn({ 'text-bold': true, 'text-italic': false })).toBe('text-bold');
  });
});

describe('formatDate', () => {
  it('should format ISO date string', () => {
    const result = formatDate('2024-03-15T00:00:00.000Z');
    expect(result).toMatch(/Mar/);
    expect(result).toMatch(/2024/);
  });
});

describe('slugify', () => {
  it('should lowercase and replace spaces with hyphens', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('should strip leading and trailing hyphens', () => {
    expect(slugify('  foo bar  ')).toBe('foo-bar');
  });

  it('should collapse multiple special chars into one hyphen', () => {
    expect(slugify('foo---bar')).toBe('foo-bar');
  });

  it('should remove non-alphanumeric chars', () => {
    expect(slugify('RE-11256: My Story!')).toBe('re-11256-my-story');
  });

  it('should handle empty string', () => {
    expect(slugify('')).toBe('');
  });
});

describe('truncate', () => {
  it('should return original string when within limit', () => {
    expect(truncate('hello', 10)).toBe('hello');
  });

  it('should truncate with ellipsis when over limit', () => {
    const result = truncate('hello world', 8);
    expect(result).toHaveLength(8);
    expect(result.endsWith('…')).toBe(true);
  });

  it('should truncate at exactly maxLen boundary', () => {
    expect(truncate('abc', 3)).toBe('abc');
    expect(truncate('abcd', 3)).toBe('ab…');
  });

  it('should handle empty string', () => {
    expect(truncate('', 5)).toBe('');
  });
});

describe('estimateTokens', () => {
  it('should return 0 for empty string', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('should estimate roughly 1 token per 4 chars', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('should round up', () => {
    expect(estimateTokens('abc')).toBe(1); // 3/4 = 0.75 → ceil = 1
  });

  it('should handle long text', () => {
    const text = 'a'.repeat(400);
    expect(estimateTokens(text)).toBe(100);
  });
});

describe('bytesToSize', () => {
  it('should return "0 B" for zero', () => {
    expect(bytesToSize(0)).toBe('0 B');
  });

  it('should format bytes', () => {
    expect(bytesToSize(512)).toBe('512.0 B');
  });

  it('should format kilobytes', () => {
    expect(bytesToSize(1024)).toBe('1.0 KB');
    expect(bytesToSize(2048)).toBe('2.0 KB');
  });

  it('should format megabytes', () => {
    expect(bytesToSize(1024 * 1024)).toBe('1.0 MB');
  });

  it('should show one decimal place', () => {
    expect(bytesToSize(1536)).toBe('1.5 KB');
  });
});
