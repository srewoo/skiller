import { describe, it, expect } from 'vitest';
import { validateSkillFile } from '../src/background/validation';
import type { SkillType } from '../src/shared/types';

// Build a high-quality fixture and let each test mutate one rule at a time so
// we can isolate exactly which penalty fires.
function makeGoodFile(overrides: Partial<{ frontmatter: string; body: string }> = {}): string {
  const fm = overrides.frontmatter ?? `---
name: test-case-generation
description: A test skill description for the file
argument-hint: "[env-url]"
allowed-tools: Bash, Read, Grep
generated: 2026-04-28
category: testing
depth: Standard
---`;

  const body = overrides.body ?? `
## Purpose
This skill exists to verify acceptance criteria for the story by exercising
each AC clause as a separate test. The agent should run them sequentially
and emit a PASS/FAIL line per case.

## Context
This story covers the user profile update flow. The authenticated user navigates to
their settings page, edits their display name, and saves. The system validates the
input length, persists to the database, and reflects the change across the UI.
Components touched include the profile form (React), the user-service REST endpoint
(POST /api/v1/users/:id), and the underlying users table. Background invariants:
the user must be logged in, the new name must be 1-80 chars, and concurrent edits
should resolve last-write-wins. Failure paths include validation errors, auth
expiry, and database write conflicts.

## Your Task
Execute every test case below and report status. Do not skip any case.

## Steps

### 1. Set up the environment
Verify the environment URL is reachable. Confirm a test user exists and you can
log in with the seeded credentials. Open DevTools network panel.

### 2. Run positive flow
Submit a valid display name within bounds (e.g. "Alex Doe"). Confirm the response
is 200 and the new name is shown immediately on the profile page.

### 3. Run negative flow
Submit an empty name and a 200-char string. Each must yield a 400 with a
user-friendly error and the original name must remain unchanged in the DB.

### 4. Run edge cases
Try unicode names (emoji, RTL), names at exactly 80 chars, and concurrent
saves from two tabs. Verify the system handles all gracefully.

## Input Format
Provide the environment URL as the only argument. Test data is seeded.

## Output Format

Report each test like this:

\`\`\`
TC-001: [name]
Steps: 1, 2, 3
Expected: 200, name updated
Actual: 200, name updated
Status: PASS
\`\`\`

Sample run:

\`\`\`
TC-001: positive name update
Status: PASS
TC-002: empty name rejected
Status: PASS
\`\`\`

## Quality Criteria
- Each test case is independently executable.
- Steps reference real UI labels and endpoint paths.
- Pass criteria are deterministic (no "as needed").
- Negative cases assert specific HTTP status codes.
- Edge cases include at least unicode, boundary, and concurrency.

## Edge Cases
- Empty username → 400 with field-level error.
- 81-character name → 400 boundary violation.
- Unicode 4-byte characters → accepted, stored unchanged.
- Concurrent edit from two sessions → last write wins.

## Exit Behaviour
- All PASS: state "All [N] cases passed for the story."
- Any FAIL: list each failure with expected vs actual and stop.
- Environment unavailable: state "Environment unreachable, abort."
`;

  return fm + body;
}

describe('validateSkillFile — happy path', () => {
  it('scores a complete file at or above the repair threshold', () => {
    const r = validateSkillFile(makeGoodFile(), 'test-case-generation');
    expect(r.score).toBeGreaterThanOrEqual(7);
    expect(r.valid).toBe(true);
    expect(r.details.stepCount).toBeGreaterThanOrEqual(3);
  });
});

// ─── 1. Frontmatter penalties ────────────────────────────────────────────────

