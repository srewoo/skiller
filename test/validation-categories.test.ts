/**
 * Category-specific validator checks for the three skill categories that
 * previously had no meaningful coverage:
 *
 *   - `other`    (test-plan)          — had NO checker at all
 *   - `analysis` (risk-analysis)      — one 0.3 keyword check
 *   - `data`     (dataset-generation) — one 0.3 keyword check
 *
 * Peer categories carry 3–4 checks worth up to 1.6, so a weak file in these
 * three could score 10/10 while a comparably weak performance or a11y file
 * was correctly penalised.
 *
 * The final describe block is the anti-drift guard: it asserts the generation
 * template can actually satisfy each checker, so tightening the validator can
 * never again silently outrun what the prompt asks the model to produce.
 */
import { describe, it, expect } from 'vitest';
import { _categoryCheckForTests } from '../src/background/validation';
import { buildSkillPrompt } from '../src/background/prompts/skill-generator';
import { makeStory } from './fixtures';
import { SKILL_CATEGORY } from '../src/shared/constants';
import type { SkillType, SkillRecommendation } from '../src/shared/types';

function check(skill: SkillType, content: string) {
  return _categoryCheckForTests(skill, content);
}

// ─── test-plan (`other`) ─────────────────────────────────────────────────────

const GOOD_TEST_PLAN = `
## Scope
In scope: the transcript-processed event and the LLM dispatch.
Out of scope: admin insight CRUD, multi-language transcripts.

## Coverage Matrix
| Acceptance criterion | Verified by |
| AC1 site-level flag | TC-001, TC-002 |

## Entry / Exit Criteria
Entry criteria: build deployed to staging, seed data loaded, LLM stub reachable.
Exit criteria: 100% of AC cases executed, zero open Critical or High defects.

## Environment Requirements
Environment: https://staging.example.com. Test accounts per site. LLM stub required.
`;

describe('category checks — test-plan (other)', () => {
  it('passes a complete plan with no penalty', () => {
    const r = check('test-plan', GOOD_TEST_PLAN);
    expect(r.issues).toEqual([]);
    expect(r.penalty).toBe(0);
  });

  it('flags a plan with no entry/exit criteria', () => {
    const r = check('test-plan', GOOD_TEST_PLAN.replace(/Entry criteria|Exit criteria|Entry \/ Exit Criteria/g, 'Notes'));
    expect(r.issues).toContain('test-plan:no_entry_exit_criteria');
  });

  it('flags a plan that never states what is out of scope', () => {
    const r = check('test-plan', GOOD_TEST_PLAN.replace(/Out of scope/g, 'Also'));
    expect(r.issues).toContain('test-plan:no_scope_boundaries');
  });

  it('flags a plan with no AC-to-test mapping', () => {
    const r = check('test-plan', GOOD_TEST_PLAN.replace(/Coverage Matrix/g, 'Notes').replace(/Acceptance criterion/g, 'Item'));
    expect(r.issues).toContain('test-plan:no_coverage_matrix');
  });

  it('flags a plan with no environment requirements', () => {
    const r = check('test-plan', GOOD_TEST_PLAN.replace(/[Ee]nvironment|Test accounts|seed data|stub/g, 'x'));
    expect(r.issues).toContain('test-plan:no_environment_requirements');
  });

  it('penalises an empty plan across every dimension', () => {
    const r = check('test-plan', 'This is a test plan. It is thorough.');
    expect(r.penalty).toBeCloseTo(1.6, 5);
    expect(r.issues).toHaveLength(4);
  });
});

// ─── risk-analysis (`analysis`) ──────────────────────────────────────────────

const GOOD_RISK_ANALYSIS = `
## Risk Register
RISK-001: LLM provider outage stalls insight generation
Category: Integration
Severity: High
Likelihood: Medium
Mitigation: bound retries and drain to a DLQ with alerting.

RISK-002: Retry storm amplifies load during an outage
Severity: Critical
Likelihood: Medium
Mitigation: exponential backoff plus a circuit breaker.

## STRIDE Threat Model
Spoofing: service-to-service auth on the LLM gateway.
Information disclosure: transcript content must not appear in logs.
`;

describe('category checks — risk-analysis (analysis)', () => {
  it('passes a complete register with no penalty', () => {
    const r = check('risk-analysis', GOOD_RISK_ANALYSIS);
    expect(r.issues).toEqual([]);
    expect(r.penalty).toBe(0);
  });

  it('flags a register with no RISK-NNN ids', () => {
    const r = check('risk-analysis', GOOD_RISK_ANALYSIS.replace(/RISK-\d{3}/g, 'Risk'));
    expect(r.issues).toContain('analysis:no_risk_id_format');
  });

  it('flags a register scored on severity but not likelihood', () => {
    const r = check('risk-analysis', GOOD_RISK_ANALYSIS.replace(/Likelihood/g, 'Notes'));
    expect(r.issues).toContain('analysis:no_severity_likelihood_scoring');
  });

  it('flags a missing threat model', () => {
    const r = check(
      'risk-analysis',
      GOOD_RISK_ANALYSIS
        .replace(/STRIDE/g, 'Threats')
        .replace(/Spoofing/g, 'Impersonation')
        .replace(/Information disclosure/g, 'Leakage')
    );
    expect(r.issues).toContain('analysis:no_threat_model');
  });

  it('flags risks listed without mitigations', () => {
    const r = check('risk-analysis', GOOD_RISK_ANALYSIS.replace(/Mitigation/g, 'Comment'));
    expect(r.issues).toContain('analysis:no_mitigations');
  });

  it('keeps the legacy no_framework issue key', () => {
    const r = check('risk-analysis', 'Nothing structured here at all.');
    expect(r.issues).toContain('analysis:no_framework');
  });
});

