/**
 * P1 (validator measures substance), P3 (documented contracts count as
 * testable), P4 (bundle manifest).
 */
import { describe, it, expect } from 'vitest';
import { validateSkillFile } from '../src/background/validation';
import { hasDocumentedContracts, buildPlannerPrompt } from '../src/background/prompts/planner';
import { buildZipManifest, countCases, analysisChars } from '../src/shared/zip-manifest';
import { makeStory } from './fixtures';
import type { GeneratedSkillFile } from '../src/shared/types';

// ─── P1: substance ──────────────────────────────────────────────────────────

/** A structurally perfect file whose findings section contains no findings. */
function proceduralFile(extra = ''): string {
  return `---
name: requirements-analysis
description: d
argument-hint: "[x]"
allowed-tools: Read
generated: 2026-08-20
category: requirements
depth: Deep
---

## Purpose
Audit the acceptance criteria for this story before test design begins.

## Story Context
**Story:** [ABC-1](http://x) — T

## Your Task
You are a requirements analyst. Audit the criteria.

## Steps

### 1. Enumerate
Read each criterion and restate it.
More detail here so the step is not shallow.

### 2. Assess
Decide whether each is testable.
More detail here so the step is not shallow.

### 3. Report
Write the verdict.
More detail here so the step is not shallow.

## Input Format
The Jira URL.

## Output Format
A verdict: READY or NOT READY, with Blocker/Major/Minor severities and questions.

## Quality Criteria
- Quote the wording. "exact quote" required.

## Edge Cases
- Criteria that contradict a comment.

## Exit Behaviour
State READY or NOT READY.
${extra}`;
}

