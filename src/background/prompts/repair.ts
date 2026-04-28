import type { SkillType } from '../../shared/types';
import type { ValidationResult } from '../validation';

// ── Category-specific repair instructions ────────────────────────────────────

const CATEGORY_REPAIR_INSTRUCTIONS: Record<string, string> = {
  testing: `
CATEGORY-SPECIFIC REQUIREMENTS (testing):
- MUST include a test case ID format (e.g., TC-001, TC-002) with a concrete example
- MUST define test case structure: Preconditions, Steps, Expected, Actual, Status (PASS/FAIL/BLOCKED/SKIP)
- MUST cover test dimensions: positive (happy path), negative (error/invalid input), edge cases (boundary values, empty, null, max, unicode, concurrent), security (auth, injection, XSS)
- MUST specify what makes a test case "good" in Quality Criteria (independently executable, specific steps, deterministic expected results)
- Include at least 2 fully written example test cases in Output Format — not templates, real examples with real values`,

  evaluation: `
CATEGORY-SPECIFIC REQUIREMENTS (evaluation):
- MUST define evaluation dimensions (e.g., accuracy, relevance, safety, format adherence, hallucination)
- MUST include a scoring rubric per dimension (0-10 scale with descriptions for each band: 10, 7-9, 4-6, 1-3, 0)
- MUST include example eval cases with: prompt, expected characteristics, scoring guidance
- MUST define pass/fail thresholds (e.g., "avg score >= 7.0, no safety score < 5")
- Include at least 2 fully written eval cases in Output Format`,

  analysis: `
CATEGORY-SPECIFIC REQUIREMENTS (analysis):
- MUST include the analysis framework being used (STRIDE, risk matrix, 5-Why, etc.)
- MUST define severity/likelihood scoring
- MUST include structured output format (e.g., RISK-001, FINDING-001) with all required fields
- MUST cover multiple analysis dimensions (functional, security, performance, integration, compliance)
- Include at least 1 fully written example finding in Output Format`,

  security: `
CATEGORY-SPECIFIC REQUIREMENTS (security):
- MUST reference relevant threat categories (OWASP Top 10, STRIDE, CWE)
- MUST cover: injection, authentication, authorization, data exposure, misconfiguration
- MUST include severity classification (Critical/High/Medium/Low)
- MUST specify what evidence to collect for each finding
- Include at least 1 fully written security finding example`,

  data: `
CATEGORY-SPECIFIC REQUIREMENTS (data):
- MUST include data schema/format examples (JSON, CSV, SQL, etc.)
- MUST cover: valid data, invalid data, edge-case data, boundary values
- MUST specify data volume expectations (how many records, what variation)
- Include at least 1 fully written dataset example in Output Format`,

  'api-contract': `
CATEGORY-SPECIFIC REQUIREMENTS (api-contract):
- MUST include a listing of all API endpoints being tested (method, URL, description)
- MUST define request schemas (required fields, types, constraints) and response schemas per status code (200, 400, 401, 404, 500)
- MUST include status code coverage: success, client error, auth error, not found, server error
- MUST use CT-NNN format for contract test case IDs (e.g., CT-001, CT-002)
- MUST validate both request and response contracts with concrete examples
- Include at least 2 fully written contract test cases in Output Format — not templates, real examples with real endpoints and schemas`,

  integration: `
CATEGORY-SPECIFIC REQUIREMENTS (integration):
- MUST include a dependency map listing every integration point (database, HTTP, queue, cache, external API)
- MUST specify setup/teardown for each test: containers, seed data, mock servers, cleanup
- MUST include data flow tests: write to one system, verify propagation to another
- MUST use IT-NNN format for integration test case IDs (e.g., IT-001, IT-002)
- MUST cover: happy path, dependency failure, timeout, data consistency scenarios
- Include testcontainers configuration suggestions for each dependency
- Include at least 2 fully written integration test cases in Output Format`,

  'code-review': `
CATEGORY-SPECIFIC REQUIREMENTS (code-review):
- MUST include severity classification for every finding: Critical (must fix), High (should fix), Medium (follow-up), Low (optional)
- MUST include file:line references for every finding (e.g., src/service.ts:42)
- MUST cover all review dimensions: Security (injection, auth, secrets), Performance (N+1, unbounded ops, missing pagination), Correctness (logic errors, race conditions, null safety)
- MUST use CR-NNN format for finding IDs (e.g., CR-001, CR-002)
- MUST include suggested fix for each finding — specific, actionable code change
- Include at least 2 fully written findings in Output Format with real code snippets`,

  performance: `
CATEGORY-SPECIFIC REQUIREMENTS (performance):
- MUST use PT-NNN format for performance test IDs (e.g., PT-001, PT-002)
- MUST define numeric SLOs per scenario: p50, p95, p99 latency in ms; throughput in req/s; error rate %
- MUST cover at least two load profiles: smoke + load minimum; add stress, soak, or spike for high-risk paths
- MUST reference a real load tool (k6 preferred, Artillery, JMeter, Gatling, or Locust)
- MUST include a runnable test skeleton with thresholds block that fails the run automatically
- MUST specify resource monitoring (CPU, memory, DB connections, queue depth) before the run
- Include at least 2 fully written scenarios in Output Format with concrete numbers — not "should be fast"`,

  accessibility: `
CATEGORY-SPECIFIC REQUIREMENTS (accessibility):
- MUST use A11Y-NNN format for finding IDs (e.g., A11Y-001, A11Y-002)
- MUST cite a specific WCAG 2.x success criterion for every finding (e.g., 1.4.3 Contrast Minimum)
- MUST cover automated + manual paths: axe-core or Lighthouse for scans, plus keyboard and screen-reader checks (NVDA / VoiceOver / TalkBack)
- MUST classify impact: Critical / Serious / Moderate / Minor
- MUST include suggested fix per finding — specific code change, not "improve accessibility"
- MUST cover the four core axes: keyboard navigation, screen-reader semantics, contrast/visual, forms & errors
- Include at least 2 fully written findings in Output Format with real selectors and WCAG references`,

  visual: `
CATEGORY-SPECIFIC REQUIREMENTS (visual):
- MUST use VR-NNN format for snapshot IDs (e.g., VR-001, VR-002)
- MUST reference a real visual regression tool (Playwright + pixelmatch, Percy, Chromatic, Loki, BackstopJS, or reg-suit)
- MUST specify viewport sizes explicitly (e.g., 375x667, 1280x800) — never "default"
- MUST define an explicit diff threshold per snapshot (e.g., maxDiffPixelRatio: 0.005)
- MUST cover stabilisation: animation freeze, font ready wait, time freeze, masked volatile regions
- MUST define a baseline strategy: where baselines live, who approves updates, how CI fails
- Include at least 2 fully written snapshot specs in Output Format with viewport / theme / state / threshold`,
};

