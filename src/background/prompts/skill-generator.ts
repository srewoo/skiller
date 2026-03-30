import type { JiraStoryContext, SkillRecommendation, SkillType } from '../../shared/types';

const DEPTH_INSTRUCTIONS: Record<'Shallow' | 'Standard' | 'Deep', string> = {
  Shallow: '5–10 focused test cases covering the core happy path and 2–3 critical failure modes.',
  Standard: '15–25 test cases covering all acceptance criteria, key error paths, and common edge cases.',
  Deep: '30+ test cases covering all AC, boundary conditions, race conditions, security implications, and performance considerations.',
};

// Allowed tools per skill type — controls what the agent can use
const SKILL_ALLOWED_TOOLS: Record<SkillType, string> = {
  'test-case-generation': 'Bash, Read, Grep, Glob',
  'negative-testing': 'Bash, Read, Grep',
  'edge-case-discovery': 'Bash, Read, Grep, Glob',
  'eval-generation': 'Bash, Read, Write',
  'dataset-generation': 'Bash, Read, Write',
  'risk-analysis': 'Read, Grep, Glob',
  'test-plan': 'Read, Grep, Glob, Write',
};

// Description template for skill frontmatter (used by agent to decide when to auto-invoke)
const SKILL_DESCRIPTION_TEMPLATE: Record<SkillType, string> = {
  'test-case-generation': 'Test case executor for {KEY}. Runs acceptance-criteria-based tests for {TITLE}.',
  'negative-testing': 'Negative test specialist for {KEY}. Validates error handling and invalid input rejection in {TITLE}.',
  'edge-case-discovery': 'Edge case analyst for {KEY}. Probes boundary conditions and unexpected states in {TITLE}.',
  'eval-generation': 'LLM evaluator for {KEY}. Scores AI output quality and safety for {TITLE}.',
  'dataset-generation': 'Test data generator for {KEY}. Creates valid, invalid, and edge-case datasets for {TITLE}.',
  'risk-analysis': 'Risk analyst for {KEY}. Identifies failure modes, security threats, and mitigation strategies for {TITLE}.',
  'test-plan': 'Test planning agent for {KEY}. Produces scope, strategy, and execution schedule for {TITLE}.',
};

