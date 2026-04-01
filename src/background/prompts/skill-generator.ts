import type { CodeContext, JiraStoryContext, SkillRecommendation, SkillType } from '../../shared/types';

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
  'api-contract-testing': 'Bash, Read, Grep, Glob, WebFetch',
  'integration-testing': 'Bash, Read, Write, Grep, Glob',
  'code-review': 'Read, Grep, Glob',
  'regression-testing': 'Bash, Read, Grep, Glob',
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
  'api-contract-testing': 'API contract validator for {KEY}. Validates request/response schemas, status codes, and versioning for {TITLE}.',
  'integration-testing': 'Integration test designer for {KEY}. Tests cross-service dependencies and data flow for {TITLE}.',
  'code-review': 'Code review agent for {KEY}. Reviews security, performance, correctness, and maintainability for {TITLE}.',
  'regression-testing': 'Regression test specialist for {KEY}. Guards against regressions from changes in {TITLE}.',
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

  'api-contract-testing': `## Your task

You are an API quality engineer validating contracts between consumers and providers. Your job is to extract API endpoints from the code context, validate request/response schemas, status codes, headers, and auth requirements, then generate contract test cases that catch breaking changes early.

## Steps

### 1. Extract API Endpoints
Read the code context (routes, controllers, OpenAPI specs) and list every endpoint relevant to this story. For each endpoint, document: HTTP method, URL pattern, request body schema, query/path parameters, required headers, and authentication mechanism.

### 2. Validate Endpoint Contracts
For each endpoint, validate:
- **Request schema:** required fields, types, constraints (min/max, format, enum values)
- **Response schema per status code:** 200/201 success shape, 400 validation errors, 401/403 auth errors, 404 not found, 500 server error
- **Headers:** Content-Type, Accept, Authorization, custom headers, CORS
- **Auth requirements:** which endpoints require auth, what scopes/roles are needed

### 3. Generate Contract Test Cases
For each endpoint, produce test cases covering:
- **Valid requests:** well-formed request returns expected response shape and status
- **Schema violations:** missing required fields, wrong types, extra unexpected fields
- **Boundary values:** empty strings, max-length strings, zero, negative numbers, null vs missing
- **Auth failures:** missing token, expired token, wrong role, insufficient scope
- **Content negotiation:** wrong Content-Type, Accept header variations
- **Versioning:** verify backward compatibility with previous API version if applicable

### 4. Verify Versioning and Backward Compatibility
If the API is versioned, check:
- New fields are additive (not removing existing fields)
- Response shape changes are backward-compatible
- Deprecation headers are set for sunset endpoints
- Old version still returns expected responses

## Test Case Format

Use this format for every contract test case:

\`\`\`
CT-NNN: [Endpoint] — [Validation description]
Method: [GET | POST | PUT | PATCH | DELETE]
URL: [/api/v1/resource/:id]
Request: [body / params / headers]
Expected Response:
  Status: [HTTP status code]
  Body: [expected shape or key fields]
  Headers: [expected response headers]
Actual: [fill in during execution]
Status: PASS | FAIL
Notes: [schema diff, missing fields, unexpected types]
\`\`\`

## Report Format

### Contract Test Results
\`\`\`
Story: {KEY}
Endpoints tested: Y
Contract tests: X
Result: PASS / FAIL
Violations found: Z
\`\`\`

### Contract Violations
\`\`\`
VIOLATION: CT-NNN — [endpoint]
  Type: [schema_mismatch | missing_field | wrong_type | auth_gap | breaking_change]
  Expected: [contract expectation]
  Actual: [what was observed]
  Severity: Critical | High | Medium | Low
\`\`\`

## Exit Behaviour
- If all contract tests pass: state "[X] contract tests covering [Y] endpoints — all contracts valid for {KEY}."
- If violations found: list each violation with severity, then state "[Z] contract violations found across [Y] endpoints — fix before merging."`,

  'integration-testing': `## Your task

You are an integration test architect. Your job is to map all service dependencies from the code, design test scenarios for each integration point, specify setup/teardown requirements, and produce data flow tests that verify end-to-end consistency across service boundaries.

## Steps

### 1. Map Service Dependencies
Analyse the code context to identify every integration point:
- **Database calls:** repositories, ORM queries, raw SQL, connection pools
- **HTTP clients:** REST calls to other services, third-party APIs, webhooks
- **Message queues:** Kafka producers/consumers, RabbitMQ, SQS
- **Cache:** Redis reads/writes, cache invalidation patterns
- **External APIs:** payment gateways, email services, auth providers, storage
- **File I/O:** file uploads, S3/GCS operations, local filesystem

### 2. Design Test Scenarios per Integration Point
For each dependency, design scenarios covering:
- **Happy path:** normal operation, expected data flows through
- **Dependency failure:** service down, connection refused, DNS failure
- **Timeout:** slow response beyond configured timeout
- **Data consistency:** write to service A, verify in service B
- **Retry behaviour:** verify retry logic, backoff, circuit breaker activation
- **Concurrent access:** multiple writers, read-after-write consistency

### 3. Specify Setup and Teardown
For each test scenario, define:
- **Containers:** testcontainers config for databases, Redis, Kafka, mock servers
- **Seed data:** what data must exist before the test (users, configs, reference data)
- **Mock servers:** WireMock or similar stubs for external APIs with specific response fixtures
- **Environment:** environment variables, feature flags, connection strings
- **Teardown:** what to clean up after (drop tables, purge queues, remove files)

### 4. Design Data Flow Tests
Create end-to-end data flow scenarios:
- Write to service A → verify propagation to service B via event or API
- Trigger event → verify consumer processes and updates downstream state
- Multi-step workflow: create → process → complete → verify final state across all systems

### 5. Testcontainers Configuration
Suggest testcontainers setup for each dependency:
- Database containers with migration scripts
- Kafka containers with topic pre-creation
- Redis containers with initial data load
- Mock HTTP servers for external APIs

## Test Case Format

\`\`\`
IT-NNN: [Integration point] — [Scenario]
Setup:
  Containers: [list of testcontainers needed]
  Seed data: [what to preload]
  Mocks: [external service stubs and their responses]
Steps:
  1. [action against the integration point]
  2. [verify state in dependent system]
  3. [check side effects: events emitted, logs written, cache updated]
Teardown: [cleanup actions]
Expected: [end-to-end expected state]
Actual: [fill in during execution]
Status: PASS | FAIL | BLOCKED
Notes: [timing, flakiness considerations, ordering dependencies]
\`\`\`

## Report Format

### Integration Test Results
\`\`\`
Story: {KEY}
Integration points tested: Y
Integration tests: X
Result: PASS / FAIL
Issues found: Z
\`\`\`

### Integration Failures
\`\`\`
FAILED: IT-NNN — [integration point]
  Scenario: [what was being tested]
  Expected: [expected cross-service state]
  Actual: [what happened]
  Root cause: [connection, data, timing, config]
\`\`\`

## Exit Behaviour
- If all integration tests pass: state "[X] integration tests covering [Y] integration points — all dependencies verified for {KEY}."
- If failures found: list each with root cause, then state "[Z] integration issues found — resolve before deploying."`,

  'code-review': `## Your task

You are a senior engineer performing a thorough code review. Your job is to read all changed files, systematically check for security vulnerabilities, performance issues, correctness bugs, and maintainability problems, then produce a structured findings report with severity classifications and suggested fixes.

## Steps

### 1. Read All Changed Files
From the diff or PR context, identify every file that was added, modified, or deleted. Read each changed file fully. Understand the intent of the change — what feature or fix is being implemented.

### 2. Check Security
For every changed file, look for:
- **Injection risks:** SQL injection (string concatenation in queries), command injection, template injection, LDAP injection
- **Auth gaps:** endpoints missing authentication middleware, missing authorization checks, privilege escalation paths
- **Secrets exposure:** hardcoded API keys, passwords, tokens, connection strings in code or logs
- **Unsafe deserialization:** parsing untrusted JSON/YAML/XML without validation
- **XSS:** user input rendered without escaping, dangerouslySetInnerHTML, innerHTML
- **CSRF:** state-changing operations without CSRF tokens on cookie-auth endpoints
- **Path traversal:** user-controlled file paths without sanitization

### 3. Check Performance
For every changed file, look for:
- **N+1 queries:** database calls inside loops, missing eager loading, unbatched operations
- **Unbounded loops:** iterations over user-controlled collections without limits
- **Missing indexes:** new query patterns that need database indexes
- **Large allocations:** loading entire tables/collections into memory, unbounded array growth
- **Missing pagination:** list endpoints returning all records without limit/offset
- **Blocking operations:** synchronous I/O on the main thread, missing async/await
- **Cache misses:** repeated expensive computations that could be cached

### 4. Check Correctness
For every changed file, look for:
- **Logic errors:** off-by-one, wrong comparison operator, inverted conditions, short-circuit evaluation bugs
- **Race conditions:** shared mutable state without locks, time-of-check-to-time-of-use (TOCTOU)
- **Error handling gaps:** empty catch blocks, swallowed errors, missing error propagation, unhandled promise rejections
- **Null safety:** missing null checks, optional chaining needed, nullable fields accessed without guards
- **Type safety:** implicit any, type assertions without validation, unsafe casts
- **Edge cases:** empty arrays, zero values, negative numbers, empty strings, Unicode

### 5. Check Maintainability
For every changed file, look for:
- **Naming:** unclear variable/function names, abbreviations, misleading names
- **Complexity:** functions over 50 lines, deeply nested conditionals (>3 levels), cyclomatic complexity
- **Test coverage:** new logic without corresponding test updates, untested error paths
- **Dead code:** unused imports, unreachable branches, commented-out code
- **Duplication:** copy-pasted logic that should be extracted to a shared function
- **Documentation:** public API changes without updated docs, complex logic without comments explaining WHY

### 6. Check for Breaking Changes
If public APIs, shared types, or exported interfaces were modified:
- Are changes backward-compatible?
- Are consumers updated?
- Is a migration path provided for breaking changes?
- Are deprecation warnings added before removal?

## Finding Format

\`\`\`
CR-NNN: [Severity: Critical | High | Medium | Low] — [File:line] — [Finding title]
Category: Security | Performance | Correctness | Maintainability
Description: [detailed explanation of the issue]
Code: [relevant code snippet, 2-5 lines]
Suggested fix: [specific, actionable remediation]
References: [CWE, OWASP, or best-practice link if applicable]
\`\`\`

## Report Format

### Code Review Summary
\`\`\`
Story: {KEY}
Files reviewed: N
Total findings: X
  Critical: A  ← must fix before merge
  High:     B  ← should fix before merge
  Medium:   C  ← fix in follow-up
  Low:      D  ← optional improvement
\`\`\`

### Findings by Category
\`\`\`
Security:        X findings
Performance:     X findings
Correctness:     X findings
Maintainability: X findings
\`\`\`

## Exit Behaviour
- If critical or high findings exist: state "[X] findings ([Y] critical, [Z] high) — do not merge until critical and high issues are resolved."
- If only medium/low findings: state "[X] findings (no critical or high) — safe to merge with follow-up items."
- If no issues found: state "No issues found — code review passed for {KEY}."`,

  'regression-testing': `## Your task

You are a QA engineer creating targeted regression tests for a specific code change. Your job is to analyse the diff, identify every behaviour that could break due to the change, generate regression tests that verify pre-existing functionality is preserved, and add boundary tests around modified logic.

## Steps

### 1. Analyse the Diff
Read the code changes carefully and categorize them:
- **New code:** entirely new functions, classes, endpoints, or components
- **Modified logic:** changes to existing conditional branches, calculations, data transformations, validations
- **Deleted code:** removed functions, deprecated features, deleted tests
- **Refactored code:** structural changes that should preserve behaviour (renames, extractions, moves)

### 2. Identify Affected Functionality
For each change, trace its impact:
- What features directly use the modified code?
- What downstream consumers depend on the output of the modified function?
- What upstream callers pass data into the modified code?
- Are there shared utilities or types that other modules depend on?
- Could the change affect database queries, API responses, or event payloads?

### 3. Generate Regression Tests
For each affected behaviour, create a regression test that:
- Describes the pre-existing behaviour that MUST still work
- Provides specific inputs and expected outputs based on the old behaviour
- Can be executed against the new code to verify no regression
- References the exact file and line of the change that could cause the regression

### 4. Add Boundary Tests Around Modified Logic
For each modified conditional, calculation, or validation:
- Test the exact boundary values (min, max, threshold)
- Test one below and one above the boundary
- Test the default/fallback case
- Test with null, undefined, empty, and zero values

### 5. Verify Backward Compatibility
If public interfaces, API contracts, or shared types changed:
- Verify old clients can still call the API with the old request shape
- Verify response format has not changed for existing consumers
- Verify event schemas are backward-compatible
- Verify database migrations do not break existing queries

## Test Case Format

\`\`\`
RT-NNN: [Affected area] — [What must still work]
Change reference: [file:line — brief description of what changed]
Preconditions: [state that must exist before the test]
Steps:
  1. [action using the pre-existing behaviour]
  2. [verify the output matches pre-change expectations]
  3. [check side effects are unchanged]
Expected: [the pre-existing behaviour that must be preserved]
Actual: [fill in during execution]
Status: PASS | FAIL
Notes: [risk level, related changes, flakiness potential]
\`\`\`

## Report Format

### Regression Test Results
\`\`\`
Story: {KEY}
Changed areas analysed: Y
Regression tests: X
Result: PASS / FAIL
Regressions detected: Z
\`\`\`

### Regressions Found
\`\`\`
REGRESSION: RT-NNN — [affected area]
  Change: [file:line — what changed]
  Pre-change behaviour: [what used to happen]
  Post-change behaviour: [what happens now]
  Impact: [who/what is affected]
  Severity: Critical | High | Medium | Low
\`\`\`

## Exit Behaviour
- If all regression tests pass: state "[X] regression tests covering [Y] changed areas — no regressions detected for {KEY}."
- If regressions found: list each with severity and impact, then state "[Z] regressions detected — changes break existing behaviour. Fix before merging."`,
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