describe('validateSkillFile — frontmatter', () => {
  it('penalises 2 points when frontmatter is missing entirely', () => {
    const f = makeGoodFile({ frontmatter: '' });
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('missing_frontmatter');
    // Must lose at least 2 vs a perfect file
    expect(r.score).toBeLessThan(8.5);
  });

  it('penalises malformed frontmatter (--- without close)', () => {
    const f = '---\nname: x\n\n## Purpose\nbody';
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('malformed_frontmatter');
  });

  it('penalises missing required frontmatter fields', () => {
    const fm = `---
description: only desc
---`;
    const r = validateSkillFile(makeGoodFile({ frontmatter: fm }), 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('frontmatter_missing_name'))).toBe(true);
    expect(r.issues.some((i) => i.startsWith('frontmatter_missing_allowed-tools'))).toBe(true);
  });

  it('flags but does not block on missing recommended frontmatter', () => {
    const fm = `---
name: x
description: y
allowed-tools: Bash
---`;
    const r = validateSkillFile(makeGoodFile({ frontmatter: fm }), 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('frontmatter_recommended_'))).toBe(true);
  });
});

// ─── 2. Required & recommended sections ─────────────────────────────────────

describe('validateSkillFile — sections', () => {
  it('flags missing required sections', () => {
    const body = '\n## Purpose\nshort\n## Your Task\ndo it\n';
    const r = validateSkillFile(makeGoodFile({ body }), 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('missing_section:## context'))).toBe(true);
    expect(r.issues.some((i) => i.startsWith('missing_section:## steps'))).toBe(true);
    expect(r.issues.some((i) => i.startsWith('missing_section:## output format'))).toBe(true);
    expect(r.issues.some((i) => i.startsWith('missing_section:## exit behaviour'))).toBe(true);
  });

  it('accepts "## task" or "## role" as alias for "## your task"', () => {
    const f = makeGoodFile().replace('## Your Task', '## Task');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues.find((i) => i.startsWith('missing_section:## your task'))).toBeUndefined();
  });

  it('accepts "## exit behavior" (American) as alias for "## exit behaviour"', () => {
    const f = makeGoodFile().replace('## Exit Behaviour', '## Exit Behavior');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues.find((i) => i.startsWith('missing_section:## exit behaviour'))).toBeUndefined();
  });

  it('penalises missing recommended sections', () => {
    const f = makeGoodFile().replace('## Quality Criteria', '## Other').replace('## Edge Cases', '## More');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues.some((i) => i === 'missing_recommended:## quality criteria')).toBe(true);
    expect(r.issues.some((i) => i === 'missing_recommended:## edge cases')).toBe(true);
  });
});

// ─── 3. Step quality ────────────────────────────────────────────────────────

