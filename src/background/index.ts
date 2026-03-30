import type { AppSettings, JiraStoryContext, SkillRecommendation } from '../shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants';
import { callAnthropic, streamAnthropic } from './api/anthropic';
import { callOpenAI, streamOpenAI } from './api/openai';
import { buildPlannerPrompt, parsePlannerResponse } from './prompts/planner';
import { buildSkillPrompt } from './prompts/skill-generator';
import { handleGetPageContext } from './handlers/jira';
import { validateSkillFile } from './validation';
import { decryptValue } from '../shared/crypto';

// ─── Side Panel Setup ─────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    chrome.sidePanel.open({ tabId: tab.id });
  }
});

// ─── Settings ─────────────────────────────────────────────────────────────────

async function getSettings(): Promise<AppSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const stored = { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEYS.SETTINGS] as AppSettings | undefined) };
  // Decrypt API keys that were encrypted by the settings UI
  return {
    ...stored,
    anthropicApiKey: await decryptValue(stored.anthropicApiKey),
    openaiApiKey: await decryptValue(stored.openaiApiKey),
  };
}

// ─── Active abort controllers (keyed by operation type) ──────────────────────

const abortControllers = new Map<string, AbortController>();

function createAbortController(key: string): AbortController {
  abortControllers.get(key)?.abort();
  const ctrl = new AbortController();
  abortControllers.set(key, ctrl);
  return ctrl;
}

// ─── Message Handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const { type, payload } = message as { type: string; payload: unknown };

  switch (type) {
    case 'GET_PAGE_CONTEXT':
      handleGetPageContext(payload as { tabId: number })
        .then((ctx) => sendResponse({ success: true, data: ctx }))
        .catch((err: unknown) => sendResponse({ success: false, error: String(err) }));
      return true;

    case 'RUN_PLANNER':
      runPlanner(payload as { story: JiraStoryContext; customContext?: string })
        .then((result) => sendResponse({ success: true, data: result }))
        .catch((err: unknown) => sendResponse({ success: false, error: String(err) }));
      return true;

    case 'GENERATE_SKILLS':
      generateSkills(
        payload as {
          story: JiraStoryContext;
          skills: SkillRecommendation[];
          customContext: string;
          includeComments: boolean;
          includeLinkedIssues: boolean;
          classification?: string[];
        }
      );
      sendResponse({ success: true });
      return true;

    case 'CANCEL_PLANNER':
      abortControllers.get('planner')?.abort();
      sendResponse({ success: true });
      return false;

    case 'CANCEL_GENERATION':
      abortControllers.get('generation')?.abort();
      sendResponse({ success: true });
      return false;

    default:
      return false;
  }
});

// ─── Planner ──────────────────────────────────────────────────────────────────

async function runPlanner(payload: { story: JiraStoryContext; customContext?: string }) {
  const settings = await getSettings();
  const { story, customContext } = payload;

  const apiKey = settings.provider === 'anthropic' ? settings.anthropicApiKey : settings.openaiApiKey;
  if (!apiKey) throw new Error('API key not configured. Please open Settings.');

  const prompt = buildPlannerPrompt(story, customContext);
  const ctrl = createAbortController('planner');

  const responseText = settings.provider === 'anthropic'
    ? await callAnthropic(settings, prompt, ctrl.signal)
    : await callOpenAI(settings, prompt, ctrl.signal);

  return parsePlannerResponse(responseText, story.key);
}

// ─── Skill Generation ─────────────────────────────────────────────────────────

async function generateSkills(payload: {
  story: JiraStoryContext;
  skills: SkillRecommendation[];
  customContext: string;
  includeComments: boolean;
  includeLinkedIssues: boolean;
  classification?: string[];
}): Promise<void> {
  const settings = await getSettings();
  const { story, skills, customContext, includeComments, includeLinkedIssues, classification } = payload;

  const apiKey = settings.provider === 'anthropic' ? settings.anthropicApiKey : settings.openaiApiKey;
  if (!apiKey) {
    chrome.runtime.sendMessage({ type: 'ERROR', payload: { error: 'API key not configured. Please open Settings.' } });
    return;
  }

  const ctrl = createAbortController('generation');
  const enabledSkills = skills.filter((s) => s.enabled);

  // Track streamed content per skill for post-generation validation
  const contentBuffers = new Map<string, string>();

  // Listen for our own stream chunks to collect content
  const chunkListener = (msg: { type: string; payload?: { skill: string; chunk: string; reset: boolean } }) => {
    if (msg.type === 'SKILL_STREAM_CHUNK' && msg.payload) {
      const { skill: s, chunk, reset } = msg.payload;
      if (reset) contentBuffers.set(s, '');
      else contentBuffers.set(s, (contentBuffers.get(s) ?? '') + chunk);
    }
  };
  chrome.runtime.onMessage.addListener(chunkListener);

  const MAX_RETRIES = 2;

  for (const skill of enabledSkills) {
    if (ctrl.signal.aborted) break;

    const filename = `${story.key.toLowerCase()}-${skill.skill}.skill.md`;
    let lastError: string | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (ctrl.signal.aborted) break;

      contentBuffers.set(skill.skill, '');

      chrome.runtime.sendMessage({
        type: 'SKILL_STREAM_CHUNK',
        payload: { skill: skill.skill, filename, chunk: '', reset: true },
      });

      try {
        const prompt = buildSkillPrompt(story, skill, customContext, includeComments, includeLinkedIssues, classification);

        const usage = settings.provider === 'anthropic'
          ? await streamAnthropic(settings, prompt, skill.skill, filename, ctrl.signal, skill.depth)
          : await streamOpenAI(settings, prompt, skill.skill, filename, ctrl.signal, skill.depth);

        // Validate the generated content
        const content = contentBuffers.get(skill.skill) ?? '';
        const validation = validateSkillFile(content);

        chrome.runtime.sendMessage({
          type: 'SKILL_COMPLETE',
          payload: {
            skill: skill.skill,
            filename,
            tokenUsage: usage,
            validationWarnings: validation.warnings.length > 0 ? validation.warnings : undefined,
          },
        });
        lastError = undefined;
        break; // Success — no need to retry
      } catch (err: unknown) {
        if ((err as Error).name === 'AbortError') { lastError = undefined; break; }
        lastError = String(err);
        if (attempt < MAX_RETRIES) {
          // Wait briefly before retrying
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        }
      }
    }

    // If all retries exhausted, report the error
    if (lastError) {
      chrome.runtime.sendMessage({
        type: 'SKILL_COMPLETE',
        payload: { skill: skill.skill, filename, error: lastError },
      });
    }
  }

  chrome.runtime.onMessage.removeListener(chunkListener);

  chrome.runtime.sendMessage({ type: 'ALL_SKILLS_COMPLETE' });
}