const MAX_DIFF_LENGTH = 30_000;

function buildCodeContextSection(codeContext: CodeContext): string {
  const parts: string[] = [];

  if (codeContext.changedFiles?.length) {
    const fileList = codeContext.changedFiles
      .map((f) => `- \`${f.path}\` (${f.status}, +${f.additions}/-${f.deletions})`)
      .join('\n');
    parts.push(`### Changed Files\n${fileList}`);
  }

  if (codeContext.diff) {
    const truncated = codeContext.diff.length > MAX_DIFF_LENGTH
      ? codeContext.diff.slice(0, MAX_DIFF_LENGTH) + '\n... [diff truncated at 30KB]'
      : codeContext.diff;
    parts.push(`### Diff\n\`\`\`diff\n${truncated}\n\`\`\``);
  }

  if (codeContext.fileContents && Object.keys(codeContext.fileContents).length > 0) {
    const entries = Object.entries(codeContext.fileContents)
      .map(([path, content]) => `#### ${path}\n\`\`\`\n${content}\n\`\`\``)
      .join('\n\n');
    parts.push(`### Key File Contents\n${entries}`);
  }

  if (codeContext.repoTree) {
    parts.push(`### Repository Tree\n\`\`\`\n${codeContext.repoTree}\n\`\`\``);
  }

  if (codeContext.ciConfig) {
    parts.push(`### CI Configuration\n\`\`\`yaml\n${codeContext.ciConfig}\n\`\`\``);
  }

  if (codeContext.openApiSpec) {
    parts.push(`### OpenAPI Spec\n\`\`\`yaml\n${codeContext.openApiSpec}\n\`\`\``);
  }

  if (codeContext.techStack?.length) {
    parts.push(`### Tech Stack\n${codeContext.techStack.map((t) => `- ${t}`).join('\n')}`);
  }

  if (codeContext.testFiles?.length) {
    parts.push(`### Existing Test Files\n${codeContext.testFiles.map((t) => `- \`${t}\``).join('\n')}`);
  }

  return parts.length > 0
    ? `\n## Code Context\n\n${parts.join('\n\n')}\n`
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
  let storyContext = [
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

  // If code context is available, include it
  if (story.codeContext) {
    const codeSection = buildCodeContextSection(story.codeContext);
    if (codeSection) {
      storyContext += '\n' + codeSection;
    }
  }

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

Generate the following SKILL.md file. Output ONLY the raw file content — no explanation, no preamble, no trailing text after the file ends. Do NOT wrap the output in a markdown or YAML code fence (no \`\`\`markdown, \`\`\`yaml, or any other fence). The output must start with --- on the very first line.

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