describe('P1 — a findings file with no findings fails', () => {
  it('penalises heavily enough to fall below the repair threshold', () => {
    const r = validateSkillFile(proceduralFile(), 'requirements-analysis', { depth: 'Deep' });
    expect(r.issues).toContain('substance:no_findings');
    expect(r.score).toBeLessThan(7);
    expect(r.warnings.join(' ')).toMatch(/no findings at all/i);
  });

  it('accepts a file that actually contains findings', () => {
    const findings = Array.from(
      { length: 8 },
      (_, i) =>
        `\nREQ-${String(i + 1).padStart(3, '0')}: Finding ${i + 1}\nType: Gap\nSeverity: Major\n`
        + `Refers to: "some quoted wording"\nQuestion: what is the value? — owner: PM\n`
    ).join('');
    const r = validateSkillFile(proceduralFile(findings), 'requirements-analysis', { depth: 'Deep' });
    expect(r.issues.filter((i) => i.startsWith('substance:no_findings'))).toHaveLength(0);
  });

  it('flags too few findings for the depth', () => {
    const two = '\nREQ-001: a\nSeverity: Major\n\nREQ-002: b\nSeverity: Minor\n';
    const r = validateSkillFile(proceduralFile(two), 'requirements-analysis', { depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:too_few_findings'))).toBe(true);
  });

  it('scales the requirement with depth', () => {
    const four = Array.from({ length: 4 }, (_, i) => `\nREQ-00${i + 1}: f\nSeverity: Major\n`).join('');
    const shallow = validateSkillFile(proceduralFile(four), 'requirements-analysis', { depth: 'Shallow' });
    const deep = validateSkillFile(proceduralFile(four), 'requirements-analysis', { depth: 'Deep' });
    expect(shallow.issues.some((i) => i.startsWith('substance:too_few_findings'))).toBe(false);
    expect(deep.issues.some((i) => i.startsWith('substance:too_few_findings'))).toBe(true);
  });

  it('applies to risk-analysis too', () => {
    const r = validateSkillFile(
      proceduralFile().replace('requirements-analysis', 'risk-analysis').replace('category: requirements', 'category: analysis'),
      'risk-analysis',
      { depth: 'Deep' }
    );
    expect(r.issues).toContain('substance:no_findings');
  });

  it('does not apply to case-based skills', () => {
    const r = validateSkillFile(proceduralFile(), 'test-case-generation', { depth: 'Deep' });
    expect(r.issues).not.toContain('substance:no_findings');
  });
});

describe('P1 — thin body', () => {
  it('flags a file that is mostly story context', () => {
    const bigContext = 'ctx line\n'.repeat(3_000);
    const file = proceduralFile().replace('**Story:** [ABC-1](http://x) — T', bigContext);
    const r = validateSkillFile(file, 'test-case-generation', { depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:thin_body'))).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/excluding story context/i);
  });

  it('measures the body, not the total size — a big context does not rescue a thin file', () => {
    const thin = proceduralFile();
    const withHugeContext = thin.replace(
      '**Story:** [ABC-1](http://x) — T',
      'ctx\n'.repeat(5_000)
    );
    const a = validateSkillFile(thin, 'test-case-generation', { depth: 'Deep' });
    const b = validateSkillFile(withHugeContext, 'test-case-generation', { depth: 'Deep' });
    expect(a.issues.some((i) => i.startsWith('substance:thin_body'))).toBe(true);
    expect(b.issues.some((i) => i.startsWith('substance:thin_body'))).toBe(true);
  });
});

describe('P1 — groundedness', () => {
  const context = [
    'CallNotProcessed LanguageNotSupported TranscriptionTooLong TranscriptionEmpty',
    'InternalServerError getQuickInsightsList getQuickInsight meeting_id tenant_id insight_id',
    'QuickInsightState VersionedInsightConfig MeetingInsights TenantInsightConfig',
  ].join('\n');

  it('flags a file that reuses none of the story identifiers', () => {
    const generic = proceduralFile('\nREQ-001..008 placeholder\n' + 'Generic prose about testing.\n'.repeat(200));
    const r = validateSkillFile(generic, 'test-case-generation', { context, depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:ungrounded'))).toBe(true);
  });

  it('does not flag a file that uses the identifiers', () => {
    const grounded = proceduralFile(
      '\n' + context + '\n' + 'Detailed grounded analysis referencing the above.\n'.repeat(200)
    );
    const r = validateSkillFile(grounded, 'test-case-generation', { context, depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:ungrounded'))).toBe(false);
  });

  it('echoing the context does NOT satisfy groundedness', () => {
    // The identifiers appear only inside the Story Context section.
    const echoed = proceduralFile('\nGeneric prose.\n'.repeat(300))
      .replace('**Story:** [ABC-1](http://x) — T', context);
    const r = validateSkillFile(echoed, 'test-case-generation', { context, depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:ungrounded'))).toBe(true);
  });

  it('is skipped when the context has too few identifiers to judge', () => {
    const r = validateSkillFile(proceduralFile(), 'test-case-generation', { context: 'a b c', depth: 'Deep' });
    expect(r.issues.some((i) => i.startsWith('substance:ungrounded'))).toBe(false);
  });

  it('is skipped entirely when no context is supplied', () => {
    const r = validateSkillFile(proceduralFile(), 'test-case-generation', { depth: 'Deep' });
    expect(r.issues.some((i) => i.includes('grounded'))).toBe(false);
  });
});

// ─── P3: documented contracts ───────────────────────────────────────────────

describe('P3 — documented contracts count as testable', () => {
  it('detects GraphQL operations plus a code table', () => {
    const story = makeStory({
      description: 'Create a GraphQL query getQuickInsightsList(meetingId).',
      subtasks: ['CTT-1: State Codes:\n0: Success\n1: InProgress'],
    });
    expect(hasDocumentedContracts(story)).toBe(true);
  });

  it('detects REST paths in child tickets', () => {
    const story = makeStory({
      description: 'x',
      subtasks: ['CTT-2: GET /v1/${tenantId}/insights', 'CTT-3: response schema for insight content'],
    });
    expect(hasDocumentedContracts(story)).toBe(true);
  });

  it('detects queue topics with apollo', () => {
    const story = makeStory({
      description: 'Setup Kafka topics for messaging. Apollo server resolves the query.',
      acceptanceCriteria: '',
    });
    expect(hasDocumentedContracts(story)).toBe(true);
  });

  it('is not tripped by prose that merely mentions an API', () => {
    const story = makeStory({
      description: 'The user clicks save and the API stores the name.',
      acceptanceCriteria: 'It should be fast.',
      subtasks: [],
      confluencePages: [],
    });
    expect(hasDocumentedContracts(story)).toBe(false);
  });

  it('needs two distinct signals, not one', () => {
    const story = makeStory({
      description: 'We use graphql here.',
      acceptanceCriteria: '',
      subtasks: [],
      confluencePages: [],
    });
    expect(hasDocumentedContracts(story)).toBe(false);
  });

  it('returns false for an empty story', () => {
    expect(hasDocumentedContracts(makeStory({ description: '', acceptanceCriteria: '', subtasks: [], confluencePages: [] }))).toBe(false);
  });

  it('tells the planner it may recommend contract and integration skills', () => {
    const story = makeStory({
      description: 'GraphQL query getQuickInsight(meetingId, insightId). Error Codes:\n0: LlmFailure',
    });
    const p = buildPlannerPrompt(story);
    expect(p).toContain('DOCUMENTED CONTRACTS PRESENT');
    expect(p).toContain('api-contract-testing');
  });

  it('still withholds code-review and regression-testing without a diff', () => {
    const story = makeStory({
      description: 'GraphQL query getQuickInsight(meetingId). State Codes:\n0: Success',
    });
    const p = buildPlannerPrompt(story);
    expect(p).toMatch(/do NOT recommend "code-review" or\s*"regression-testing"/);
    expect(p).toContain('ALWAYS require an actual diff');
  });

  it('omits the section when a real diff is present', () => {
    const story = makeStory({
      description: 'GraphQL query getQuickInsight. State Codes:\n0: Success',
      codeContext: { diff: 'diff --git a/x b/x', changedFiles: [{ path: 'x', status: 'modified', additions: 1, deletions: 0 }] },
    });
    expect(buildPlannerPrompt(story)).not.toContain('DOCUMENTED CONTRACTS PRESENT');
  });
});

// ─── P4: manifest ───────────────────────────────────────────────────────────

describe('P4 — bundle manifest', () => {
  function file(over: Partial<GeneratedSkillFile> = {}): GeneratedSkillFile {
    return {
      type: 'test-case-generation',
      filename: 'abc-1-test-case-generation.skill.md',
      content: '## Story Context\nctx\n\n## Steps\nTC-001: a\nTC-002: b\n' + 'x'.repeat(9_000),
      status: 'done',
      qualityScore: 9,
      ...over,
    };
  }

  it('counts distinct case ids', () => {
    expect(countCases('TC-001: a\nTC-002: b\nTC-002: dup\nNT-001: c')).toBe(3);
    expect(countCases('no ids here')).toBe(0);
  });

  it('measures analysis excluding the context section', () => {
    const withCtx = '## Story Context\n' + 'c'.repeat(5_000) + '\n\n## Steps\nshort';
    expect(analysisChars(withCtx)).toBeLessThan(200);
  });

  it('lists every file with cases, analysis size and score', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file()], '2026-08-20');
    expect(md).toContain('# QA skill files — ABC-1');
    expect(md).toContain('`abc-1-test-case-generation.skill.md`');
    expect(md).toContain('9/10');
    expect(md).toContain('| Skill | File | Cases | Analysis | Quality |');
  });

  it('calls out thin files in a scepticism section', () => {
    const thin = file({ filename: 'thin.skill.md', content: '## Steps\nnothing much', qualityScore: 5 });
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [thin], '2026-08-20');
    expect(md).toContain('Read these with scepticism');
    expect(md).toContain('thin.skill.md');
    expect(md).toContain('no numbered cases or findings');
  });

  it('omits the scepticism section when every file is substantial', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file()], '2026-08-20');
    expect(md).not.toContain('Read these with scepticism');
  });

  it('flags a sub-threshold quality score', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file({ qualityScore: 4 })], '2026-08-20');
    expect(md).toContain('4/10 ⚠️');
  });

  it('states that files remain self-contained', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file()], '2026-08-20');
    expect(md).toMatch(/self-contained/i);
  });

  it('warns that documented values may lag the implementation', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file()], '2026-08-20');
    expect(md).toMatch(/may lag the\s*implementation/);
  });

  it('totals the cases across files', () => {
    const md = buildZipManifest(makeStory({ key: 'ABC-1' }), [file(), file({ filename: 'b.md' })], '2026-08-20');
    expect(md).toContain('Total cases/findings: 4');
  });
});
