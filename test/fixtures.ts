import type { JiraStoryContext, PlannerResult, AppState } from '../src/shared/types';
import { DEFAULT_SETTINGS } from '../src/shared/constants';

export function makeStory(overrides: Partial<JiraStoryContext> = {}): JiraStoryContext {
  return {
    key: 'TEST-123',
    title: 'My test story',
    type: 'Story',
    description: 'As a user I want to do something',
    acceptanceCriteria: 'Given ... When ... Then ...',
    labels: ['frontend'],
    url: 'https://example.atlassian.net/browse/TEST-123',
    ...overrides,
  };
}

export function makePlannerResult(overrides: Partial<PlannerResult> = {}): PlannerResult {
  return {
    storyKey: 'TEST-123',
    classification: ['UI'],
    complexity: 'Medium',
    domains: ['Other'],
    recommendedSkills: [
      { skill: 'test-case-generation', depth: 'Standard', reason: 'Core coverage', enabled: true },
      { skill: 'negative-testing', depth: 'Standard', reason: 'Error handling', enabled: true },
    ],
    reasoning: 'Standard story requiring functional and negative test coverage.',
    ...overrides,
  };
}

export function makeInitialState(): AppState {
  return {
    screen: 'idle',
    skillFiles: [],
    includeComments: true,
    includeLinkedIssues: true,
    customContext: '',
    settings: DEFAULT_SETTINGS,
  };
}
