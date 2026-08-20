import { describe, it, expect } from 'vitest';
import { reducer, initialState } from '../src/sidepanel/reducer';
import { makeStory, makePlannerResult, makeInitialState } from './fixtures';

describe('reducer — SET_SCREEN', () => {
  it('should update screen and clear error', () => {
    const state = { ...makeInitialState(), error: 'Something went wrong' };
    const next = reducer(state, { type: 'SET_SCREEN', screen: 'settings' });
    expect(next.screen).toBe('settings');
    expect(next.error).toBeUndefined();
  });
});

describe('reducer — SET_STORY', () => {
  it('should set screen to story-detected and store story', () => {
    const story = makeStory();
    const next = reducer(makeInitialState(), { type: 'SET_STORY', story });
    expect(next.screen).toBe('story-detected');
    expect(next.storyContext).toEqual(story);
    expect(next.error).toBeUndefined();
  });

  it('should clear error when a new story is set', () => {
    const state = { ...makeInitialState(), error: 'Old error' };
    const next = reducer(state, { type: 'SET_STORY', story: makeStory() });
    expect(next.error).toBeUndefined();
  });
});

describe('reducer — SET_PLANNER_RESULT', () => {
  it('should set screen to skill-plan-review and create skill files', () => {
    const result = makePlannerResult();
    const next = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result });
    expect(next.screen).toBe('skill-plan-review');
    expect(next.plannerResult).toEqual(result);
    expect(next.skillFiles).toHaveLength(2);
  });

  it('should name files using storyKey and skill type', () => {
    const result = makePlannerResult({ storyKey: 'RE-999' });
    const next = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result });
    expect(next.skillFiles[0].filename).toBe('re-999-test-case-generation.skill.md');
    expect(next.skillFiles[1].filename).toBe('re-999-negative-testing.skill.md');
  });

  it('should set all skill file statuses to pending', () => {
    const result = makePlannerResult();
    const next = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result });
    expect(next.skillFiles.every((f) => f.status === 'pending')).toBe(true);
  });
});

describe('reducer — START_GENERATING', () => {
  it('should set screen to generating', () => {
    const plannerResult = makePlannerResult();
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'START_GENERATING' });
    expect(next.screen).toBe('generating');
  });

  it('should only mark enabled skills as generating', () => {
    const plannerResult = makePlannerResult({
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: '', enabled: true },
        { skill: 'negative-testing', depth: 'Standard', reason: '', enabled: false },
      ],
    });
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'START_GENERATING' });
    const tcg = next.skillFiles.find((f) => f.type === 'test-case-generation');
    const neg = next.skillFiles.find((f) => f.type === 'negative-testing');
    expect(tcg?.status).toBe('generating');
    expect(neg?.status).toBe('pending');
  });
});

describe('reducer — SKILL_STREAM_CHUNK', () => {
  function stateWithGeneratingSkill() {
    const plannerResult = makePlannerResult();
    const s1 = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    return reducer(s1, { type: 'START_GENERATING' });
  }

  it('should append chunk to streamingContent and content', () => {
    const state = stateWithGeneratingSkill();
    const next = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: 'Hello',
      reset: false,
    });
    const file = next.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.streamingContent).toBe('Hello');
    expect(file?.content).toBe('Hello');
  });

  it('should accumulate multiple chunks', () => {
    let state = stateWithGeneratingSkill();
    state = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: 'Hello',
      reset: false,
    });
    state = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: ' World',
      reset: false,
    });
    const file = state.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.content).toBe('Hello World');
  });

  it('should reset content and streamingContent when reset=true', () => {
    let state = stateWithGeneratingSkill();
    state = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: 'Old content',
      reset: false,
    });
    state = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: '',
      reset: true,
    });
    const file = state.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.content).toBe('');
    expect(file?.streamingContent).toBe('');
  });

  it('should not modify other skill files', () => {
    const state = stateWithGeneratingSkill();
    const next = reducer(state, {
      type: 'SKILL_STREAM_CHUNK',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      chunk: 'chunk',
      reset: false,
    });
    const neg = next.skillFiles.find((f) => f.type === 'negative-testing');
    expect(neg?.content).toBe('');
  });
});

