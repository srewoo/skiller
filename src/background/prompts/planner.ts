import type { JiraStoryContext, PlannerResult, SkillType, CodeContext } from '../../shared/types';

function buildCodeContextSummary(code: CodeContext): string {
  const parts: string[] = [];

  if (code.changedFiles?.length) {
    const files = code.changedFiles.map(
      (f) => `  ${f.status.charAt(0).toUpperCase()} ${f.path} (+${f.additions}/-${f.deletions})`
    );
    parts.push(`Changed Files (${code.changedFiles.length}):\n${files.slice(0, 30).join('\n')}`);
  }

  if (code.techStack?.length) {
    parts.push(`Tech Stack: ${code.techStack.join(', ')}`);
  }

  if (code.diff) {
    const truncated = code.diff.length > 8000 ? code.diff.slice(0, 8000) + '\n[truncated]' : code.diff;
    parts.push(`Diff Preview:\n${truncated}`);
  }

  if (code.openApiSpec) {
    parts.push(`OpenAPI Spec Available: yes (${code.openApiSpec.length} chars)`);
  }

  if (code.ciConfig) {
    parts.push(`CI Config Available: yes`);
  }

  if (code.repoTree) {
    const truncated = code.repoTree.length > 3000 ? code.repoTree.slice(0, 3000) + '\n[truncated]' : code.repoTree;
    parts.push(`Repo Tree:\n${truncated}`);
  }

  if (code.fileContents && Object.keys(code.fileContents).length > 0) {
    const entries = Object.entries(code.fileContents);
    // Show key config files in full, source files truncated
    const MAX_PER_FILE = 4000;
    const fileSnippets = entries.slice(0, 10).map(([path, content]) => {
      const truncated = content.length > MAX_PER_FILE
        ? content.slice(0, MAX_PER_FILE) + '\n... [truncated]'
        : content;
      return `── ${path} ──\n${truncated}`;
    });
    parts.push(`Source Files (${entries.length}):\n${fileSnippets.join('\n\n')}`);
  }

  return parts.length > 0 ? `\nCODE CONTEXT:\n${parts.join('\n\n')}\n` : '';
}

