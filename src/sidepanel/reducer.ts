import type {
  AppState,
  AppScreen,
  JiraStoryContext,
  PlannerResult,
  SkillType,
  TokenUsage,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';

export type Action =
  | { type: 'SET_SCREEN'; screen: AppScreen }
  | { type: 'SET_STORY'; story: JiraStoryContext }
  | { type: 'SET_PLANNER_RESULT'; result: PlannerResult }
  | { type: 'START_GENERATING' }
  | { type: 'SKILL_STREAM_CHUNK'; skill: SkillType; filename: string; chunk: string; reset: boolean }
  | { type: 'SKILL_COMPLETE'; skill: SkillType; filename: string; error?: string; tokenUsage?: TokenUsage; validationWarnings?: string[] }
  | { type: 'ALL_SKILLS_COMPLETE' }
  | { type: 'TOGGLE_SKILL'; skill: SkillType }
  | { type: 'SET_SKILL_DEPTH'; skill: SkillType; depth: 'Shallow' | 'Standard' | 'Deep' }
  | { type: 'SET_INCLUDE_COMMENTS'; value: boolean }
  | { type: 'SET_INCLUDE_LINKED'; value: boolean }
  | { type: 'SET_CUSTOM_CONTEXT'; value: string }
  | { type: 'SET_ERROR'; error: string }
  | { type: 'CANCEL_PLANNING' }
  | { type: 'CANCEL_GENERATION' }
  | { type: 'RETRY_SKILL'; skill: SkillType }
  | { type: 'RESET' };

export const initialState: AppState = {
  screen: 'idle',
  skillFiles: [],
  includeComments: true,
  includeLinkedIssues: true,
  customContext: '',
  settings: DEFAULT_SETTINGS,
};

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_SCREEN':
      return { ...state, screen: action.screen, error: undefined };

    case 'SET_STORY':
      return { ...state, screen: 'story-detected', storyContext: action.story, error: undefined };

    case 'SET_PLANNER_RESULT':
      return {
        ...state,
        screen: 'skill-plan-review',
        plannerResult: action.result,
        skillFiles: action.result.recommendedSkills.map((s) => ({
          type: s.skill,
          filename: `${action.result.storyKey.toLowerCase()}-${s.skill}.skill.md`,
          content: '',
          status: 'pending',
        })),
      };

    case 'START_GENERATING':
      return {
        ...state,
        screen: 'generating',
        skillFiles: state.skillFiles.map((f) => {
          const skill = state.plannerResult?.recommendedSkills.find(
            (s) => s.skill === f.type
          );
          if (!skill?.enabled) return f;
          return { ...f, status: 'generating', streamingContent: '' };
        }),
      };

    case 'SKILL_STREAM_CHUNK': {
      return {
        ...state,
        skillFiles: state.skillFiles.map((f) => {
          if (f.type !== action.skill) return f;
          if (action.reset) {
            return { ...f, status: 'generating', streamingContent: '', content: '' };
          }
          return {
            ...f,
            streamingContent: (f.streamingContent ?? '') + action.chunk,
            content: (f.content ?? '') + action.chunk,
          };
        }),
      };
    }

    case 'SKILL_COMPLETE': {
      return {
        ...state,
        skillFiles: state.skillFiles.map((f) => {
          if (f.type !== action.skill) return f;
          return {
            ...f,
            status: action.error ? 'error' : 'done',
            streamingContent: undefined,
            errorMessage: action.error,
            tokenUsage: action.tokenUsage,
            validationWarnings: action.validationWarnings,
          };
        }),
      };
    }

    case 'ALL_SKILLS_COMPLETE':
      return { ...state, screen: 'results' };

    case 'TOGGLE_SKILL':
      if (!state.plannerResult) return state;
      return {
        ...state,
        plannerResult: {
          ...state.plannerResult,
          recommendedSkills: state.plannerResult.recommendedSkills.map((s) =>
            s.skill === action.skill ? { ...s, enabled: !s.enabled } : s
          ),
        },
      };

    case 'SET_SKILL_DEPTH':
      if (!state.plannerResult) return state;
      return {
        ...state,
        plannerResult: {
          ...state.plannerResult,
          recommendedSkills: state.plannerResult.recommendedSkills.map((s) =>
            s.skill === action.skill ? { ...s, depth: action.depth } : s
          ),
        },
      };

    case 'SET_INCLUDE_COMMENTS':
      return { ...state, includeComments: action.value };

    case 'SET_INCLUDE_LINKED':
      return { ...state, includeLinkedIssues: action.value };

    case 'SET_CUSTOM_CONTEXT':
      return { ...state, customContext: action.value };

    case 'SET_ERROR':
      return { ...state, error: action.error };

    case 'CANCEL_PLANNING':
      return { ...state, screen: 'story-detected', error: undefined };

    case 'CANCEL_GENERATION':
      return { ...state, screen: 'skill-plan-review', error: undefined };

    case 'RETRY_SKILL':
      return {
        ...state,
        screen: 'generating',
        skillFiles: state.skillFiles.map((f) =>
          f.type === action.skill
            ? { ...f, status: 'generating', content: '', streamingContent: '', errorMessage: undefined }
            : f
        ),
      };

    case 'RESET':
      return { ...initialState };

    default:
      return state;
  }
}