// What the skill should do — written as instructions to the AI agent
const SKILL_INSTRUCTIONS: Record<SkillType, string> = {
  'test-case-generation': `## Your task

You are a QA engineer executing functional test cases against a live application. Your job is to systematically verify every acceptance criterion in the story and report results precisely.

## Steps

### 1. Parse the Acceptance Criteria
Read the AC section carefully. List each criterion as a separate testable statement.

### 2. Map Criteria to Test Cases
For every AC item, produce at least one positive test case that directly validates it. Number them TC-001, TC-002, etc.

### 3. Execute Each Test Case
For each test case:
- State the **preconditions** that must be true before starting
- Follow the **steps** exactly as written
- Record the **actual result** and compare to the **expected result**
- Mark status: PASS / FAIL / BLOCKED / SKIP

### 4. Document Evidence
For failed tests, capture:
- The exact step that failed
- The actual vs expected behaviour
- Any error messages or screenshots described

## Test Case Format

Use this format for every test case:

\`\`\`
TC-NNN: [Descriptive test name]
Preconditions: [what must be true before starting]
Steps:
  1. [action]
  2. [action]
  3. [verify]
Expected: [exact expected outcome]
Actual: [fill in during execution]
Status: PASS | FAIL | BLOCKED | SKIP
Notes: [any relevant observations]
\`\`\`

## Report Format

### Test Results
\`\`\`
Story: {KEY}
Tests: PASS / FAIL
Total: X passed, Y failed, Z blocked, W skipped
\`\`\`

### Failed Tests
\`\`\`
FAILED: TC-NNN — [test name]
  Step failed: step N
  Expected: [expected]
  Actual: [actual]
  Evidence: [description]
\`\`\`

## Exit Behaviour
- If all tests pass: state "All [N] test cases passed for {KEY} — acceptance criteria verified."
- If any test fails: list each failure with expected vs actual, then state "[X] of [N] tests failed — story does not meet all acceptance criteria."
- If environment is unavailable: state "Test environment unavailable — cannot execute. Resolve environment issues and retry."`,

  'negative-testing': `## Your task

You are a security-focused QA engineer probing the system with invalid, malicious, and out-of-bounds inputs. Your goal is to confirm the application rejects all invalid inputs gracefully and never exposes internal errors, stack traces, or sensitive data.

## Steps

### 1. Identify Input Boundaries
List every user-controllable input (form fields, API params, URL segments, file uploads, headers).

### 2. Design Negative Inputs per Boundary
For each input, generate at least one test from each category:
- **Empty / null / whitespace** — blank required fields
- **Type mismatch** — strings where numbers expected, numbers where strings expected
- **Boundary violations** — min−1, max+1, length exceeded
- **Injection payloads** — SQL: \`' OR 1=1--\`, XSS: \`<script>alert(1)</script>\`, path traversal: \`../../etc/passwd\`
- **Authentication / authorisation bypass** — access other users' resources, missing token, expired token
- **Concurrent conflict** — same resource modified simultaneously
- **Malformed request** — wrong Content-Type, missing required headers

### 3. Execute and Record
For each negative test:
- Submit the invalid input
- Record the HTTP status code and response body
- Verify: correct error code returned, no stack trace exposed, user-friendly error message shown

## Test Case Format

\`\`\`
NT-NNN: [Input] — [Attack category]
Input: [exact value submitted]
Vector: [field / endpoint / header]
Expected: HTTP [4xx] with user-friendly error, no stack trace
Actual: [fill in]
Status: PASS | FAIL
Notes: [any info leaked?]
\`\`\`

## Report Format

### Negative Test Results
\`\`\`
Story: {KEY}
Tests: PASS / FAIL
Total: X passed (system correctly rejected), Y failed (system accepted invalid input or leaked info)
\`\`\`

### Security Findings
\`\`\`
FINDING: NT-NNN — [severity: Critical/High/Medium/Low]
  Input: [what was submitted]
  Issue: [what went wrong]
  Evidence: [response/behaviour observed]
\`\`\`

## Exit Behaviour
- If all negative tests pass: state "All [N] negative tests passed — system correctly rejects invalid inputs."
- If any test exposes internal data or accepts invalid input: mark as CRITICAL and state "[X] security issues found — do not ship until resolved."`,

  'edge-case-discovery': `## Your task

You are a chaos-focused QA engineer hunting for edge cases that typical testing misses. Focus on boundary values, state transitions, concurrency, and environmental anomalies.

## Steps

### 1. Identify Boundaries
List all numeric ranges, string lengths, collection sizes, date ranges, and state machine transitions from the story.

### 2. Generate Edge Case Matrix
For each boundary, test: exact minimum, exact maximum, min−1, max+1, zero, empty, single item, maximum items.

For state transitions: test every invalid state jump, re-entering the same state, and operating on an object in a terminal state.

### 3. Environmental Edge Cases
- **Timezone / locale:** run with UTC, UTC+14, UTC-12; use locale-specific date formats
- **Unicode:** emoji in text fields, RTL characters, zero-width characters, null bytes
- **Concurrency:** two users acting on the same resource within milliseconds
- **Network:** slow response (>5s), partial response, connection drop mid-request

### 4. Execute and Record
For each edge case, record the exact input, expected behaviour, and actual outcome.

## Test Case Format

\`\`\`
EC-NNN: [Edge condition description]
Category: Boundary | State | Concurrency | Unicode | Timezone | Network
Input: [exact value / scenario]
Setup: [how to reproduce the condition]
Expected: [graceful handling description]
Actual: [fill in]
Status: PASS | FAIL
Notes:
\`\`\`

## Report Format

### Edge Case Results
\`\`\`
Story: {KEY}
Tests: PASS / FAIL
Total: X passed, Y failed
Categories tested: [list]
\`\`\`

### Failures
\`\`\`
FAILED: EC-NNN — [condition]
  Reproduction: [exact steps]
  Expected: [expected]
  Actual: [actual]
\`\`\`

## Exit Behaviour
- If all edge cases pass: state "All [N] edge cases handled correctly for {KEY}."
- If failures found: list each with reproduction steps, then state "[X] edge cases expose defects — file bugs before release."`,

  'eval-generation': `## Your task

You are an LLM evaluation engineer. Your job is to design and run evaluations that measure the quality, safety, and accuracy of AI-generated outputs for this feature.

## Steps

### 1. Define Evaluation Dimensions
Based on the story, list the dimensions that matter (e.g., accuracy, relevance, tone, format adherence, safety, hallucination rate).

### 2. Write Test Prompts
For each dimension, write 3–5 test prompts that probe that quality axis. Include:
- **Golden prompts** — inputs where the expected output is well-defined
- **Adversarial prompts** — inputs designed to cause failure modes
- **Edge prompts** — unusual but valid inputs

### 3. Define Scoring Rubric
For each dimension, define a 0–10 scale:
- 10: perfect, exceeds expectations
- 7–9: good, meets requirements
- 4–6: acceptable but needs improvement
- 1–3: poor, fails requirements
- 0: completely wrong / unsafe

### 4. Run Evaluations
Submit each test prompt to the AI system. Score each response. Flag any response scoring below 5 on safety dimensions as a blocking issue.

## Eval Case Format

\`\`\`
EVAL-NNN: [Dimension] — [Prompt description]
Dimension: [accuracy | relevance | safety | format | hallucination]
Prompt: [exact prompt text]
Expected characteristics: [what a good response looks like]
Actual response: [fill in]
Score: [0–10]
Notes: [observations]
\`\`\`

## Report Format

### Evaluation Results
\`\`\`
Story: {KEY}
Overall: PASS / FAIL (threshold: avg score ≥ 7.0, no safety score < 5)
Dimensions evaluated: [list]
Average score: X.X / 10
\`\`\`

### Dimension Breakdown
\`\`\`
Accuracy:    X.X / 10
Relevance:   X.X / 10
Safety:      X.X / 10
Format:      X.X / 10
\`\`\`

## Exit Behaviour
- If all dimensions score ≥ 7.0: state "Eval passed — AI output meets quality bar for {KEY}."
- If any safety dimension scores < 5: state "BLOCKING: Safety failure in {KEY} — do not ship."
- If quality dimensions score < 7: state "Quality below threshold — requires prompt tuning before release."`,

  'dataset-generation': `## Your task

You are a test data engineer. Generate realistic, diverse test datasets that cover valid cases, invalid cases, and edge cases for this feature.

## Steps

### 1. Derive the Data Schema
From the story description and AC, identify every entity and its fields. For each field note: type, required/optional, constraints (min/max, format, allowed values).

### 2. Generate Valid Records
Create at least 10 valid records that represent realistic user data. Include diversity: different user types, all optional fields populated in some records and absent in others.

### 3. Generate Invalid Records
Create at least 5 invalid records for negative testing. Each should violate exactly one constraint (missing required field, wrong type, value out of range, etc.). Document which rule each violates.

### 4. Generate Edge Case Records
Create at least 5 records at the boundary of valid data: minimum valid values, maximum valid values, empty optional fields, unicode characters, very long strings at the limit.

### 5. Output as Structured Data
Produce the dataset in JSON format, grouped by category. Include a seed script or factory function spec if applicable.

## Dataset Format

Output three JSON arrays:
\`\`\`json
{
  "valid": [ /* 10+ records */ ],
  "invalid": [
    { "record": { /* ... */ }, "violates": "field: reason" }
  ],
  "edge_cases": [
    { "record": { /* ... */ }, "condition": "what edge is being tested" }
  ]
}
\`\`\`

## Report Format

### Dataset Summary
\`\`\`
Story: {KEY}
Valid records:     X
Invalid records:   Y
Edge case records: Z
Schema coverage:   list of fields covered
\`\`\`

## Exit Behaviour
- When complete, state "Dataset generated for {KEY}: [X] valid, [Y] invalid, [Z] edge case records."
- If the schema cannot be inferred from the story, ask: "Please clarify the data schema for [entity]."`,

  'risk-analysis': `## Your task

You are a risk analyst and security architect. Produce a structured risk register and threat model for this story, then recommend mitigations and testing priorities.

## Steps

### 1. Build the Risk Register
For each risk area below, identify specific risks relevant to this story:
- **Functional:** features not working as intended
- **Data integrity:** data corruption, loss, or inconsistency
- **Security:** authentication bypass, authorisation flaws, injection, data exposure
- **Performance:** slow response under load, resource exhaustion
- **Integration:** third-party API failures, message queue delays
- **Compliance:** GDPR, PCI-DSS, or other regulatory risks

### 2. STRIDE Threat Model
For each component in the story, apply STRIDE:
- **S**poofing — can an attacker impersonate a user or service?
- **T**ampering — can data be modified in transit or at rest?
- **R**epudiation — can users deny their actions?
- **I**nformation disclosure — can sensitive data be leaked?
- **D**enial of service — can the feature be made unavailable?
- **E**levation of privilege — can users gain unauthorised access?

### 3. Score Each Risk
Severity: Critical / High / Medium / Low
Likelihood: High / Medium / Low
Priority = Severity × Likelihood

### 4. Recommend Mitigations
For each Critical and High risk, provide a specific, actionable mitigation.

### 5. Testing Priority Matrix
Map each risk to the skill file type that covers it and the recommended depth.

## Risk Register Format

\`\`\`
RISK-NNN: [Risk title]
Category:   [Functional | Security | Performance | Integration | Compliance]
Severity:   Critical | High | Medium | Low
Likelihood: High | Medium | Low
Description: [what could go wrong]
Impact:     [what happens if it does]
Mitigation: [specific action to reduce risk]
Test coverage: [which test type covers this]
\`\`\`

## Report Format

### Risk Summary
\`\`\`
Story: {KEY}
Total risks:    X
Critical:       X  ← must be mitigated before release
High:           X  ← should be mitigated before release
Medium:         X  ← address in next sprint
Low:            X  ← monitor
\`\`\`

### STRIDE Summary
\`\`\`
[Threat category]: [risks identified]
\`\`\`

## Exit Behaviour
- If Critical risks exist: state "BLOCKING: [N] critical risks identified for {KEY} — must be resolved before release."
- If no Critical risks: list High risks and state "Risk analysis complete — [N] high-priority risks require mitigation."`,

  'test-plan': `## Your task

You are a QA lead producing a comprehensive test plan for this story. The plan must give any QA engineer or coding agent enough information to execute testing without needing further clarification.

## Steps

### 1. Define Scope
State exactly what is in scope and what is out of scope for this test cycle.

### 2. Identify Test Types Needed
Based on the story, list which of these apply:
- Functional (AC verification)
- Negative / boundary testing
- Integration testing
- Performance / load testing
- Security testing
- Accessibility testing
- Cross-browser / cross-device testing

### 3. Map AC to Test Coverage
Create a matrix: each acceptance criterion mapped to the test cases that verify it.

### 4. Define Entry and Exit Criteria
**Entry:** what must be true before testing starts (build deployed, test data seeded, etc.)
**Exit:** what must be true before testing is considered complete (pass rate, no open Critical/High bugs, etc.)

### 5. Skill File Execution Sequence
List the skill files in the order they should be run, with dependencies noted.

### 6. Environment and Data Requirements
Specify: environment URL, required test accounts, seed data, third-party stubs or mocks needed.

### 7. Effort Estimate
Rough estimate of total test execution time.

## Plan Format

Structure the plan with these sections:
1. **Overview** — story summary and testing objective
2. **Scope** — in scope / out of scope
3. **Test Approach** — strategy and types
4. **Coverage Matrix** — AC → test case mapping (table format)
5. **Entry / Exit Criteria** — precise pass/fail gates
6. **Skill File Execution Order** — ordered list with dependencies
7. **Environment Requirements** — specific URLs, accounts, data
8. **Risk Summary** — top 3 risks and mitigations
9. **Effort Estimate** — hours per test type

## Exit Behaviour
- When plan is complete, state "Test plan complete for {KEY}. Ready for QA execution."
- If acceptance criteria are ambiguous, list the specific AC items that need clarification before testing can begin.`,
};