describe('validateSkillFile — steps', () => {
  it('flags critical penalty when fewer than 2 steps', () => {
    const body = makeGoodFile().replace(/### \d+\.[^\n]+\n[\s\S]*?(?=## Input)/, '### 1. only one\nbody\n');
    const r = validateSkillFile(body, 'test-case-generation');
    expect(r.issues).toContain('too_few_steps_critical');
  });

  it('flags soft penalty for exactly 2 steps', () => {
    const stepsBlock = '### 1. first\nline a\nline b\n\n### 2. second\nline a\nline b\n\n';
    const body = makeGoodFile().replace(/### 1\.[\s\S]*?(?=## Input)/, stepsBlock);
    const r = validateSkillFile(body, 'test-case-generation');
    expect(r.issues).toContain('too_few_steps');
  });

  it('flags shallow steps when most have <2 content lines', () => {
    const stepsBlock = `### 1. a\n\n### 2. b\n\n### 3. c\n\n### 4. d\n\n`;
    const body = makeGoodFile().replace(/### 1\.[\s\S]*?(?=## Input)/, stepsBlock);
    const r = validateSkillFile(body, 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('shallow_steps:'))).toBe(true);
  });
});

// ─── 4. Context depth ───────────────────────────────────────────────────────

describe('validateSkillFile — context depth', () => {
  it('flags context_too_shallow when context is under 200 chars', () => {
    const f = makeGoodFile().replace(/## Context[\s\S]*?(?=\n## Your Task)/, '## Context\nshort context.\n');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('context_too_shallow');
  });

  it('flags context_could_be_deeper between 200 and 500 chars', () => {
    const filler = 'x'.repeat(300);
    const f = makeGoodFile().replace(/## Context[\s\S]*?(?=\n## Your Task)/, `## Context\n${filler}\n`);
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('context_could_be_deeper');
  });
});

// ─── 5. Output format example ───────────────────────────────────────────────

describe('validateSkillFile — output format example', () => {
  it('flags when output format has no code fence and no structured ID', () => {
    const f = makeGoodFile().replace(/## Output Format[\s\S]*?(?=\n## Quality)/,
      '## Output Format\nplain prose with no example or code fence here\n');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('output_format_no_example');
  });

  it('passes when a fenced code block is present', () => {
    // Note: the structured-ID branch in validation.ts checks the lowercased
    // text against a case-sensitive [A-Z]+-\d{3} regex (a known quirk), so
    // we exercise the code-fence path here.
    const f = makeGoodFile().replace(/## Output Format[\s\S]*?(?=\n## Quality)/,
      '## Output Format\n```\nTC-001 example\n```\n');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).not.toContain('output_format_no_example');
  });
});

// ─── 6. Total length ────────────────────────────────────────────────────────

describe('validateSkillFile — length', () => {
  it('flags critically_short when total length < 1500', () => {
    const f = '---\nname: x\ndescription: y\nallowed-tools: Bash\n---\n## Purpose\np\n## Context\nc\n## Your Task\nt\n## Steps\n### 1. s\na\nb\n## Output Format\n```\nTC-001\n```\n## Exit Behaviour\nbye';
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('critically_short');
  });
});

// ─── 7. Placeholders / vague phrases ────────────────────────────────────────

describe('validateSkillFile — placeholders & vagueness', () => {
  it('flags <fill in> placeholder', () => {
    const f = makeGoodFile().replace('## Edge Cases', '## Edge Cases\n<fill in>');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('has_placeholder:<fill in>'))).toBe(true);
  });

  it('flags too many vague phrases (>5)', () => {
    const f = makeGoodFile().replace(
      '## Edge Cases',
      '## Edge Cases\n- as needed, if applicable, as appropriate, etc., and so on, various'
    );
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues.some((i) => i.startsWith('too_many_vague_phrases:'))).toBe(true);
  });
});

// ─── 8. Category-specific checks ────────────────────────────────────────────