describe('reducer — SKILL_COMPLETE', () => {
  function stateWithGeneratingSkill() {
    const plannerResult = makePlannerResult();
    const s1 = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    return reducer(s1, { type: 'START_GENERATING' });
  }

  it('should set status to done on success', () => {
    const state = stateWithGeneratingSkill();
    const next = reducer(state, {
      type: 'SKILL_COMPLETE',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
    });
    const file = next.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.status).toBe('done');
    expect(file?.streamingContent).toBeUndefined();
    expect(file?.errorMessage).toBeUndefined();
  });

  it('should set status to error and store errorMessage on failure', () => {
    const state = stateWithGeneratingSkill();
    const next = reducer(state, {
      type: 'SKILL_COMPLETE',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      error: 'Rate limit exceeded',
    });
    const file = next.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.status).toBe('error');
    expect(file?.errorMessage).toBe('Rate limit exceeded');
  });

  it('should store tokenUsage on completion', () => {
    const state = stateWithGeneratingSkill();
    const next = reducer(state, {
      type: 'SKILL_COMPLETE',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      tokenUsage: { inputTokens: 500, outputTokens: 1200 },
    });
    const file = next.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.tokenUsage).toEqual({ inputTokens: 500, outputTokens: 1200 });
  });
});

describe('reducer — ALL_SKILLS_COMPLETE', () => {
  it('should set screen to results', () => {
    const state = { ...makeInitialState(), screen: 'generating' as const };
    const next = reducer(state, { type: 'ALL_SKILLS_COMPLETE' });
    expect(next.screen).toBe('results');
  });
});

describe('reducer — TOGGLE_SKILL', () => {
  it('should toggle enabled from true to false', () => {
    const plannerResult = makePlannerResult();
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'TOGGLE_SKILL', skill: 'test-case-generation' });
    const skill = next.plannerResult?.recommendedSkills.find((s) => s.skill === 'test-case-generation');
    expect(skill?.enabled).toBe(false);
  });

  it('should toggle enabled from false to true', () => {
    const plannerResult = makePlannerResult({
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: '', enabled: false },
      ],
    });
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'TOGGLE_SKILL', skill: 'test-case-generation' });
    const skill = next.plannerResult?.recommendedSkills.find((s) => s.skill === 'test-case-generation');
    expect(skill?.enabled).toBe(true);
  });

  it('should no-op if plannerResult is absent', () => {
    const state = makeInitialState();
    const next = reducer(state, { type: 'TOGGLE_SKILL', skill: 'test-case-generation' });
    expect(next).toEqual(state);
  });
});

describe('reducer — SET_SKILL_DEPTH', () => {
  it('should update depth for the specified skill', () => {
    const plannerResult = makePlannerResult();
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'SET_SKILL_DEPTH', skill: 'test-case-generation', depth: 'Deep' });
    const skill = next.plannerResult?.recommendedSkills.find((s) => s.skill === 'test-case-generation');
    expect(skill?.depth).toBe('Deep');
  });

  it('should not change other skills', () => {
    const plannerResult = makePlannerResult();
    const state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    const next = reducer(state, { type: 'SET_SKILL_DEPTH', skill: 'test-case-generation', depth: 'Deep' });
    const neg = next.plannerResult?.recommendedSkills.find((s) => s.skill === 'negative-testing');
    expect(neg?.depth).toBe('Standard');
  });
});

describe('reducer — CANCEL_PLANNING', () => {
  it('should go back to story-detected and clear error', () => {
    const state = { ...makeInitialState(), screen: 'planning' as const, error: 'oops' };
    const next = reducer(state, { type: 'CANCEL_PLANNING' });
    expect(next.screen).toBe('story-detected');
    expect(next.error).toBeUndefined();
  });
});