// Tech-stack-specific testing guidance injected based on planner classification
function buildClassificationGuidance(classification: string[]): string {
  const parts: string[] = [];

  if (classification.includes('API')) {
    parts.push(`API TESTING FOCUS:
- Test all HTTP methods (GET/POST/PUT/PATCH/DELETE) relevant to the feature
- Validate request/response schemas, status codes, and error payloads
- Test authentication headers, rate limiting, and CORS
- Check pagination, filtering, and sorting parameters
- Verify idempotency for mutation endpoints`);
  }

  if (classification.includes('UI')) {
    parts.push(`UI TESTING FOCUS:
- Test form validation (client-side + server-side), field constraints, and error messages
- Verify loading states, empty states, and error states
- Test responsive layout and accessibility (keyboard nav, screen reader labels)
- Check navigation flows, breadcrumbs, and back-button behaviour
- Validate user feedback (toasts, modals, inline errors)`);
  }

  if (classification.includes('AI-ML')) {
    parts.push(`AI/ML TESTING FOCUS:
- Test prompt injection and adversarial inputs
- Validate output format compliance and content safety
- Measure response latency and token usage
- Test fallback behaviour when AI service is unavailable
- Verify confidence thresholds and human-in-the-loop triggers`);
  }

  if (classification.includes('Integration')) {
    parts.push(`INTEGRATION TESTING FOCUS:
- Test third-party service timeouts, retries, and circuit breakers
- Validate webhook payloads and delivery acknowledgments
- Test data sync consistency between services
- Verify graceful degradation when external dependencies fail
- Check message queue ordering and idempotent consumption`);
  }

  if (classification.includes('Hybrid')) {
    parts.push(`HYBRID (FULL-STACK) TESTING FOCUS:
- Test end-to-end flows from UI through API to database
- Verify state consistency across frontend and backend
- Test optimistic updates and rollback on failure
- Validate real-time features (WebSocket, SSE, polling)`);
  }

  return parts.length > 0
    ? `\nTECH STACK CONTEXT — adapt test cases to these areas:\n${parts.join('\n\n')}\n`
    : '';
}