export function buildPlannerPrompt(story: JiraStoryContext, customContext?: string): string {
  const customSection = customContext
    ? `\nUSER INSTRUCTION (highest priority — override default rules if there is a conflict):\n${customContext}\n`
    : '';

  const isStructured = story.key !== 'INPUT' && !!story.url;
  const hasCode = !!story.codeContext && (
    (story.codeContext.changedFiles?.length ?? 0) > 0 ||
    !!story.codeContext.diff ||
    Object.keys(story.codeContext.fileContents ?? {}).length > 0
  );
  const platform = story.platform ?? 'jira';

  const inputLabel = platform === 'github' ? 'GITHUB'
    : platform === 'gitlab' ? 'GITLAB'
    : isStructured ? 'JIRA STORY'
    : 'INPUT';

  const codeContextSection = hasCode ? buildCodeContextSummary(story.codeContext!) : '';

  return `You are a senior QA architect analyzing a feature description to recommend the optimal set of AI skill files for automated test generation.

Analyze the following input and return a JSON object with your recommendations.

${inputLabel}:
${isStructured ? `Key: ${story.key}\nTitle: ${story.title}\nType: ${story.type}\n` : `Title: ${story.title}\n`}${platform !== 'manual' && platform !== 'jira' ? `Platform: ${platform}\n` : ''}${story.repo ? `Repository: ${story.repo}\n` : ''}${story.baseBranch ? `Base Branch: ${story.baseBranch}\n` : ''}${story.headBranch ? `Head Branch: ${story.headBranch}\n` : ''}Description: ${story.description || 'Not provided'}
${story.acceptanceCriteria ? `Acceptance Criteria: ${story.acceptanceCriteria}` : ''}
${story.labels.length ? `Labels: ${story.labels.join(', ')}` : ''}
${story.storyPoints != null ? `Story Points: ${story.storyPoints}` : ''}
${story.epicLink ? `Epic Link: ${story.epicLink}` : ''}
${story.status ? `Status: ${story.status}` : ''}
${story.priority ? `Priority: ${story.priority}` : ''}
${story.assignee ? `Assignee: ${story.assignee}` : ''}
${story.components?.length ? `Components: ${story.components.join(', ')}` : ''}
${story.subtasks?.length ? `Subtasks (${story.subtasks.length}):\n${story.subtasks.join('\n')}` : ''}
${story.comments?.length ? `Comments:\n${story.comments.join('\n---\n')}` : ''}
${story.milestone ? `Milestone: ${story.milestone}` : ''}
${story.reviewers?.length ? `Reviewers: ${story.reviewers.join(', ')}` : ''}
${story.ciStatus ? `CI Status: ${story.ciStatus}` : ''}
${codeContextSection}${customSection}
Return ONLY valid JSON matching this exact schema:
{
  "classification": ["API", "UI", "AI-ML", "Integration", "Hybrid"],
  "complexity": "Low" | "Medium" | "High",
  "domains": ["Auth", "Payments", "Search", "Notifications", "DataProcessing", "UserManagement", "Reporting", "Other"],
  "recommendedSkills": [
    {
      "skill": "test-case-generation" | "negative-testing" | "edge-case-discovery" | "eval-generation" | "dataset-generation" | "risk-analysis" | "test-plan" | "api-contract-testing" | "integration-testing" | "code-review" | "regression-testing",
      "depth": "Shallow" | "Standard" | "Deep",
      "reason": "one sentence reason",
      "enabled": true
    }
  ],
  "reasoning": "2-3 sentence overall analysis"
}

Default rules (apply when the user instruction does not specify otherwise):
- Always include "test-case-generation"
- Include "negative-testing" if there are user inputs, API endpoints, or any form of data submission
- Include "edge-case-discovery" for Medium/High complexity
- Include "eval-generation" only for AI/ML features
- Include "risk-analysis" for: High complexity OR Medium complexity with API/Integration/Auth/Payments domains OR any feature touching authentication, payments, data processing, or third-party services
- Include "test-plan" for: High complexity OR Medium complexity with 3+ domains OR features involving multiple services, integrations, or user flows OR epics
- Include "dataset-generation" if the feature involves creating, importing, or processing structured data
- Set depth based on complexity: Low→Shallow, Medium→Standard, High→Deep
- When in doubt, err on the side of including more skill files — it is always better to have coverage than to miss it

CODE-AWARE SKILL RULES (apply ONLY when CODE CONTEXT is available — i.e., GitHub PR, GitLab MR, or repo with code):
- Include "api-contract-testing" if the diff touches API routes, controllers, request/response types, or an OpenAPI spec exists
- Include "integration-testing" if the diff touches database queries, HTTP clients, message queue producers/consumers, or external service integrations
- Include "code-review" for ALL PRs/MRs — always recommend it when code context is available
- Include "regression-testing" for ALL PRs/MRs with code changes — always recommend when changedFiles exist
- If no code context is available, do NOT recommend api-contract-testing, integration-testing, code-review, or regression-testing

REPO ROOT RULES (apply when type is "Repo" and no diff/changedFiles are present):
- A repo root page has no specific feature to test — generate skills for the overall codebase health
- Always include "test-plan" — it serves as an overall QA strategy for the repo
- Always include "risk-analysis" — surface architectural risks and known failure modes
- Include "edge-case-discovery" — explore boundary conditions common to the tech stack
- Do NOT include "negative-testing" unless there is a meaningful description or README with feature details
- Set complexity to "Medium" minimum for repos (they represent a whole codebase, not a trivial change)

FILE VIEW RULES (apply when type is "File" — user is viewing a specific source file):
- The description contains the actual file content. Analyse the code to determine what it does and recommend skills that would test THIS specific file.
- Always include "test-case-generation" — generate tests specifically targeting the functions/classes/logic in this file
- Include "code-review" — review the file for security, performance, maintainability, and correctness issues
- Include "negative-testing" if the file handles user input, API requests, authentication, or external data
- Include "edge-case-discovery" if the file has conditional logic, loops, error handling, or data transformations
- Include "api-contract-testing" if the file defines or handles API routes, endpoints, controllers, or request/response schemas
- Include "integration-testing" if the file calls external services, databases, message queues, or other modules
- Include "risk-analysis" for files touching security (auth, encryption, tokens), payments, or data storage
- Set complexity based on the file's actual logic: simple utility → Low, business logic → Medium, multi-concern orchestrator → High
- Reference specific functions, classes, and patterns from the code in your reasoning

COMPLEXITY GUIDE:
- Low: Single form, one endpoint, simple CRUD, no integrations (e.g. "update user profile name")
- Medium: Multiple inputs, 2+ services, conditional logic, API integrations (e.g. "record meetings without calendar invite")
- High: 3+ services, auth/payments, data pipelines, real-time features, race conditions likely (e.g. "payment processing with multi-currency and fraud detection")

EXAMPLE 1 — Medium complexity API+Integration Jira story:
Input: "As a user, I want to record meetings initiated without a prior calendar invite, so I can capture spontaneous discussions"
Output:
{"classification":["API","Integration"],"complexity":"Medium","domains":["DataProcessing","Integration","Other"],"recommendedSkills":[{"skill":"test-case-generation","depth":"Standard","reason":"Verify all recording initiation flows for scheduled and ad-hoc meetings","enabled":true},{"skill":"negative-testing","depth":"Standard","reason":"Test invalid meeting states, unauthorized recording attempts, and failed bot joins","enabled":true},{"skill":"edge-case-discovery","depth":"Standard","reason":"Concurrent recordings, bot reconnection, network drops mid-recording","enabled":true},{"skill":"risk-analysis","depth":"Standard","reason":"Multiple integration points with calendar and recording services create failure modes","enabled":true},{"skill":"test-plan","depth":"Standard","reason":"Complex multi-service feature requires coordinated test strategy","enabled":true}],"reasoning":"This feature involves calendar integration, bot orchestration, and recording services. Medium complexity due to multiple services and failure scenarios. Needs risk analysis for integration reliability and a test plan for coordinated coverage."}

EXAMPLE 2 — Low complexity UI Jira story:
Input: "As a user, I want to update my display name in profile settings"
Output:
{"classification":["UI"],"complexity":"Low","domains":["UserManagement"],"recommendedSkills":[{"skill":"test-case-generation","depth":"Shallow","reason":"Verify name update saves and displays correctly","enabled":true},{"skill":"negative-testing","depth":"Shallow","reason":"Validate empty names, special characters, and length limits","enabled":true}],"reasoning":"Simple single-field update with minimal backend logic. Low complexity, only needs basic functional and negative testing."}

EXAMPLE 3 — GitHub PR with code context:
Input: GitHub PR "Add rate limiting middleware to auth endpoints" with diff showing changes to auth controller, new middleware file, package.json adding rate-limiter-flexible
Output:
{"classification":["API","Integration"],"complexity":"Medium","domains":["Auth","Other"],"recommendedSkills":[{"skill":"test-case-generation","depth":"Standard","reason":"Verify rate limiting triggers correctly at configured thresholds","enabled":true},{"skill":"negative-testing","depth":"Standard","reason":"Test bypass attempts, header spoofing, and distributed attack patterns","enabled":true},{"skill":"api-contract-testing","depth":"Standard","reason":"Auth endpoints changed — validate request/response schemas and new rate-limit headers","enabled":true},{"skill":"integration-testing","depth":"Standard","reason":"Rate limiter depends on Redis store — test connection failures and data consistency","enabled":true},{"skill":"code-review","depth":"Standard","reason":"Security-critical middleware change requires thorough review for bypass vulnerabilities","enabled":true},{"skill":"regression-testing","depth":"Standard","reason":"Auth endpoint changes could break existing login/signup flows","enabled":true},{"skill":"risk-analysis","depth":"Standard","reason":"Rate limiting misconfiguration could lock out legitimate users or fail to stop attacks","enabled":true}],"reasoning":"This PR adds security middleware to authentication endpoints. Code context shows Redis dependency and route handler changes. High coverage needed: contract tests for API changes, integration tests for Redis, regression tests for existing auth flows, and code review for security."}

USER INSTRUCTION OVERRIDE RULES (these take precedence over defaults above):
- If the user says "single skill file", "only one skill", or "just [skill]" → include ONLY that one skill
- If the user says "generate test case" or "test case only" → include ONLY "test-case-generation"
- If the user specifies skill names explicitly → include ONLY those skills
- If the user says "all skills" → include all relevant skills per default rules
- If the user specifies a depth ("shallow", "standard", "deep") → apply that depth to all recommended skills
- Honour the user's phrasing as literally as possible

Return ONLY the JSON, no markdown, no explanation.`;
}

export function parsePlannerResponse(text: string, storyKey: string): PlannerResult {
  const clean = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  let parsed: {
    classification: string[];
    complexity: 'Low' | 'Medium' | 'High';
    domains: string[];
    recommendedSkills: {
      skill: SkillType;
      depth: 'Shallow' | 'Standard' | 'Deep';
      reason: string;
      enabled: boolean;
    }[];
    reasoning: string;
  };

  try {
    parsed = JSON.parse(clean) as typeof parsed;
  } catch {
    return {
      storyKey,
      classification: ['UI'],
      complexity: 'Medium',
      domains: ['Other'],
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: 'Core test coverage for all user stories', enabled: true },
        { skill: 'negative-testing', depth: 'Standard', reason: 'Validate error handling and invalid inputs', enabled: true },
      ],
      reasoning: 'Unable to parse AI response, using default recommendations.',
    };
  }

  return {
    storyKey,
    classification: parsed.classification ?? [],
    complexity: parsed.complexity ?? 'Medium',
    domains: parsed.domains ?? [],
    recommendedSkills: parsed.recommendedSkills ?? [],
    reasoning: parsed.reasoning ?? '',
  };
}