describe('reducer — CANCEL_GENERATION', () => {
  it('should go back to skill-plan-review and clear error', () => {
    const state = { ...makeInitialState(), screen: 'generating' as const, error: 'oops' };
    const next = reducer(state, { type: 'CANCEL_GENERATION' });
    expect(next.screen).toBe('skill-plan-review');
    expect(next.error).toBeUndefined();
  });
});

describe('reducer — RETRY_SKILL', () => {
  it('should reset the failed skill and switch to generating screen', () => {
    const plannerResult = makePlannerResult();
    let state = reducer(makeInitialState(), { type: 'SET_PLANNER_RESULT', result: plannerResult });
    state = reducer(state, { type: 'START_GENERATING' });
    state = reducer(state, {
      type: 'SKILL_COMPLETE',
      skill: 'test-case-generation',
      filename: 'test.skill.md',
      error: 'Rate limit',
    });
    const next = reducer(state, { type: 'RETRY_SKILL', skill: 'test-case-generation' });
    expect(next.screen).toBe('generating');
    const file = next.skillFiles.find((f) => f.type === 'test-case-generation');
    expect(file?.status).toBe('generating');
    expect(file?.content).toBe('');
    expect(file?.errorMessage).toBeUndefined();
  });
});

describe('reducer — SET_INCLUDE_COMMENTS / SET_INCLUDE_LINKED / SET_CUSTOM_CONTEXT', () => {
  it('should update includeComments', () => {
    const next = reducer(makeInitialState(), { type: 'SET_INCLUDE_COMMENTS', value: false });
    expect(next.includeComments).toBe(false);
  });

  it('should update includeLinkedIssues', () => {
    const next = reducer(makeInitialState(), { type: 'SET_INCLUDE_LINKED', value: false });
    expect(next.includeLinkedIssues).toBe(false);
  });

  it('should update customContext', () => {
    const next = reducer(makeInitialState(), { type: 'SET_CUSTOM_CONTEXT', value: 'my context' });
    expect(next.customContext).toBe('my context');
  });
});

describe('reducer — SET_ERROR', () => {
  it('should store the error string', () => {
    const next = reducer(makeInitialState(), { type: 'SET_ERROR', error: 'API failure' });
    expect(next.error).toBe('API failure');
  });
});

describe('reducer — RESET', () => {
  it('should restore to initial state', () => {
    const plannerResult = makePlannerResult();
    let state = reducer(makeInitialState(), { type: 'SET_STORY', story: makeStory() });
    state = reducer(state, { type: 'SET_PLANNER_RESULT', result: plannerResult });
    state = reducer(state, { type: 'SET_ERROR', error: 'some error' });
    const next = reducer(state, { type: 'RESET' });
    expect(next).toEqual(initialState);
  });
});

describe('reducer — unknown action', () => {
  it('should return state unchanged', () => {
    const state = makeInitialState();
    // @ts-expect-error — testing unknown action
    const next = reducer(state, { type: 'UNKNOWN_ACTION' });
    expect(next).toBe(state);
  });
});

// Regression: SET_SCREEN clears `error`, so dispatching SET_ERROR then
// SET_SCREEN wiped the message in the same batch that navigated away from it —
// every planner failure looked like "spinner, then back to the story screen".
describe('SET_ERROR reports and navigates atomically', () => {
  it('keeps the error when it also changes screen', () => {
    const state = reducer({ ...initialState, screen: 'planning' }, {
      type: 'SET_ERROR',
      error: 'Invalid API key',
      screen: 'story-detected',
    });
    expect(state.screen).toBe('story-detected');
    expect(state.error).toBe('Invalid API key');
  });

  it('leaves the screen alone when none is given', () => {
    const state = reducer({ ...initialState, screen: 'results' }, {
      type: 'SET_ERROR',
      error: 'Push failed',
    });
    expect(state.screen).toBe('results');
    expect(state.error).toBe('Push failed');
  });

  it('is wiped by an explicit later navigation', () => {
    const errored = reducer(initialState, { type: 'SET_ERROR', error: 'boom', screen: 'story-detected' });
    expect(reducer(errored, { type: 'SET_SCREEN', screen: 'idle' }).error).toBeUndefined();
  });
});
