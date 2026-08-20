import type {
  AppState,
  AppScreen,
  JiraStoryContext,
  PlannerResult,
  SkillRecommendation,
  SkillTemplate,
  SkillType,
  TokenUsage,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';

/** Remove a wrapping ```markdown / ```yaml / ``` fence that the LLM may add. */
function stripOuterFence(content: string): string {
  const match = content.match(/^```[a-z]*\n([\s\S]*?)\n?```\s*$/);
  return match ? match[1] : content;
}

export type Action =
  | { type: 'SET_SCREEN'; screen: AppScreen }
  | { type: 'SET_STORY'; story: JiraStoryContext }
  | { type: 'SET_PLANNER_RESULT'; result: PlannerResult }
  | { type: 'START_GENERATING' }
  | { type: 'SKILL_STREAM_CHUNK'; skill: SkillType; filename: string; chunk: string; reset: boolean }
  | { type: 'SKILL_REPAIRING'; skill: SkillType; filename: string; score: number }
  | { type: 'SKILL_COMPLETE'; skill: SkillType; filename: string; error?: string; tokenUsage?: TokenUsage; validationWarnings?: string[]; qualityScore?: number; repaired?: boolean }
  | { type: 'ALL_SKILLS_COMPLETE' }
  | { type: 'TOGGLE_SKILL'; skill: SkillType }
  | { type: 'SET_SKILL_DEPTH'; skill: SkillType; depth: 'Shallow' | 'Standard' | 'Deep' }
  | { type: 'SET_INCLUDE_COMMENTS'; value: boolean }
  | { type: 'SET_INCLUDE_LINKED'; value: boolean }
  | { type: 'SET_CUSTOM_CONTEXT'; value: string }
  // `screen` moves and reports in one action. Dispatching SET_ERROR followed by
  // SET_SCREEN cannot work: SET_SCREEN clears `error`, so the message the user
  // needs is wiped in the same batch that navigates them away from it.
  | { type: 'SET_ERROR'; error: string; screen?: AppScreen }
  | { type: 'CANCEL_PLANNING' }
  | { type: 'CANCEL_GENERATION' }
  | { type: 'RETRY_SKILL'; skill: SkillType }
  | { type: 'APPLY_TEMPLATE'; template: SkillTemplate }
  | { type: 'ADD_SKILL'; skill: SkillType; label: string; depth: 'Shallow' | 'Standard' | 'Deep' }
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
          filename: `${action.result.storyKey.toLowerCase().replace(/[/\\]/g, '-')}-${s.skill}.skill.md`,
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

    case 'SKILL_REPAIRING': {
      return {
        ...state,
        skillFiles: state.skillFiles.map((f) => {
          if (f.type !== action.skill) return f;
          return { ...f, status: 'repairing', qualityScore: action.score };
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
            content: action.error ? f.content : stripOuterFence(f.content ?? ''),
            streamingContent: undefined,
            errorMessage: action.error,
            tokenUsage: action.tokenUsage,
            validationWarnings: action.validationWarnings,
            qualityScore: action.qualityScore,
            repaired: action.repaired,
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
      return { ...state, error: action.error, screen: action.screen ?? state.screen };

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

    case 'APPLY_TEMPLATE': {
      const tpl = action.template;

      // Build updated skills: for each template skill, update depth/enable; disable others
      const existing = state.plannerResult?.recommendedSkills ?? [];
      const existingIds = new Set(existing.map((s) => s.skill));

      const updated: SkillRecommendation[] = existing.map((s) =>
        tpl.skills.includes(s.skill)
          ? { ...s, enabled: true, depth: tpl.defaultDepth }
          : { ...s, enabled: false }
      );

      // Add template skills not already in the list
      for (const skillId of tpl.skills) {
        if (!existingIds.has(skillId)) {
          updated.push({
            skill: skillId,
            depth: tpl.defaultDepth,
            reason: `From template: ${tpl.name}`,
            enabled: true,
          });
        }
      }

      const plannerResult: PlannerResult = state.plannerResult
        ? { ...state.plannerResult, recommendedSkills: updated }
        : {
            storyKey: state.storyContext?.key ?? 'template',
            classification: [],
            complexity: 'Medium',
            domains: [],
            recommendedSkills: tpl.skills.map((s) => ({
              skill: s,
              depth: tpl.defaultDepth,
              reason: `From template: ${tpl.name}`,
              enabled: true,
            })),
            reasoning: `Applied template: ${tpl.name}`,
          };

      const key = (state.storyContext?.key ?? 'template').toLowerCase().replace(/[/\\]/g, '-');
      const skillFiles = plannerResult.recommendedSkills.map((s) => {
        const prev = state.skillFiles.find((f) => f.type === s.skill);
        return prev ?? {
          type: s.skill,
          filename: `${key}-${s.skill}.skill.md`,
          content: '',
          status: 'pending' as const,
        };
      });

      return {
        ...state,
        screen: 'skill-plan-review',
        plannerResult,
        skillFiles,
        includeComments: tpl.includeComments,
        includeLinkedIssues: tpl.includeLinkedIssues,
        customContext: tpl.customContext || state.customContext,
        error: undefined,
      };
    }

    case 'ADD_SKILL': {
      if (!state.plannerResult) return state;
      const { skill, label, depth } = action;

      // If already in the list, just toggle it on
      if (state.plannerResult.recommendedSkills.find((s) => s.skill === skill)) {
        return {
          ...state,
          plannerResult: {
            ...state.plannerResult,
            recommendedSkills: state.plannerResult.recommendedSkills.map((s) =>
              s.skill === skill ? { ...s, enabled: true, depth } : s
            ),
          },
        };
      }

      const key = (state.storyContext?.key ?? 'story').toLowerCase().replace(/[/\\]/g, '-');
      return {
        ...state,
        plannerResult: {
          ...state.plannerResult,
          recommendedSkills: [
            ...state.plannerResult.recommendedSkills,
            { skill, depth, reason: `Custom skill: ${label}`, enabled: true },
          ],
        },
        skillFiles: [
          ...state.skillFiles,
          {
            type: skill,
            label,
            filename: `${key}-${skill}.skill.md`,
            content: '',
            status: 'pending' as const,
          },
        ],
      };
    }

    case 'RESET':
      return { ...initialState };

    default:
      return state;
  }
}
