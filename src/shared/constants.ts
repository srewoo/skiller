import type { SkillType, AppSettings } from './types';

export const SKILL_LABELS: Record<SkillType, string> = {
  'test-case-generation': 'Test Cases',
  'negative-testing': 'Negative Testing',
  'edge-case-discovery': 'Edge Cases',
  'eval-generation': 'LLM Evals',
  'dataset-generation': 'Test Datasets',
  'risk-analysis': 'Risk Analysis',
  'test-plan': 'Test Plan',
};

export const SKILL_DESCRIPTIONS: Record<SkillType, string> = {
  'test-case-generation': 'Structured positive test cases covering AC',
  'negative-testing': 'Invalid inputs, error states, boundary violations',
  'edge-case-discovery': 'Corner cases, race conditions, extreme values',
  'eval-generation': 'LLM evaluation criteria and scoring rubrics',
  'dataset-generation': 'Synthetic test data sets for automated testing',
  'risk-analysis': 'Risk matrix, failure modes, mitigation strategies',
  'test-plan': 'High-level test strategy and execution plan',
};

export const SKILL_ICONS: Record<SkillType, string> = {
  'test-case-generation': '✓',
  'negative-testing': '✗',
  'edge-case-discovery': '◎',
  'eval-generation': '⚡',
  'dataset-generation': '⊞',
  'risk-analysis': '⚠',
  'test-plan': '≡',
};

export const DEFAULT_SETTINGS: AppSettings = {
  provider: 'anthropic',
  anthropicApiKey: '',
  openaiApiKey: '',
  model: 'claude-sonnet-4-6',
  defaultDepth: 'Standard',
  jiraUrlPattern: 'atlassian.net',
  targetAgents: ['claude-code', 'cursor', 'copilot'],
  theme: 'dark',
};

export const ANTHROPIC_MODELS = [
  { value: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
];

export const OPENAI_MODELS = [
  { value: 'gpt-4o', label: 'GPT-4o' },
  { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
  { value: 'o3', label: 'o3' },
];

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
};

export const MAX_HISTORY_ENTRIES = 20;