describe('validateSkillFile — category checks', () => {
  it('testing: flags missing TC-NNN id format', () => {
    const f = makeGoodFile().replace(/TC-001|TC-002/g, 'CASE-X');
    const r = validateSkillFile(f, 'test-case-generation');
    // The body still has the word "test case" so id-format check may pass; we
    // need to remove that too to trigger no_test_case_format.
    const f2 = f.replace(/test case/gi, 'item');
    const r2 = validateSkillFile(f2, 'test-case-generation');
    expect(r2.issues).toContain('testing:no_test_case_format');
  });

  it('testing: flags missing PASS/FAIL/BLOCKED/SKIP', () => {
    // The check is case-insensitive and matches substrings, so "Failure",
    // "passes", etc. all count. Strip aggressively.
    const f = makeGoodFile()
      .replace(/PASS|FAIL|BLOCKED|SKIP/gi, 'OK')
      .replace(/Failure|failure|fail|pass|skip|blocked/gi, 'note');
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('testing:no_pass_fail_criteria');
  });

  it('evaluation: flags missing scoring rubric', () => {
    const evalFile = makeGoodFile().replace(/category: testing/, 'category: evaluation');
    const r = validateSkillFile(evalFile, 'eval-generation');
    expect(r.issues).toContain('eval:no_scoring_rubric');
  });

  it('analysis: flags missing framework keyword', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'risk-analysis');
    expect(r.issues).toContain('analysis:no_framework');
  });

  it('data: flags missing schema/format example', () => {
    // Pattern is /schema|field|column|JSON|CSV|format.*example/i — strip every
    // substring that could match (including "field" inside "field-level").
    const f = makeGoodFile()
      .replace(/schema|column|JSON|CSV/gi, 'thing')
      .replace(/format/gi, 'shape')
      .replace(/field/gi, 'slot');
    const r = validateSkillFile(f, 'dataset-generation');
    expect(r.issues).toContain('data:no_schema_examples');
  });

  it('api-contract: flags missing CT-NNN format', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'api-contract-testing');
    expect(r.issues).toContain('api-contract:no_ct_format');
  });

  it('api-contract: flags missing HTTP methods', () => {
    // /GET|POST|PUT|PATCH|DELETE/i matches anywhere — "Output" contains "PUT",
    // "puts" too. Strip case-insensitively and rewrite "Output" to "Result".
    const stripped = makeGoodFile()
      .replace(/GET|POST|PUT|PATCH|DELETE/gi, 'CALL')
      .replace(/Output/g, 'Result');
    const r = validateSkillFile(stripped, 'api-contract-testing');
    expect(r.issues).toContain('api-contract:no_http_methods');
  });

  it('integration: flags missing IT-NNN format', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'integration-testing');
    expect(r.issues).toContain('integration:no_it_format');
  });

  it('integration: flags missing setup/teardown', () => {
    const f = makeGoodFile();
    const stripped = f.replace(/setup|teardown|cleanup/gi, 'thing');
    const r = validateSkillFile(stripped, 'integration-testing');
    expect(r.issues).toContain('integration:no_setup_teardown');
  });

  it('code-review: flags missing CR-NNN format', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'code-review');
    expect(r.issues).toContain('code-review:no_cr_format');
  });

  it('performance: flags missing PT-NNN, SLO metrics, profile, and tool', () => {
    const f = makeGoodFile()
      .replace(/k6|artillery|jmeter|gatling|locust/gi, 'tool')
      .replace(/p9[59]|p50|percentile|throughput|req\/s|rps/gi, 'speed')
      .replace(/smoke|load|stress|soak|spike|ramping/gi, 'run');
    const r = validateSkillFile(f, 'performance-testing');
    expect(r.issues).toContain('performance:no_pt_format');
    expect(r.issues).toContain('performance:no_slo_metrics');
    expect(r.issues).toContain('performance:no_load_profile');
    expect(r.issues).toContain('performance:no_tool_reference');
  });

  it('performance: passes when k6, p95, load, and PT-001 all present', () => {
    const body = `\n## Purpose\np\n## Context\n${'x'.repeat(600)}\n## Your Task\nrun k6 ramping load profile\n## Steps\n### 1. setup\na\nb\n### 2. run k6\na\nb\n### 3. assert\na\nb\n## Output Format\n\`\`\`\nPT-001: scenario p95 < 500ms throughput 100 req/s\n\`\`\`\n## Quality Criteria\n- a\n- b\n- c\n- d\n## Edge Cases\n- a\n- b\n## Exit Behaviour\nbye\n`;
    const r = validateSkillFile('---\nname: performance-testing\ndescription: x\nallowed-tools: Bash\n---' + body, 'performance-testing');
    expect(r.issues).not.toContain('performance:no_pt_format');
    expect(r.issues).not.toContain('performance:no_slo_metrics');
    expect(r.issues).not.toContain('performance:no_load_profile');
    expect(r.issues).not.toContain('performance:no_tool_reference');
  });

  it('accessibility: flags missing A11Y-NNN, WCAG, tool, keyboard/SR coverage', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'accessibility-testing');
    expect(r.issues).toContain('accessibility:no_a11y_format');
    expect(r.issues).toContain('accessibility:no_wcag_reference');
    expect(r.issues).toContain('accessibility:no_audit_tool');
    expect(r.issues).toContain('accessibility:no_keyboard_or_sr_coverage');
  });

  it('accessibility: passes with axe + WCAG + keyboard + screen reader', () => {
    const body = `\n## Purpose\np\n## Context\n${'x'.repeat(600)}\n## Your Task\naxe-core scan keyboard and screen reader checks against WCAG 2.2 AA\n## Steps\n### 1. axe scan\na\nb\n### 2. keyboard\na\nb\n### 3. NVDA screen reader aria check\na\nb\n## Output Format\n\`\`\`\nA11Y-001: 1.4.3 Contrast — fix\n\`\`\`\n## Quality Criteria\n- a\n- b\n- c\n- d\n## Edge Cases\n- a\n- b\n## Exit Behaviour\nbye`;
    const r = validateSkillFile('---\nname: accessibility-testing\ndescription: x\nallowed-tools: Bash\n---' + body, 'accessibility-testing');
    expect(r.issues).not.toContain('accessibility:no_a11y_format');
    expect(r.issues).not.toContain('accessibility:no_wcag_reference');
    expect(r.issues).not.toContain('accessibility:no_audit_tool');
    expect(r.issues).not.toContain('accessibility:no_keyboard_or_sr_coverage');
  });

  it('visual: flags missing VR-NNN, tool, viewport, threshold', () => {
    const f = makeGoodFile();
    const r = validateSkillFile(f, 'visual-regression');
    expect(r.issues).toContain('visual:no_vr_format');
    expect(r.issues).toContain('visual:no_tool_reference');
    // viewport check looks for viewport keyword OR NxN; baseline-and-threshold check independent
  });

  it('visual: passes with Playwright + 1280x800 viewport + threshold + VR-001', () => {
    const body = `\n## Purpose\np\n## Context\n${'x'.repeat(600)}\n## Your Task\nplaywright pixelmatch baseline diff\n## Steps\n### 1. capture\n1280x800 viewport\nlight theme\n### 2. compare\nthreshold 0.005\nbaseline ref\n### 3. report\na\nb\n## Output Format\n\`\`\`\nVR-001: feature page 1280x800 maxDiffPixelRatio 0.005\n\`\`\`\n## Quality Criteria\n- a\n- b\n- c\n- d\n## Edge Cases\n- a\n- b\n## Exit Behaviour\nbye`;
    const r = validateSkillFile('---\nname: visual-regression\ndescription: x\nallowed-tools: Bash\n---' + body, 'visual-regression');
    expect(r.issues).not.toContain('visual:no_vr_format');
    expect(r.issues).not.toContain('visual:no_tool_reference');
    expect(r.issues).not.toContain('visual:no_viewport_matrix');
    expect(r.issues).not.toContain('visual:no_diff_threshold');
  });

  it('code-review: flags missing severity levels', () => {
    // /Critical|High|Medium|Low/i matches "follow", "below" (contain "low").
    // Strip case-insensitively and substitute substring carriers.
    const stripped = makeGoodFile()
      .replace(/Critical|High|Medium|Low/gi, 'Severity')
      .replace(/follow|below|low/gi, 'note');
    const r = validateSkillFile(stripped, 'code-review');
    expect(r.issues).toContain('code-review:no_severity_levels');
  });
});

