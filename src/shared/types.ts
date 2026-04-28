// ── Source Platform ──────────────────────────────────────────────────────────

export type Platform = 'jira' | 'github' | 'gitlab' | 'manual';

export type SourceItemType =
  | 'Story' | 'Epic' | 'Task' | 'Bug'       // Jira
  | 'PR' | 'Issue' | 'MR'                    // GitHub / GitLab item
  | 'Repo'                                   // GitHub / GitLab repo root
  | 'File';                                  // GitHub / GitLab file view

// ── Code Context (populated from GitHub/GitLab) ─────────────────────────────

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  patch?: string;
}

export interface CodeContext {
  diff?: string;
  changedFiles?: ChangedFile[];
  fileContents?: Record<string, string>;
  repoTree?: string;
  ciConfig?: string;
  openApiSpec?: string;
  testFiles?: string[];
  techStack?: string[];
}

// ── Unified Source Context (backward-compatible with JiraStoryContext) ───────

export interface JiraStoryContext {
  // Identity
  key: string;
  title: string;
  url: string;

  // Platform
  platform?: Platform;
  type: SourceItemType;

  // Story / Issue fields
  description: string;
  acceptanceCriteria: string;
  labels: string[];
  storyPoints?: number;
  sprint?: string;
  epicLink?: string;
  comments?: string[];
  linkedIssues?: string[];
  assignee?: string;
  status?: string;
  priority?: string;
  components?: string[];
  subtasks?: string[];

  // Code context (GitHub/GitLab)
  repo?: string;
  baseBranch?: string;
  headBranch?: string;
  reviewers?: string[];
  ciStatus?: string;
  milestone?: string;
  codeContext?: CodeContext;
}

// ── Planner ─────────────────────────────────────────────────────────────────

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

// ── Skill Types ─────────────────────────────────────────────────────────────

export type SkillType =
  // Story-based (original)
  | 'test-case-generation'
  | 'negative-testing'
  | 'edge-case-discovery'
  | 'eval-generation'
  | 'dataset-generation'
  | 'risk-analysis'
  | 'test-plan'
  // Code-aware
  | 'api-contract-testing'
  | 'integration-testing'
  | 'code-review'
  | 'regression-testing'
  // Specialised (story- or code-driven)
  | 'performance-testing'
  | 'accessibility-testing'
  | 'visual-regression';

// ── Generated Files ─────────────────────────────────────────────────────────

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface GeneratedSkillFile {
  type: SkillType;
  label?: string; // Custom skills carry their display label here
  filename: string;
  content: string;
  status: 'pending' | 'generating' | 'repairing' | 'done' | 'error';
  streamingContent?: string;
  errorMessage?: string;
  tokenUsage?: TokenUsage;
  validationWarnings?: string[];
  qualityScore?: number;
  repaired?: boolean;
}

// ── Custom Skill Definitions (user-created) ─────────────────────────────────

export interface CustomSkillDefinition {
  id: string;
  label: string;
  description: string;
  icon: string;
  allowedTools: string;
  promptTemplate: string;
  category: string;
}

// ── Team Templates ──────────────────────────────────────────────────────────

export interface SkillTemplate {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  skills: SkillType[];
  defaultDepth: 'Shallow' | 'Standard' | 'Deep';
  customContext: string;
  includeComments: boolean;
  includeLinkedIssues: boolean;
}

// ── Settings ────────────────────────────────────────────────────────────────

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  provider: 'anthropic' | 'openai' | 'gemini';
  anthropicApiKey: string;
  openaiApiKey: string;
  geminiApiKey: string;
  githubPat: string;
  gitlabPat: string;
  model: string;
  defaultDepth: 'Shallow' | 'Standard' | 'Deep';
  jiraUrlPattern: string;
  targetAgents: string[];
  theme: ThemeMode;
  customSkills: CustomSkillDefinition[];
  templates: SkillTemplate[];
}

// ── App State ───────────────────────────────────────────────────────────────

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
  | 'settings'
  | 'custom-skills'
  | 'templates';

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

// ── History ─────────────────────────────────────────────────────────────────

export interface HistoryEntry {
  id: string;
  generatedAt: string;
  storyKey: string;
  storyTitle: string;
  platform?: Platform;
  skillFiles: GeneratedSkillFile[];
}

// ── Messages ────────────────────────────────────────────────────────────────

export type MessageType =
  | 'JIRA_CONTEXT_EXTRACTED'
  | 'GITHUB_CONTEXT_EXTRACTED'
  | 'GITLAB_CONTEXT_EXTRACTED'
  | 'RUN_PLANNER'
  | 'PLANNER_RESULT'
  | 'GENERATE_SKILLS'
  | 'SKILL_STREAM_CHUNK'
  | 'SKILL_REPAIRING'
  | 'SKILL_COMPLETE'
  | 'ALL_SKILLS_COMPLETE'
  | 'REPO_SYNC'
  | 'REPO_SYNC_RESULT'
  | 'ERROR'
  | 'GET_PAGE_CONTEXT';

export interface ChromeMessage {
  type: MessageType;
  payload?: unknown;
}