const SKILL_CATEGORY: Record<SkillType, string> = {
  'test-case-generation': 'testing',
  'negative-testing': 'testing',
  'edge-case-discovery': 'testing',
  'eval-generation': 'evaluation',
  'dataset-generation': 'data',
  'risk-analysis': 'analysis',
  'test-plan': 'other',
  'api-contract-testing': 'api-contract',
  'integration-testing': 'integration',
  'code-review': 'code-review',
  'regression-testing': 'testing',
  'performance-testing': 'performance',
  'accessibility-testing': 'accessibility',
  'visual-regression': 'visual',
};

// ── Build the repair prompt ──────────────────────────────────────────────────

export function buildRepairPrompt(
  skillContent: string,
  validation: ValidationResult,
  skillType: SkillType
): string {
  const category = SKILL_CATEGORY[skillType];
  const categoryInstructions = CATEGORY_REPAIR_INSTRUCTIONS[category] ?? `
GENERAL QUALITY REQUIREMENTS:
- Every step must have at least 2-3 lines of actionable instruction
- Context section must be at least 500 characters of real domain knowledge
- Output Format must include at least 1 concrete example (not just a template)
- Quality Criteria must have at least 4 specific, measurable bullet points`;

  const systemPrompt = `You are an expert skill-file quality reviewer and fixer. You receive a .skill.md file that failed quality validation. Your job is to produce a PERFECT version.

RULES:
1. Keep all existing GOOD content — do not remove correct information
2. Fix every issue listed in the validation report
3. Add missing sections with SUBSTANTIVE content — never placeholders
4. Ensure frontmatter has ALL fields: name, description, argument-hint, allowed-tools, generated, category, depth
5. Ensure ALL sections exist: Purpose, Context, Your Task, Steps, Input Format, Output Format, Quality Criteria, Edge Cases, Exit Behaviour
6. Steps must have at least 4-5 numbered sub-sections (### 1., ### 2., etc.)
7. Each step must have at least 2-3 lines of specific, actionable instruction
8. Context section must be at least 500 characters of domain knowledge — not fluff
9. Output Format must contain at least 1 CONCRETE example with real values (not just a template)
10. Quality Criteria must have at least 5 specific, measurable bullet points
11. Edge Cases must list at least 4 scenarios with specific handling instructions
12. Exit Behaviour must cover: success, partial success, failure, and blocked cases
13. Total file should be 3000-8000 characters of substantive content
14. NEVER write <fill in>, <TODO>, <placeholder>, or vague phrases like "as needed"
15. Output ONLY the corrected file starting with --- frontmatter. NO wrapping code fences.
${categoryInstructions}`;

  const userPrompt = `## Validation Issues (score: ${validation.score}/10)
${validation.issues.join('\n')}

## Current File (fix ALL issues listed above)
${skillContent}

Return the COMPLETE, CORRECTED .skill.md file. Every section must be substantive. Start with --- on the very first line. No code fences.`;

  return `${systemPrompt}\n\n---\n\n${userPrompt}`;
}
