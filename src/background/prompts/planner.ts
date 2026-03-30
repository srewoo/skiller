import type { JiraStoryContext, PlannerResult, SkillType } from '../../shared/types';

export function buildPlannerPrompt(story: JiraStoryContext, customContext?: string): string {
  const customSection = customContext
    ? `\nUSER INSTRUCTION (highest priority — override default rules if there is a conflict):\n${customContext}\n`
    : '';

  const isStructured = story.key !== 'INPUT' && !!story.url;
  const inputLabel = isStructured ? 'JIRA STORY' : 'INPUT';

  return `You are a senior QA architect analyzing a feature description to recommend the optimal set of AI skill files for automated test generation.

Analyze the following input and return a JSON object with your recommendations.

${inputLabel}:
${isStructured ? `Key: ${story.key}\nTitle: ${story.title}\nType: ${story.type}\n` : `Title: ${story.title}\n`}Description: ${story.description || 'Not provided'}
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
${customSection}
Return ONLY valid JSON matching this exact schema:
{
  "classification": ["API", "UI", "AI-ML", "Integration", "Hybrid"],
  "complexity": "Low" | "Medium" | "High",
  "domains": ["Auth", "Payments", "Search", "Notifications", "DataProcessing", "UserManagement", "Reporting", "Other"],
  "recommendedSkills": [
    {
      "skill": "test-case-generation" | "negative-testing" | "edge-case-discovery" | "eval-generation" | "dataset-generation" | "risk-analysis" | "test-plan",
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

COMPLEXITY GUIDE:
- Low: Single form, one endpoint, simple CRUD, no integrations (e.g. "update user profile name")
- Medium: Multiple inputs, 2+ services, conditional logic, API integrations (e.g. "record meetings without calendar invite")
- High: 3+ services, auth/payments, data pipelines, real-time features, race conditions likely (e.g. "payment processing with multi-currency and fraud detection")

EXAMPLE 1 — Medium complexity API+Integration story:
Input: "As a user, I want to record meetings initiated without a prior calendar invite, so I can capture spontaneous discussions"
Output:
{"classification":["API","Integration"],"complexity":"Medium","domains":["DataProcessing","Integration","Other"],"recommendedSkills":[{"skill":"test-case-generation","depth":"Standard","reason":"Verify all recording initiation flows for scheduled and ad-hoc meetings","enabled":true},{"skill":"negative-testing","depth":"Standard","reason":"Test invalid meeting states, unauthorized recording attempts, and failed bot joins","enabled":true},{"skill":"edge-case-discovery","depth":"Standard","reason":"Concurrent recordings, bot reconnection, network drops mid-recording","enabled":true},{"skill":"risk-analysis","depth":"Standard","reason":"Multiple integration points with calendar and recording services create failure modes","enabled":true},{"skill":"test-plan","depth":"Standard","reason":"Complex multi-service feature requires coordinated test strategy","enabled":true}],"reasoning":"This feature involves calendar integration, bot orchestration, and recording services. Medium complexity due to multiple services and failure scenarios. Needs risk analysis for integration reliability and a test plan for coordinated coverage."}

EXAMPLE 2 — Low complexity UI story:
Input: "As a user, I want to update my display name in profile settings"
Output:
{"classification":["UI"],"complexity":"Low","domains":["UserManagement"],"recommendedSkills":[{"skill":"test-case-generation","depth":"Shallow","reason":"Verify name update saves and displays correctly","enabled":true},{"skill":"negative-testing","depth":"Shallow","reason":"Validate empty names, special characters, and length limits","enabled":true}],"reasoning":"Simple single-field update with minimal backend logic. Low complexity, only needs basic functional and negative testing."}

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
