import { useCallback, useReducer, useEffect } from 'react';
import type { JiraStoryContext, PlannerResult, SkillType, GeneratedSkillFile, SkillTemplate, TokenUsage } from '../shared/types';
import { reducer, initialState } from './reducer';
import { useMessages } from './hooks/useMessages';
import { useSettings } from './hooks/useStorage';
import Header from './components/Header';
import WelcomeScreen from './components/WelcomeScreen';
import IdleScreen from './components/IdleScreen';
import StoryDetectedScreen from './components/StoryDetectedScreen';
import PlanningScreen from './components/PlanningScreen';
import SkillPlanReviewScreen from './components/SkillPlanReviewScreen';
import GeneratingScreen from './components/GeneratingScreen';
import ResultsScreen from './components/ResultsScreen';
import SettingsScreen from './components/SettingsScreen';
import ManualInputScreen from './components/ManualInputScreen';
import HistoryScreen from './components/HistoryScreen';
import CustomSkillEditor from './components/CustomSkillEditor';
import TemplateManager from './components/TemplateManager';
import { useHistory } from './hooks/useHistory';

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { settings, saveSettings, isLoaded } = useSettings();
  const { entries: historyEntries, saveEntry: saveHistoryEntry, clearHistory } = useHistory();

  // Apply theme class to document root, honouring system preference when theme === 'system'
  useEffect(() => {
    const root = document.documentElement;

    const applyTheme = (prefersDark: boolean) => {
      if (prefersDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    };

    if (settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      applyTheme(mq.matches);
      const handler = (e: MediaQueryListEvent) => applyTheme(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }

    applyTheme(settings.theme === 'dark');
  }, [settings.theme]);

  // Save to history when generation completes
  useEffect(() => {
    if (state.screen === 'results' && state.storyContext) {
      saveHistoryEntry(state.storyContext.key, state.storyContext.title, state.skillFiles);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen]);

  // On first load: redirect to welcome if no API key is set
  useEffect(() => {
    if (!isLoaded) return;
    const hasKey = settings.provider === 'anthropic'
      ? !!settings.anthropicApiKey
      : settings.provider === 'gemini'
        ? !!settings.geminiApiKey
        : !!settings.openaiApiKey;
    if (!hasKey && state.screen === 'idle') {
      dispatch({ type: 'SET_SCREEN', screen: 'welcome' });
    }
  }, [isLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for background messages
  const handleMessage = useCallback(
    (message: { type: string; payload?: unknown }) => {
      switch (message.type) {
        case 'JIRA_CONTEXT_EXTRACTED':
        case 'GITHUB_CONTEXT_EXTRACTED':
        case 'GITLAB_CONTEXT_EXTRACTED': {
          const story = message.payload as JiraStoryContext;
          if (
            state.screen === 'idle' ||
            (state.screen === 'story-detected' &&
              state.storyContext?.key !== story.key)
          ) {
            dispatch({ type: 'SET_STORY', story });
          }
          break;
        }

        case 'PLANNER_RESULT': {
          dispatch({
            type: 'SET_PLANNER_RESULT',
            result: message.payload as PlannerResult,
          });
          break;
        }

        case 'SKILL_STREAM_CHUNK': {
          const p = message.payload as {
            skill: SkillType;
            filename: string;
            chunk: string;
            reset: boolean;
          };
          dispatch({
            type: 'SKILL_STREAM_CHUNK',
            skill: p.skill,
            filename: p.filename,
            chunk: p.chunk,
            reset: p.reset,
          });
          break;
        }

        case 'SKILL_REPAIRING': {
          const p = message.payload as {
            skill: SkillType;
            filename: string;
            score: number;
          };
          dispatch({
            type: 'SKILL_REPAIRING',
            skill: p.skill,
            filename: p.filename,
            score: p.score,
          });
          break;
        }

        case 'SKILL_COMPLETE': {
          const p = message.payload as {
            skill: SkillType;
            filename: string;
            error?: string;
            tokenUsage?: TokenUsage;
            validationWarnings?: string[];
            qualityScore?: number;
            repaired?: boolean;
          };
          dispatch({
            type: 'SKILL_COMPLETE',
            skill: p.skill,
            filename: p.filename,
            error: p.error,
            tokenUsage: p.tokenUsage,
            validationWarnings: p.validationWarnings,
            qualityScore: p.qualityScore,
            repaired: p.repaired,
          });
          break;
        }

        case 'ALL_SKILLS_COMPLETE':
          dispatch({ type: 'ALL_SKILLS_COMPLETE' });
          break;

        case 'ERROR': {
          const p = message.payload as { error: string };
          dispatch({ type: 'SET_ERROR', error: p.error });
          dispatch({ type: 'SET_SCREEN', screen: 'skill-plan-review' });
          break;
        }
      }
    },
    [state.screen, state.storyContext?.key]
  );

  useMessages(handleMessage);

  // ─── Actions ────────────────────────────────────────────────────────────────

  const handleAnalyze = useCallback(async () => {
    if (!state.storyContext) return;
    dispatch({ type: 'SET_SCREEN', screen: 'planning' });

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'RUN_PLANNER',
        payload: { story: state.storyContext, customContext: state.customContext },
      }) as { success: boolean; data?: PlannerResult; error?: string };

      if (response.success && response.data) {
        dispatch({ type: 'SET_PLANNER_RESULT', result: response.data });
      } else {
        dispatch({ type: 'SET_ERROR', error: response.error ?? 'Planning failed' });
        dispatch({ type: 'SET_SCREEN', screen: 'story-detected' });
      }
    } catch (err: unknown) {
      dispatch({ type: 'SET_ERROR', error: String(err) });
      dispatch({ type: 'SET_SCREEN', screen: 'story-detected' });
    }
  }, [state.storyContext]);

  const handleGenerate = useCallback(() => {
    if (!state.plannerResult || !state.storyContext) return;
    const enabledSkills = state.plannerResult.recommendedSkills.filter(
      (s) => s.enabled
    );
    if (enabledSkills.length === 0) return;

    dispatch({ type: 'START_GENERATING' });

    chrome.runtime.sendMessage({
      type: 'GENERATE_SKILLS',
      payload: {
        story: state.storyContext,
        skills: state.plannerResult.recommendedSkills,
        customContext: state.customContext,
        includeComments: state.includeComments,
        includeLinkedIssues: state.includeLinkedIssues,
        classification: state.plannerResult.classification,
        customSkillDefs: settings.customSkills ?? [],
      },
    });
  }, [state.plannerResult, state.storyContext, state.customContext, state.includeComments, state.includeLinkedIssues, settings.customSkills]);

  const handleRefreshStory = useCallback(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    const response = await chrome.runtime.sendMessage({
      type: 'GET_PAGE_CONTEXT',
      payload: { tabId: tab.id, url: tab.url },
    }) as { success: boolean; data?: JiraStoryContext };

    if (response.success && response.data) {
      dispatch({ type: 'SET_STORY', story: response.data });
    }
  }, []);

  const handleCancelPlanning = useCallback(() => {
    chrome.runtime.sendMessage({ type: 'CANCEL_PLANNER' });
    dispatch({ type: 'CANCEL_PLANNING' });
  }, []);

  const handleCancelGeneration = useCallback(() => {
    chrome.runtime.sendMessage({ type: 'CANCEL_GENERATION' });
    dispatch({ type: 'CANCEL_GENERATION' });
  }, []);

  const handleRetrySkill = useCallback((file: GeneratedSkillFile) => {
    if (!state.plannerResult || !state.storyContext) return;
    const skillRec = state.plannerResult.recommendedSkills.find((s) => s.skill === file.type);
    if (!skillRec) return;

    dispatch({ type: 'RETRY_SKILL', skill: file.type });

    chrome.runtime.sendMessage({
      type: 'GENERATE_SKILLS',
      payload: {
        story: state.storyContext,
        skills: [{ ...skillRec, enabled: true }],
        customContext: state.customContext,
        includeComments: state.includeComments,
        includeLinkedIssues: state.includeLinkedIssues,
        classification: state.plannerResult.classification,
        customSkillDefs: settings.customSkills ?? [],
      },
    });
  }, [state.plannerResult, state.storyContext, state.customContext, state.includeComments, state.includeLinkedIssues, settings.customSkills]);

  // After saving settings, if we came from welcome, go to idle
  const handleSaveSettings = useCallback(async (s: typeof settings) => {
    await saveSettings(s);
    if (state.screen === 'settings') {
      const hasKey = s.provider === 'anthropic' ? !!s.anthropicApiKey : s.provider === 'gemini' ? !!s.geminiApiKey : !!s.openaiApiKey;
      if (hasKey) {
        dispatch({ type: 'SET_SCREEN', screen: 'idle' });
      }
    }
  }, [saveSettings, state.screen]);

  // ─── Render ─────────────────────────────────────────────────────────────────

  const renderScreen = () => {
    switch (state.screen) {
      case 'welcome':
        return (
          <WelcomeScreen
            onGoToSettings={() => dispatch({ type: 'SET_SCREEN', screen: 'settings' })}
          />
        );

      case 'idle':
        return (
          <IdleScreen
            onRefresh={handleRefreshStory}
            onManualEntry={() => dispatch({ type: 'SET_SCREEN', screen: 'manual-input' })}
            onHistory={historyEntries.length > 0 ? () => dispatch({ type: 'SET_SCREEN', screen: 'history' }) : undefined}
          />
        );

      case 'manual-input':
        return (
          <ManualInputScreen
            onSubmit={(story) => dispatch({ type: 'SET_STORY', story })}
            onBack={() => dispatch({ type: 'SET_SCREEN', screen: 'idle' })}
          />
        );

      case 'story-detected':
        return (
          <StoryDetectedScreen
            story={state.storyContext!}
            error={state.error}
            onAnalyze={handleAnalyze}
            onRefresh={handleRefreshStory}
            includeComments={state.includeComments}
            includeLinkedIssues={state.includeLinkedIssues}
            customContext={state.customContext}
            onToggleComments={(v) => dispatch({ type: 'SET_INCLUDE_COMMENTS', value: v })}
            onToggleLinked={(v) => dispatch({ type: 'SET_INCLUDE_LINKED', value: v })}
            onCustomContextChange={(v) => dispatch({ type: 'SET_CUSTOM_CONTEXT', value: v })}
          />
        );

      case 'planning':
        return <PlanningScreen story={state.storyContext!} onCancel={handleCancelPlanning} />;

      case 'skill-plan-review':
        return (
          <SkillPlanReviewScreen
            story={state.storyContext!}
            plannerResult={state.plannerResult!}
            error={state.error}
            onGenerate={handleGenerate}
            onBack={() => dispatch({ type: 'SET_SCREEN', screen: 'story-detected' })}
            onToggleSkill={(skill) => dispatch({ type: 'TOGGLE_SKILL', skill })}
            onSetDepth={(skill, depth) => dispatch({ type: 'SET_SKILL_DEPTH', skill, depth })}
            customSkills={settings.customSkills ?? []}
            onAddSkill={(skill, label, depth) => dispatch({ type: 'ADD_SKILL', skill, label, depth })}
          />
        );

      case 'generating':
        return (
          <GeneratingScreen
            skillFiles={state.skillFiles}
            plannerResult={state.plannerResult!}
            onCancel={handleCancelGeneration}
          />
        );

      case 'results':
        return (
          <ResultsScreen
            story={state.storyContext!}
            skillFiles={state.skillFiles}
            onReset={() => dispatch({ type: 'RESET' })}
            onRegenerate={() => dispatch({ type: 'SET_SCREEN', screen: 'skill-plan-review' })}
            onRetrySkill={handleRetrySkill}
            onHistory={() => dispatch({ type: 'SET_SCREEN', screen: 'history' })}
          />
        );

      case 'history':
        return (
          <HistoryScreen
            entries={historyEntries}
            onBack={() => dispatch({ type: 'SET_SCREEN', screen: state.storyContext ? 'story-detected' : 'idle' })}
            onClear={clearHistory}
            onReuse={(entry) => {
              const story = { key: entry.storyKey, title: entry.storyTitle } as JiraStoryContext;
              dispatch({ type: 'SET_STORY', story: { ...story, type: 'Story', description: '', acceptanceCriteria: '', labels: [], url: '' } });
            }}
          />
        );

      case 'settings':
        return (
          <SettingsScreen
            settings={settings}
            onSave={handleSaveSettings}
            onBack={() => {
              const prevScreen = state.storyContext ? 'story-detected' : 'idle';
              dispatch({ type: 'SET_SCREEN', screen: prevScreen });
            }}
          />
        );

      case 'custom-skills':
        return (
          <CustomSkillEditor
            customSkills={settings.customSkills ?? []}
            onSave={async (skills) => {
              await saveSettings({ ...settings, customSkills: skills });
            }}
            onBack={() => dispatch({ type: 'SET_SCREEN', screen: 'settings' })}
          />
        );

      case 'templates':
        return (
          <TemplateManager
            templates={settings.templates ?? []}
            onSave={async (templates) => {
              await saveSettings({ ...settings, templates });
            }}
            onApply={(template: SkillTemplate) => {
              dispatch({ type: 'APPLY_TEMPLATE', template });
            }}
            onBack={() => dispatch({ type: 'SET_SCREEN', screen: state.storyContext ? 'story-detected' : 'idle' })}
          />
        );

      default:
        return <IdleScreen onRefresh={handleRefreshStory} onManualEntry={() => dispatch({ type: 'SET_SCREEN', screen: 'manual-input' })} />;
    }
  };

  return (
    <div className="flex flex-col h-screen bg-theme-main text-theme-primary overflow-hidden">
      <Header
        screen={state.screen}
        storyKey={state.storyContext?.key}
        onSettingsClick={() => dispatch({ type: 'SET_SCREEN', screen: 'settings' })}
        onLogoClick={() => dispatch({ type: 'RESET' })}
      />
      <main className="flex-1 overflow-y-auto">
        {renderScreen()}
      </main>
      <footer className="flex items-center justify-center gap-3 px-3 py-2 border-t border-theme shrink-0">
        <button
          onClick={() => window.open(chrome.runtime.getURL('help.html'), '_blank')}
          className="text-[10px] text-theme-muted hover:text-theme-secondary transition-colors flex items-center gap-1 bg-transparent border-none cursor-pointer"
        >
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="8" cy="8" r="7" />
            <path d="M5.5 6a2.5 2.5 0 0 1 5 0c0 1.5-2.5 1.5-2.5 3" />
            <circle cx="8" cy="12" r="0.5" fill="currentColor" stroke="none" />
          </svg>
          Help
        </button>
        <span className="text-[10px] text-theme-muted">·</span>
        <button
          onClick={() => window.open(chrome.runtime.getURL('privacypolicy.html'), '_blank')}
          className="text-[10px] text-theme-muted hover:text-theme-secondary transition-colors flex items-center gap-1 bg-transparent border-none cursor-pointer"
        >
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 1L2 4v4c0 4 2.5 6 6 7 3.5-1 6-3 6-7V4L8 1z" />
          </svg>
          Privacy
        </button>
      </footer>
    </div>
  );
}