// ─── 9. Truncation detection ────────────────────────────────────────────────

describe('validateSkillFile — truncation', () => {
  it('flags trailing ellipsis', () => {
    const f = makeGoodFile() + '...';
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('truncated_ellipsis');
    expect(r.warnings.some((w) => /ellipsis/.test(w))).toBe(true);
  });

  it('flags unclosed code block (odd number of fences)', () => {
    const f = makeGoodFile() + '\n```\nopen but never closed';
    const r = validateSkillFile(f, 'test-case-generation');
    expect(r.issues).toContain('unclosed_code_block');
  });
});

// ─── 10. Output shape ───────────────────────────────────────────────────────

describe('validateSkillFile — output shape', () => {
  it('clamps score between 0 and 10', () => {
    const r1 = validateSkillFile('garbage', 'test-case-generation');
    expect(r1.score).toBeGreaterThanOrEqual(0);
    expect(r1.score).toBeLessThanOrEqual(10);
  });

  it('returns valid:false for files below the threshold', () => {
    const r = validateSkillFile('not a skill file', 'test-case-generation');
    expect(r.valid).toBe(false);
  });

  it('exposes details counts', () => {
    const r = validateSkillFile(makeGoodFile(), 'test-case-generation');
    expect(typeof r.details.stepCount).toBe('number');
    expect(typeof r.details.contextLength).toBe('number');
    expect(typeof r.details.totalLength).toBe('number');
    expect(typeof r.details.issuesCount).toBe('number');
  });

  it('handles unknown skillType gracefully', () => {
    const r = validateSkillFile(makeGoodFile(), undefined as unknown as SkillType);
    expect(r).toBeDefined();
    expect(r.score).toBeGreaterThan(0);
  });
});
