import type { SkillType, AppSettings } from './types';

export const SKILL_LABELS: Record<SkillType, string> = {
  'requirements-analysis': 'Requirements Analysis',
  'test-case-generation': 'Test Cases',
  'negative-testing': 'Negative Testing',
  'edge-case-discovery': 'Edge Cases',
  'eval-generation': 'LLM Evals',
  'dataset-generation': 'Test Datasets',
  'risk-analysis': 'Risk Analysis',
  'test-plan': 'Test Plan',
  'api-contract-testing': 'API Contracts',
  'integration-testing': 'Integration Tests',
  'code-review': 'Code Review',
  'regression-testing': 'Regression Tests',
  'performance-testing': 'Performance & Load',
  'accessibility-testing': 'Accessibility (a11y)',
  'visual-regression': 'Visual Regression',
};

export const SKILL_DESCRIPTIONS: Record<SkillType, string> = {
  'requirements-analysis': 'AC completeness, testability, ambiguity and gaps',
  'test-case-generation': 'Structured positive test cases covering AC',
  'negative-testing': 'Invalid inputs, error states, boundary violations',
  'edge-case-discovery': 'Corner cases, race conditions, extreme values',
  'eval-generation': 'LLM evaluation criteria and scoring rubrics',
  'dataset-generation': 'Synthetic test data sets for automated testing',
  'risk-analysis': 'Risk matrix, failure modes, mitigation strategies',
  'test-plan': 'High-level test strategy and execution plan',
  'api-contract-testing': 'Request/response schema validation and status codes',
  'integration-testing': 'Cross-service and dependency integration tests',
  'code-review': 'Security, performance, and correctness review checklist',
  'regression-testing': 'Targeted tests to guard against regressions',
  'performance-testing': 'Load, soak, spike profiles with p95/p99 SLOs',
  'accessibility-testing': 'WCAG 2.2 AA checks, keyboard, screen reader, contrast',
  'visual-regression': 'Baseline screenshots, viewport matrix, diff thresholds',
};

export const SKILL_ICONS: Record<SkillType, string> = {
  'requirements-analysis': '◇',
  'test-case-generation': '✓',
  'negative-testing': '✗',
  'edge-case-discovery': '◎',
  'eval-generation': '⚡',
  'dataset-generation': '⊞',
  'risk-analysis': '⚠',
  'test-plan': '≡',
  'api-contract-testing': '⇄',
  'integration-testing': '⊕',
  'code-review': '⊘',
  'regression-testing': '↺',
  'performance-testing': '∿',
  'accessibility-testing': '♿',
  'visual-regression': '◐',
};

export const DEFAULT_SETTINGS: AppSettings = {
  provider: 'anthropic',
  anthropicApiKey: '',
  openaiApiKey: '',
  geminiApiKey: '',
  githubPat: '',
  gitlabPat: '',
  model: 'claude-sonnet-4-6',
  defaultDepth: 'Standard',
  jiraUrlPattern: 'atlassian.net',
  targetAgents: ['claude-code', 'cursor', 'copilot'],
  theme: 'dark',
  customSkills: [],
  templates: [],
};

export const ANTHROPIC_MODELS = [
  { value: 'claude-opus-4-7', label: 'Claude Opus 4.7' },
  { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
];

export const OPENAI_MODELS = [
  { value: 'gpt-5', label: 'GPT-5' },
  { value: 'gpt-5-mini', label: 'GPT-5 Mini' },
  { value: 'gpt-4.1', label: 'GPT-4.1' },
  { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
];

export const GEMINI_MODELS = [
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
];

/**
 * Category emitted in generated SKILL.md frontmatter and used by the validator
 * to pick category-specific quality checks. Single source of truth: the
 * generator writes it, the validator reads it — they must not drift.
 */
export const SKILL_CATEGORY: Record<SkillType, string> = {
  'requirements-analysis': 'requirements',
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

export const DEPTH_DESCRIPTIONS = {
  Shallow: 'Quick overview, 5–10 test cases',
  Standard: 'Comprehensive coverage, 15–25 test cases',
  Deep: 'Exhaustive analysis, 30+ test cases with edge cases',
};

export const COMPLEXITY_COLORS = {
  Low: 'text-accent-green',
  Medium: 'text-accent-amber',
  High: 'text-accent-red',
};

export const STORAGE_KEYS = {
  SETTINGS: 'skiller_settings',
  LAST_STORY: 'skiller_last_story',
  HISTORY: 'skiller_history',
  CUSTOM_SKILLS: 'skiller_custom_skills',
  TEMPLATES: 'skiller_templates',
};

export const MAX_HISTORY_ENTRIES = 20;

// Skills that require code context (only recommended when code is available)
export const CODE_AWARE_SKILLS: SkillType[] = [
  'api-contract-testing',
  'integration-testing',
  'code-review',
  'regression-testing',
];