// ─── dataset-generation (`data`) ─────────────────────────────────────────────

const GOOD_DATASET = `
## Schema
Fields: transcriptText (string, required), siteId (string, required).

## Dataset
\`\`\`json
{
  "valid": [{ "siteId": "s1", "transcriptText": "hello" }],
  "invalid": [{ "record": { "siteId": null }, "violates": "siteId: required" }],
  "edge_cases": [{ "record": { "transcriptText": "" }, "condition": "empty transcript" }]
}
\`\`\`
`;

describe('category checks — dataset-generation (data)', () => {
  it('passes a complete dataset with no penalty', () => {
    const r = check('dataset-generation', GOOD_DATASET);
    expect(r.issues).toEqual([]);
    expect(r.penalty).toBe(0);
  });

  it('flags a dataset missing the invalid and edge buckets', () => {
    const r = check('dataset-generation', GOOD_DATASET.replace(/invalid/g, 'x').replace(/edge_cases/g, 'y'));
    expect(r.issues).toContain('data:incomplete_record_buckets');
  });

  it('flags prose that describes data instead of emitting it', () => {
    const r = check(
      'dataset-generation',
      'The schema has valid, invalid and edge case records described in the constraint text.'
    );
    expect(r.issues).toContain('data:no_machine_readable_output');
  });

  it('flags invalid records with no stated violation', () => {
    const r = check(
      'dataset-generation',
      GOOD_DATASET.replace(/violates/g, 'note').replace(/condition/g, 'note')
    );
    expect(r.issues).toContain('data:no_violation_reasons');
  });

  it('keeps the legacy no_schema_examples issue key', () => {
    const r = check('dataset-generation', 'Records: valid, invalid, edge_case. No structure.');
    expect(r.issues).toContain('data:no_schema_examples');
  });
});

// ─── Anti-drift guard ───────────────────────────────────────────────────────

describe('generation template can satisfy each category checker', () => {
  // The checker runs against the generated file, and the template is the guide
  // the model copies its structure from — so if the template text cannot
  // satisfy the checker, no compliant output can either.
  //
  // Templates write case IDs as placeholders ("RISK-NNN", "PT-NNN") which the
  // model substitutes with digits, so substitute them here too; otherwise every
  // ID-format check would look unsatisfiable when it is not.
  const ALL_SKILLS = Object.keys(SKILL_CATEGORY) as SkillType[];

  it.each(ALL_SKILLS)('%s template satisfies its checker', (skill) => {
    const rec: SkillRecommendation = { skill, depth: 'Deep', reason: 'coverage', enabled: true };
    const prompt = buildSkillPrompt(makeStory({ key: 'ABC-1' }), rec, '', true, true, ['API'])
      .replace(/-NNN\b/g, '-001');
    const r = _categoryCheckForTests(skill, prompt);
    expect(r.issues, `template for ${skill} cannot satisfy: ${r.issues.join(', ')}`).toEqual([]);
    expect(r.penalty).toBe(0);
  });
});

// ─── requirements-analysis (`requirements`) ─────────────────────────────────

const GOOD_REQUIREMENTS = `
## Findings

REQ-001: "logs successful API calls" does not say where or at what level
Type: Untestable
Severity: Major
Refers to: "The system logs successful API calls for tracking and debugging purposes."
Problem: no log destination, level, or field list, so no assertion is possible.
Question: which service emits this and at what level? — owner: Yash Palriwal
Proposed: structured info log on the LLM gateway with call and site id.

REQ-002: retry policy is unbounded as written
Type: Gap
Severity: Blocker
Refers to: "implement a retry logic"
Question: what is the max attempt count? — owner: Vipul Kumar

## Verdict
NOT READY: 1 blocking requirement issue for CTT-22155.

## Assumptions If Proceeding
Assume 3 attempts with exponential backoff.
`;

describe('category checks — requirements-analysis (requirements)', () => {
  it('passes a complete audit with no penalty', () => {
    const r = check('requirements-analysis', GOOD_REQUIREMENTS);
    expect(r.issues).toEqual([]);
    expect(r.penalty).toBe(0);
  });

  it('flags findings with no REQ-NNN ids', () => {
    const r = check('requirements-analysis', GOOD_REQUIREMENTS.replace(/REQ-\d{3}/g, 'Finding'));
    expect(r.issues).toContain('requirements:no_finding_id_format');
  });

  it('flags an audit with no readiness verdict', () => {
    const r = check('requirements-analysis', GOOD_REQUIREMENTS.replace(/NOT READY|Ready|READY/g, 'Done'));
    expect(r.issues).toContain('requirements:no_readiness_verdict');
  });

  it('flags findings with no severity triage', () => {
    const r = check('requirements-analysis', GOOD_REQUIREMENTS.replace(/Blocker|Major|Minor/g, 'Note'));
    expect(r.issues).toContain('requirements:no_severity_levels');
  });

  it('flags an audit that asks nothing answerable', () => {
    const r = check(
      'requirements-analysis',
      GOOD_REQUIREMENTS.replace(/Question|question|clarif|owner:|Assumption|assume|Assume/g, 'x')
    );
    expect(r.issues).toContain('requirements:no_clarifying_questions');
  });

  it('flags findings that never quote the wording they judge', () => {
    const r = check('requirements-analysis', GOOD_REQUIREMENTS.replace(/"/g, '').replace(/Refers to/g, 'About'));
    expect(r.issues).toContain('requirements:no_quoted_wording');
  });
});