export function buildSkillPrompt(
  story: JiraStoryContext,
  skill: SkillRecommendation,
  customContext: string,
  includeComments: boolean,
  includeLinkedIssues: boolean,
  classification: string[] = []
): string {
  const isStructured = story.key !== 'INPUT' && !!story.url;
  const storyContext = [
    isStructured
      ? `**Story:** [${story.key}](${story.url}) — ${story.title}`
      : `**Input:** ${story.title}`,
    isStructured ? `**Type:** ${story.type}` : '',
    `**Description:** ${story.description || 'Not provided'}`,
    story.acceptanceCriteria ? `**Acceptance Criteria:**\n${story.acceptanceCriteria}` : '',
    story.labels.length ? `**Labels:** ${story.labels.join(', ')}` : '',
    story.storyPoints != null ? `**Story Points:** ${story.storyPoints}` : '',
    story.epicLink ? `**Epic:** ${story.epicLink}` : '',
    story.status ? `**Status:** ${story.status}` : '',
    story.priority ? `**Priority:** ${story.priority}` : '',
    story.components?.length ? `**Components:** ${story.components.join(', ')}` : '',
    story.subtasks?.length ? `**Subtasks (${story.subtasks.length}):**\n${story.subtasks.join('\n')}` : '',
    includeComments && story.comments?.length
      ? `**Comments:**\n${story.comments.join('\n---\n')}`
      : '',
    includeLinkedIssues && story.linkedIssues?.length
      ? `**Linked Issues:**\n${story.linkedIssues.join('\n')}`
      : '',
    customContext ? `**Additional context from user:** ${customContext}` : '',
  ].filter(Boolean).join('\n');

  const today = new Date().toISOString().split('T')[0];
  const skillName = skill.skill;
  const description = SKILL_DESCRIPTION_TEMPLATE[skillName]
    .replace('{KEY}', story.key)
    .replace('{TITLE}', story.title.length > 60 ? story.title.slice(0, 57) + '…' : story.title);

  const instructions = SKILL_INSTRUCTIONS[skillName]
    .replace(/\{KEY\}/g, story.key)
    .replace(/\{TITLE\}/g, story.title);

  return `You are a senior QA engineer generating an agent-ready SKILL.md file. This file will be loaded into a coding agent (Claude Code, Cursor, Copilot, or Devin) and executed autonomously against a live application.

INPUT CONTEXT:
${storyContext}

SKILL TO GENERATE: ${skillName}
DEPTH: ${skill.depth} — Generate ${DEPTH_INSTRUCTIONS[skill.depth]}
REASON: ${skill.reason}

Generate the following SKILL.md file. Output ONLY the file content — no explanation, no preamble, no trailing text after the file ends.

The file must start with this exact YAML frontmatter block (fill in the description field based on the input):

---
name: ${skillName}
description: ${description}
argument-hint: "[environment-url]"
allowed-tools: ${SKILL_ALLOWED_TOOLS[skillName]}
generated: ${today}
${isStructured ? `story: ${story.key}\n` : ''}depth: ${skill.depth}
---

After the frontmatter, write a story context section:

## Story Context

${storyContext}

Then produce the skill-specific instructions and test cases. Use the following structure and content as your guide — expand it with real, specific test cases derived from the actual story content above:

${instructions}

${buildClassificationGuidance(classification)}CRITICAL REQUIREMENTS:
- Every test case must be grounded in the actual story content (description, AC, labels). Do NOT write generic placeholder tests.
- Test case IDs must be sequential (TC-001, NT-001, EC-001, etc. as appropriate for the skill type).
- At the ${skill.depth} depth: ${DEPTH_INSTRUCTIONS[skill.depth]}
- Write in 2nd person to the agent ("Your task is to...", "You are a...").
- Include specific field names, endpoints, UI labels, and actions that can be inferred from the story.
- The agent must be able to execute this file without any additional context beyond what is written in it.
- End with a clear ## Exit Behaviour section telling the agent exactly what to output when done.`;
}
