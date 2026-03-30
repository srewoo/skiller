export interface JiraStoryContext {
  key: string;
  title: string;
  type: 'Story' | 'Epic' | 'Task' | 'Bug';
  description: string;
  acceptanceCriteria: string;
  labels: string[];
  storyPoints?: number;
  sprint?: string;
  epicLink?: string;
  comments?: string[];
  linkedIssues?: string[];
  url: string;
  assignee?: string;
  status?: string;
  priority?: string;
  components?: string[];
  subtasks?: string[];
}

export interface PlannerResult {
  storyKey: string;
  classification: string[];
  complexity: 'Low' | 'Medium' | 'High';
  domains: string[];
  recommendedSkills: SkillRecommendation[];
  reasoning: string;
}

export interface SkillRecommendation {
  skill: SkillType;
  depth: 'Shallow' | 'Standard' | 'Deep';
  reason: string;
  enabled: boolean;
}

export type SkillType =
  | 'test-case-generation'
  | 'negative-testing'
  | 'edge-case-discovery'
  | 'eval-generation'
  | 'dataset-generation'
  | 'risk-analysis'
  | 'test-plan';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface GeneratedSkillFile {
  type: SkillType;
  filename: string;
  content: string;
  status: 'pending' | 'generating' | 'done' | 'error';
  streamingContent?: string;
  errorMessage?: string;
  tokenUsage?: TokenUsage;
  validationWarnings?: string[];
}

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  provider: 'anthropic' | 'openai';
  anthropicApiKey: string;
  openaiApiKey: string;
  model: string;
  defaultDepth: 'Shallow' | 'Standard' | 'Deep';
  jiraUrlPattern: string;
  targetAgents: string[];
  theme: ThemeMode;
}

export type AppScreen =
  | 'welcome'
  | 'idle'
  | 'manual-input'
  | 'story-detected'
  | 'planning'
  | 'skill-plan-review'
  | 'generating'
  | 'results'
  | 'history'
  | 'settings';

export interface AppState {
  screen: AppScreen;
  storyContext?: JiraStoryContext;
  plannerResult?: PlannerResult;
  skillFiles: GeneratedSkillFile[];
  includeComments: boolean;
  includeLinkedIssues: boolean;
  customContext: string;
  settings: AppSettings;
  error?: string;
}

export interface HistoryEntry {
  id: string;
  generatedAt: string;
  storyKey: string;
  storyTitle: string;
  skillFiles: GeneratedSkillFile[];
}

export type MessageType =
  | 'JIRA_CONTEXT_EXTRACTED'
  | 'RUN_PLANNER'
  | 'PLANNER_RESULT'
  | 'GENERATE_SKILLS'
  | 'SKILL_STREAM_CHUNK'
  | 'SKILL_COMPLETE'
  | 'ALL_SKILLS_COMPLETE'
  | 'ERROR'
  | 'GET_PAGE_CONTEXT';

export interface ChromeMessage {
  type: MessageType;
  payload?: unknown;
}
