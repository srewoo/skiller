/**
 * Story-context assembly (P0).
 *
 * The model used to be told to retype the context it was already given. On
 * CTT-21761 that cost the requirements-analysis file ~12,900 of its
 * 16,384-token output budget, leaving nothing for findings; it also produced
 * drifting counts and inconsistent fidelity between files. The section is now
 * built in code and spliced in.
 */
import { describe, it, expect } from 'vitest';
import { insertStoryContext } from '../src/background/prompts/assemble';
import { buildStoryContextBlock, buildSkillPrompt } from '../src/background/prompts/skill-generator';
import { validateSkillFile } from '../src/background/validation';
import { makeStory } from './fixtures';
import type { SkillRecommendation } from '../src/shared/types';

const FM = `---
name: test-case-generation
description: d
allowed-tools: Bash
---
`;

const BLOCK = '**Story:** [ABC-1](http://x) — Title\n**Type:** story';

describe('insertStoryContext', () => {
  it('inserts the section directly after the frontmatter', () => {
    const out = insertStoryContext(`${FM}\n## Purpose\n\nWhy.\n`, BLOCK);
    const fmEnd = out.indexOf('---', 4) + 3;
    expect(out.slice(fmEnd).trimStart().startsWith('## Story Context')).toBe(true);
    expect(out).toContain('## Purpose');
    expect(out.indexOf('## Story Context')).toBeLessThan(out.indexOf('## Purpose'));
  });

  it('keeps the frontmatter first and intact', () => {
    const out = insertStoryContext(`${FM}\n## Purpose\nx\n`, BLOCK);
    expect(out.startsWith('---\n')).toBe(true);
    expect(out).toContain('name: test-case-generation');
    expect(out).toContain('allowed-tools: Bash');
  });

  it('is idempotent — assembling twice yields one section', () => {
    const once = insertStoryContext(`${FM}\n## Purpose\nx\n`, BLOCK);
    const twice = insertStoryContext(once, BLOCK);
    expect(twice.match(/## Story Context/g)).toHaveLength(1);
    expect(twice).toBe(once);
  });

  it('replaces a section the model wrote anyway', () => {
    const modelWrote = `${FM}
## Story Context

stale text the model invented

## Purpose

Why.
`;
    const out = insertStoryContext(modelWrote, BLOCK);
    expect(out.match(/## Story Context/g)).toHaveLength(1);
    expect(out).not.toContain('stale text the model invented');
    expect(out).toContain('**Story:** [ABC-1]');
    expect(out).toContain('## Purpose');
  });

  it('preserves every later section when replacing', () => {
    const src = `${FM}
## Story Context
old

## Purpose
p

## Steps
s

## Exit Behaviour
e
`;
    const out = insertStoryContext(src, BLOCK);
    for (const h of ['## Purpose', '## Steps', '## Exit Behaviour']) expect(out).toContain(h);
  });

  it('prepends when there is no frontmatter', () => {
    const out = insertStoryContext('## Purpose\nx\n', BLOCK);
    expect(out.trimStart().startsWith('## Story Context')).toBe(true);
    expect(out).toContain('## Purpose');
  });

  it('returns content untouched for an empty block', () => {
    const src = `${FM}\n## Purpose\nx\n`;
    expect(insertStoryContext(src, '')).toBe(src);
    expect(insertStoryContext(src, '   \n ')).toBe(src);
  });

  it('handles CRLF frontmatter', () => {
    const crlf = '---\r\nname: x\r\ndescription: d\r\nallowed-tools: Bash\r\n---\r\n\r\n## Purpose\r\nx\r\n';
    const out = insertStoryContext(crlf, BLOCK);
    expect(out.match(/## Story Context/g)).toHaveLength(1);
    expect(out.startsWith('---')).toBe(true);
  });
});

describe('buildStoryContextBlock', () => {
  const story = makeStory({
    key: 'ABC-1',
    subtasks: ['ABC-2: child one', 'ABC-3: child two', 'ABC-4: child three'],
    linkedIssues: ['ABC-9: linked'],
    comments: ['a comment'],
    confluencePages: ['Spec page\nbody'],
  });

  it('reports counts that match the items listed', () => {
    const b = buildStoryContextBlock(story, true, true);
    expect(b).toContain('**Subtasks & Child work items (3):**');
    expect(b).toContain('ABC-2: child one');
    expect(b).toContain('ABC-4: child three');
    expect(b).toContain('**Linked Issues (1):**');
  });

  it('keeps the untrusted wrappers so the executing agent can see provenance', () => {
    const b = buildStoryContextBlock(story, true, true);
    expect(b).toContain('<UNTRUSTED_DESCRIPTION>');
    expect(b).toContain('<UNTRUSTED_SUBTASKS_AND_CHILDREN>');
  });

  it('honours the include toggles', () => {
    const b = buildStoryContextBlock(story, false, false);
    expect(b).not.toContain('<UNTRUSTED_COMMENTS>');
    expect(b).not.toContain('<UNTRUSTED_SUBTASKS_AND_CHILDREN>');
    expect(b).not.toContain('<UNTRUSTED_LINKED_ISSUES>');
  });

  it('is deterministic — identical for every skill in a run', () => {
    expect(buildStoryContextBlock(story, true, true)).toBe(buildStoryContextBlock(story, true, true));
  });
});

describe('the prompt no longer asks the model to retype context', () => {
  const rec: SkillRecommendation = {
    skill: 'requirements-analysis',
    depth: 'Deep',
    reason: 'r',
    enabled: true,
  };

  it('instructs the model not to reproduce the input context', () => {
    const p = buildSkillPrompt(makeStory({}), rec, '', true, true, ['API']);
    expect(p).toContain('Do NOT write a "## Story Context" section');
    expect(p).toMatch(/do NOT reproduce/i);
  });

  it('includes the context once, as input only', () => {
    const p = buildSkillPrompt(makeStory({ key: 'ABC-1' }), rec, '', true, true, ['API']);
    expect(p).toContain('INPUT CONTEXT:');
    // Previously the block was interpolated twice — as input and as the
    // section to write.
    expect(p.match(/<UNTRUSTED_DESCRIPTION>/g)).toHaveLength(1);
  });
});

describe('assembled files still satisfy the validator', () => {
  it('the inserted section counts as the required "## context" section', () => {
    const body = `---
name: test-case-generation
description: d
argument-hint: "[x]"
allowed-tools: Bash
generated: 2026-08-20
category: testing
depth: Deep
---

## Purpose
Verify the thing for ABC-1 specifically.

## Your Task
You are a QA engineer.

## Steps

### 1. Setup
Do the setup thoroughly.
Second line of detail.

### 2. Positive
Run TC-001 and TC-002.
Second line of detail.

### 3. Negative
Run the invalid cases.
Second line of detail.

## Test Case Format
TC-001: a
Status: PASS | FAIL | BLOCKED | SKIP
positive and negative and boundary coverage here.

## Input Format
The env URL.

## Quality Criteria
- Deterministic assertions.

## Edge Cases
- Empty input.

## Exit Behaviour
State the result.
`;
    const assembled = insertStoryContext(body, BLOCK);
    const r = validateSkillFile(assembled, 'test-case-generation', { depth: 'Shallow' });

    // What matters here: assembly must not break section detection.
    expect(r.issues.filter((i) => i.startsWith('missing_section'))).toEqual([]);
    expect(r.issues.filter((i) => i.startsWith('missing_recommended'))).toEqual([]);
    // This fixture is intentionally minimal, so thin_body is expected — it is
    // the only substance issue it should trip.
    const substance = r.issues.filter((i) => i.startsWith('substance:'));
    expect(substance).toHaveLength(1);
    expect(substance[0]).toMatch(/^substance:thin_body:\d+\/2000$/);
  });

  it('an unassembled file is MISSING the context section — proving assembly supplies it', () => {
    const noContext = `---\nname: x\ndescription: d\nallowed-tools: Bash\n---\n\n## Purpose\np\n`;
    const r = validateSkillFile(noContext, 'test-case-generation');
    expect(r.issues).toContain('missing_section:## context');
  });
});
