import type {
  AppSettings,
  CustomSkillDefinition,
  JiraStoryContext,
  ModelOption,
  Provider,
  RepoSyncPayload,
  RepoSyncResult,
  SkillRecommendation,
} from '../shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants';
import { callAnthropic, streamAnthropic } from './api/anthropic';
import { callOpenAI, streamOpenAI } from './api/openai';
import { callGemini, streamGemini } from './api/gemini';
import { fetchModels, builtInModels } from './api/models';
import {
  buildPlannerPrompt,
  parsePlannerResponse,
  resolveDepthOverride,
  enforceEvalForAiFeature,
  enforceRequirementsAnalysis,
} from './prompts/planner';
import { detectAiFeature } from '../shared/ai-feature';
import { buildSkillPrompt, buildStoryContextBlock } from './prompts/skill-generator';
import { buildRepairPrompt } from './prompts/repair';
import { handleGetPageContext } from './handlers/jira';
import { handleGetGitHubContext } from './handlers/github';
import { handleGetGitLabContext } from './handlers/gitlab';
import { pushSkillFiles } from './handlers/repo-sync';
import { validateSkillFile } from './validation';
import { deobfuscateSecretOrEmpty } from '../shared/crypto';
import { sanitizeError } from '../shared/sanitize';
import { logEvent, getTelemetry, clearTelemetry, aggregate } from './telemetry';
import { fitStoryToBudget } from './context-fitter';
import { getInputBudget } from '../shared/tokens';
import { insertStoryContext } from './prompts/assemble';
import type { StreamResult } from './api/stream-diagnostics';
import { normalizeStory } from '../shared/normalize';

const PLANNER_MAX_OUT = 2_048;
const DEPTH_MAX_OUT: Record<'Shallow' | 'Standard' | 'Deep', number> = {
  Shallow: 4_096,
  Standard: 8_192,
  Deep: 16_384,
};

// ─── Generation persistence (survives service-worker restart) ───────────────

const GENERATION_STATE_KEY = 'skiller_generation_state';

interface PersistedGenerationState {
  startedAt: string;
  storyKey: string;
  completedSkills: string[];        // skill ids already finalised
  inProgressSkill?: string;         // currently streaming
  inProgressContent?: string;       // partial content captured so far
}

async function readGenState(): Promise<PersistedGenerationState | null> {
  try {
    const r = await chrome.storage.local.get(GENERATION_STATE_KEY);
    return (r[GENERATION_STATE_KEY] as PersistedGenerationState | undefined) ?? null;
  } catch { return null; }
}

async function writeGenState(state: PersistedGenerationState | null): Promise<void> {
  try {
    if (state === null) await chrome.storage.local.remove(GENERATION_STATE_KEY);
    else await chrome.storage.local.set({ [GENERATION_STATE_KEY]: state });
  } catch { /* ignore */ }
}

// Throttle writes — chrome.storage.local has a quota and writes aren't free.
let pendingWriteTimer: ReturnType<typeof setTimeout> | undefined;
let pendingState: PersistedGenerationState | null = null;
function schedulePersist(state: PersistedGenerationState | null): void {
  pendingState = state;
  if (pendingWriteTimer) return;
  pendingWriteTimer = setTimeout(() => {
    pendingWriteTimer = undefined;
    void writeGenState(pendingState);
  }, 1500);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Remove a wrapping ```markdown / ```yaml / ``` fence that the LLM may add. */
function stripOuterFence(content: string): string {
  const match = content.match(/^```[a-z]*\n([\s\S]*?)\n?```\s*$/);
  return match ? match[1] : content;
}

/** Detect platform from a URL. */
function detectPlatform(url: string): 'jira' | 'github' | 'gitlab' | 'manual' {
  if (!url) return 'manual';
  if (url.includes('github.com')) return 'github';
  if (url.includes('gitlab.com') || url.includes('gitlab.')) return 'gitlab';
  if (url.includes('atlassian.net')) return 'jira';
  return 'manual';
}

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
  // An unrecoverable secret resolves to '' so the caller reports "API key not
  // configured" instead of sending a corrupt blob to the provider.
  return {
    ...stored,
    anthropicApiKey: await deobfuscateSecretOrEmpty(stored.anthropicApiKey),
    openaiApiKey: await deobfuscateSecretOrEmpty(stored.openaiApiKey),
    geminiApiKey: await deobfuscateSecretOrEmpty(stored.geminiApiKey),
    githubPat: await deobfuscateSecretOrEmpty(stored.githubPat),
    gitlabPat: await deobfuscateSecretOrEmpty(stored.gitlabPat),
  };
}

// ─── Provider-agnostic LLM calls ─────────────────────────────────────────────

async function callLLM(settings: AppSettings, prompt: string, signal?: AbortSignal, maxTokens = 2048): Promise<string> {
  if (settings.provider === 'anthropic') return callAnthropic(settings, prompt, signal, maxTokens);
  if (settings.provider === 'gemini') return callGemini(settings, prompt, signal, maxTokens);
  return callOpenAI(settings, prompt, signal, maxTokens);
}

async function streamLLM(
  settings: AppSettings,
  prompt: string,
  skillType: string,
  filename: string,
  signal?: AbortSignal,
  depth: 'Shallow' | 'Standard' | 'Deep' = 'Standard'
): Promise<StreamResult> {
  const st = skillType as import('../shared/types').SkillType;
  if (settings.provider === 'anthropic') return streamAnthropic(settings, prompt, st, filename, signal, depth);
  if (settings.provider === 'gemini') return streamGemini(settings, prompt, st, filename, signal, depth);
  return streamOpenAI(settings, prompt, st, filename, signal, depth);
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
    case 'GET_PAGE_CONTEXT': {
      const p = payload as { tabId: number; url?: string };
      const platform = p.url ? detectPlatform(p.url) : 'jira';

      // Resolve decrypted settings so handlers receive the plaintext PAT
      const ctxSettings = getSettings();
      ctxSettings.then((s) => {
        const handler = platform === 'github'
          ? handleGetGitHubContext(p, s.githubPat || null)
          : platform === 'gitlab'
            ? handleGetGitLabContext(p, s.gitlabPat || null)
            : handleGetPageContext(p, { githubPat: s.githubPat || null, gitlabPat: s.gitlabPat || null });

        handler
          // Normalise before it reaches the UI: scraped/REST fields are not
          // guaranteed to match their declared types.
          .then((ctx) => sendResponse({ success: true, data: normalizeStory(ctx) }))
          .catch((err: unknown) => {
            void logEvent({ level: 'error', event: 'context.fetch_failed', message: sanitizeError(err) });
            sendResponse({ success: false, error: sanitizeError(err) });
          });
      }).catch((err: unknown) => {
        void logEvent({ level: 'error', event: 'context.settings_failed', message: sanitizeError(err) });
        sendResponse({ success: false, error: sanitizeError(err) });
      });
      return true;
    }

    case 'RUN_PLANNER':
      runPlanner(payload as { story: JiraStoryContext; customContext?: string })
        .then((result) => sendResponse({ success: true, data: result }))
        .catch((err: unknown) => {
          void logEvent({ level: 'error', event: 'planner.failed', message: sanitizeError(err) });
          sendResponse({ success: false, error: sanitizeError(err) });
        });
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
          customSkillDefs?: CustomSkillDefinition[];
        }
      );
      sendResponse({ success: true });
      return true;

    case 'REPO_SYNC':
      handleRepoSync(payload as RepoSyncPayload)
        .then((result) => sendResponse({ success: true, data: result }))
        .catch((err: unknown) => {
          void logEvent({ level: 'error', event: 'repo_sync.failed', message: sanitizeError(err) });
          sendResponse({ success: false, error: sanitizeError(err) });
        });
      return true;

    case 'FETCH_MODELS': {
      const p = payload as { provider: Provider; apiKey?: string; forceRefresh?: boolean };
      // The key may still be unsaved in the settings form, so it is passed in
      // rather than read from storage. Falls back to the saved one.
      handleFetchModels(p.provider, p.apiKey, p.forceRefresh)
        .then((data) => sendResponse({ success: true, data }))
        .catch((err: unknown) => {
          void logEvent({ level: 'warn', event: 'models.fetch_failed', provider: p.provider, message: sanitizeError(err) });
          sendResponse({
            success: true,
            data: { models: builtInModels(p.provider), source: 'built-in', error: sanitizeError(err) },
          });
        });
      return true;
    }

    case 'GET_TELEMETRY':
      getTelemetry()
        .then((entries) => sendResponse({ success: true, data: { entries, aggregates: aggregate(entries) } }))
        .catch((err) => sendResponse({ success: false, error: sanitizeError(err) }));
      return true;

    case 'CLEAR_TELEMETRY':
      clearTelemetry()
        .then(() => sendResponse({ success: true }))
        .catch((err) => sendResponse({ success: false, error: sanitizeError(err) }));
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

  const apiKey = getApiKey(settings);
  if (!apiKey) throw new Error('API key not configured. Please open Settings.');

  // Fit context to the planner's budget so big Epics with dozens of children
  // don't blow the input window.
  const budget = getInputBudget(settings.model, PLANNER_MAX_OUT);
  const fit = fitStoryToBudget(story, budget);
  if (fit.trimmed.length > 0) {
    void logEvent({
      level: 'warn',
      event: 'planner.context_trimmed',
      provider: settings.provider,
      message: `[${fit.estimatedTokens} tok / budget ${budget}] ${fit.trimmed.join('; ')}`,
    });
  }

  // The saved Default Depth applies unless the per-run hint names one.
  const depthOverride = resolveDepthOverride(settings.defaultDepth, customContext);

  const prompt = buildPlannerPrompt(fit.story, customContext, depthOverride);
  const ctrl = createAbortController('planner');

  const startedAt = Date.now();
  try {
    const responseText = await callLLM(settings, prompt, ctrl.signal);
    void logEvent({
      level: 'info',
      event: 'planner.complete',
      provider: settings.provider,
      durationMs: Date.now() - startedAt,
    });
    const parsed = parsePlannerResponse(responseText, story.key, depthOverride);
    // Eval coverage for AI features is decided from the story, not left to the
    // model's classification — see enforceEvalForAiFeature.
    const withEval = enforceEvalForAiFeature(parsed, detectAiFeature(fit.story), depthOverride);
    return enforceRequirementsAnalysis(withEval, depthOverride);
  } catch (err) {
    void logEvent({
      level: 'error',
      event: 'planner.error',
      provider: settings.provider,
      durationMs: Date.now() - startedAt,
      message: sanitizeError(err),
    });
    throw err;
  }
}

function getApiKey(settings: AppSettings): string {
  if (settings.provider === 'anthropic') return settings.anthropicApiKey;
  if (settings.provider === 'gemini') return settings.geminiApiKey;
  return settings.openaiApiKey;
}

// ─── Skill Generation ─────────────────────────────────────────────────────────

async function generateSkills(payload: {
  story: JiraStoryContext;
  skills: SkillRecommendation[];
  customContext: string;
  includeComments: boolean;
  includeLinkedIssues: boolean;
  classification?: string[];
  customSkillDefs?: CustomSkillDefinition[];
}): Promise<void> {
  const settings = await getSettings();
  const { story, skills, customContext, includeComments, includeLinkedIssues, classification } = payload;
  // Merge caller-supplied custom defs with those from settings (settings is source of truth)
  const customSkillDefs = payload.customSkillDefs ?? settings.customSkills ?? [];

  const apiKey = getApiKey(settings);
  if (!apiKey) {
    chrome.runtime.sendMessage({ type: 'ERROR', payload: { error: 'API key not configured. Please open Settings.' } });
    return;
  }

  const ctrl = createAbortController('generation');
  const enabledSkills = skills.filter((s) => s.enabled);

  // Persistence: if a previous run got partway, skip skills it already finished.
  const prior = await readGenState();
  const resumeSet = new Set<string>(
    prior && prior.storyKey === story.key ? prior.completedSkills : []
  );
  const persisted: PersistedGenerationState = {
    startedAt: new Date().toISOString(),
    storyKey: story.key,
    completedSkills: Array.from(resumeSet),
  };

  // Track streamed content per skill for post-generation validation
  const contentBuffers = new Map<string, string>();

  // Listen for our own stream chunks to collect content
  const chunkListener = (msg: { type: string; payload?: { skill: string; chunk: string; reset: boolean } }) => {
    if (msg.type === 'SKILL_STREAM_CHUNK' && msg.payload) {
      const { skill: s, chunk, reset } = msg.payload;
      if (reset) contentBuffers.set(s, '');
      else contentBuffers.set(s, (contentBuffers.get(s) ?? '') + chunk);
      // Throttled persistence — survives SW idle-eviction mid-stream
      persisted.inProgressSkill = s;
      persisted.inProgressContent = contentBuffers.get(s);
      schedulePersist(persisted);
    }
  };
  chrome.runtime.onMessage.addListener(chunkListener);

  const MAX_RETRIES = 2;
  const REPAIR_THRESHOLD = 7;
  const STALL_MESSAGE =
    'The provider stopped responding and the request was cut off after its deadline. '
    + 'Retry, or lower the depth for this skill.';

  for (const skill of enabledSkills) {
    if (ctrl.signal.aborted) break;

    const filename = `${story.key.toLowerCase().replace(/[/\\]/g, '-')}-${skill.skill}.skill.md`;

    // Resume: if a prior run already finished this skill for this story, skip.
    if (resumeSet.has(skill.skill)) {
      void logEvent({ level: 'info', event: 'generation.skipped_resume', skill: skill.skill });
      continue;
    }

    let lastError: string | undefined;
    const skillStartedAt = Date.now();

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (ctrl.signal.aborted) break;

      contentBuffers.set(skill.skill, '');

      chrome.runtime.sendMessage({
        type: 'SKILL_STREAM_CHUNK',
        payload: { skill: skill.skill, filename, chunk: '', reset: true },
      });

      try {
        // Fit the story context to this skill's depth-specific input budget
        // before building the prompt. Big Epics or repos with many files would
        // otherwise either error out or burn tokens for every skill call.
        const skillBudget = getInputBudget(settings.model, DEPTH_MAX_OUT[skill.depth]);
        const fitted = fitStoryToBudget(story, skillBudget);
        if (fitted.trimmed.length > 0) {
          void logEvent({
            level: 'warn',
            event: 'generation.context_trimmed',
            provider: settings.provider,
            skill: skill.skill,
            message: `[${fitted.estimatedTokens} tok / budget ${skillBudget}] ${fitted.trimmed.join('; ')}`,
          });
        }
        const fitStory = fitted.story;

        // Custom skills use their stored prompt template; built-in skills use the standard builder
        const customDef = customSkillDefs.find((c) => c.id === skill.skill);
        const prompt = customDef
          ? customDef.promptTemplate
              .replace(/\{KEY\}/g, fitStory.key)
              .replace(/\{TITLE\}/g, fitStory.title)
              .replace(/\{DESCRIPTION\}/g, fitStory.description ?? '')
              .replace(/\{ACCEPTANCE_CRITERIA\}/g, fitStory.acceptanceCriteria ?? '')
              .replace(/\{CUSTOM_CONTEXT\}/g, customContext ?? '')
          : buildSkillPrompt(fitStory, skill, customContext, includeComments, includeLinkedIssues, classification);

        const usage = await streamLLM(settings, prompt, skill.skill, filename, ctrl.signal, skill.depth);

        // The provider returns the text it streamed. Reading it back out of
        // contentBuffers meant depending on chrome.runtime.sendMessage
        // delivering our own broadcast back to this worker before this line
        // ran — a race that reported a perfectly good file as empty when it
        // lost. The buffer is still kept in sync for the resume path.
        contentBuffers.set(skill.skill, usage.content);

        // Strip any outer code fence the LLM may have wrapped around the file
        const raw = usage.content;
        let content = stripOuterFence(raw);
        if (content !== raw) contentBuffers.set(skill.skill, content);

        // A stream that produced (almost) nothing is a failed call, not a
        // low-quality file. Repairing it asks the model to fix an empty
        // document, which is what left the UI showing "Score 0/10 —
        // auto-repairing" indefinitely. Fail this skill loudly and move on.
        const MIN_USABLE_CHARS = 200;
        if (!ctrl.signal.aborted && content.trim().length < MIN_USABLE_CHARS) {
          const detail = content.trim().length === 0 ? 'nothing' : `only ${content.trim().length} characters`;
          void logEvent({
            level: 'error',
            event: 'generation.empty_response',
            provider: settings.provider,
            skill: skill.skill,
            message: `Provider returned ${detail}`,
          });
          // SKILL_COMPLETE with `error` set is the existing failure channel —
          // the reducer maps it to status 'error' and shows errorMessage.
          chrome.runtime.sendMessage({
            type: 'SKILL_COMPLETE',
            payload: {
              skill: skill.skill,
              filename,
              error: `The model returned ${detail} for this file — usually a provider stall or a token limit. Retry, or set a lower depth for this skill.`,
            },
          });
          continue;
        }

        // ── Output-truncation continuation ──────────────────────────────────
        // If the response hit max_tokens we usually see an unclosed code block
        // or trailing ellipsis. Run up to 2 continuation calls to stitch the
        // rest, instead of forcing the user to re-run the whole generation.
        const MAX_CONTINUATIONS = 2;
        for (let cont = 0; cont < MAX_CONTINUATIONS; cont++) {
          const v = validateSkillFile(content, skill.skill);
          const looksTruncated =
            v.issues.includes('truncated_ellipsis') || v.issues.includes('unclosed_code_block');
          if (!looksTruncated || ctrl.signal.aborted) break;

          void logEvent({
            level: 'warn',
            event: 'generation.continuation',
            provider: settings.provider,
            skill: skill.skill,
            attempt: cont + 1,
          });

          const tail = content.slice(-2_000);
          const contPrompt = `Continue writing the SKILL.md file from EXACTLY where it stopped. Do not repeat content. Do not add any preamble. Output only the continuation, including any closing fences/sections that are missing.

CURRENT FILE TAIL (the last ~2K chars of what has been written so far):
\`\`\`
${tail}
\`\`\`

Continue now:`;
          try {
            const cont1 = await callLLM(settings, contPrompt, ctrl.signal, DEPTH_MAX_OUT[skill.depth]);
            const cleaned = stripOuterFence(cont1.trim());
            if (!cleaned) break;
            content = content + (content.endsWith('\n') ? '' : '\n') + cleaned;
            contentBuffers.set(skill.skill, content);
            // Push the appended chunk to the UI so it streams in live
            chrome.runtime.sendMessage({
              type: 'SKILL_STREAM_CHUNK',
              payload: { skill: skill.skill, filename, chunk: cleaned, reset: false },
            });
          } catch (contErr: unknown) {
            if ((contErr as Error).name === 'AbortError' && ctrl.signal.aborted) { lastError = undefined; break; }
            // Continuation failed — stop trying, keep what we have
            break;
          }
        }

        // ── Assemble the story context in code ─────────────────────────────
        // The model no longer writes this section: echoing context it was
        // already given consumed the output budget the file needed for
        // analysis, and made counts and fidelity vary between files.
        const contextBlock = customSkillDefs.some((c) => c.id === skill.skill)
          ? '' // custom skills own their whole template — do not inject
          : buildStoryContextBlock(fitStory, includeComments, includeLinkedIssues, customContext);
        content = insertStoryContext(content, contextBlock);
        contentBuffers.set(skill.skill, content);

        let validation = validateSkillFile(content, skill.skill, {
          context: contextBlock,
          depth: skill.depth,
        });
        let repaired = false;

        // ── Self-repair loop: if score < threshold, send back for fixing ──
        if (!ctrl.signal.aborted && validation.score < REPAIR_THRESHOLD) {
          chrome.runtime.sendMessage({
            type: 'SKILL_REPAIRING',
            payload: { skill: skill.skill, filename, score: validation.score },
          });

          try {
            const repairPrompt = buildRepairPrompt(content, validation, skill.skill);
            const repairedContent = await callLLM(settings, repairPrompt, ctrl.signal, 8192);

            // Repair sees the assembled file, so it may drop or duplicate the
            // context section. insertStoryContext is idempotent — re-apply.
            const cleaned = insertStoryContext(stripOuterFence(repairedContent.trim()), contextBlock);
            const reValidation = validateSkillFile(cleaned, skill.skill, {
              context: contextBlock,
              depth: skill.depth,
            });

            // Accept repair only if it improved the score
            if (reValidation.score >= validation.score) {
              content = cleaned;
              validation = reValidation;
              repaired = true;

              // Update the content buffer so the UI reflects the repaired version
              contentBuffers.set(skill.skill, content);
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skill.skill, filename, chunk: '', reset: true },
              });
              chrome.runtime.sendMessage({
                type: 'SKILL_STREAM_CHUNK',
                payload: { skill: skill.skill, filename, chunk: content, reset: false },
              });
            }
          } catch (repairErr: unknown) {
            // Repair failed — keep original content, not a blocking error
            if ((repairErr as Error).name === 'AbortError' && ctrl.signal.aborted) { lastError = undefined; break; }
          }
        }

        chrome.runtime.sendMessage({
          type: 'SKILL_COMPLETE',
          payload: {
            skill: skill.skill,
            filename,
            tokenUsage: usage,
            qualityScore: validation.score,
            repaired,
            validationWarnings: validation.warnings.length > 0 ? validation.warnings : undefined,
          },
        });

        // Persist completion + record telemetry
        resumeSet.add(skill.skill);
        persisted.completedSkills = Array.from(resumeSet);
        persisted.inProgressSkill = undefined;
        persisted.inProgressContent = undefined;
        schedulePersist(persisted);

        void logEvent({
          level: 'info',
          event: 'generation.skill_complete',
          provider: settings.provider,
          skill: skill.skill,
          durationMs: Date.now() - skillStartedAt,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          attempt,
        });

        lastError = undefined;
        break; // Success — no need to retry
      } catch (err: unknown) {
        // An AbortError is only a user cancel when the cancel controller
        // actually fired. Otherwise a deadline cut the request off, and
        // treating that as a cancel would end the run in silence — which is
        // exactly how a stalled generation looked like a hang.
        if ((err as Error).name === 'AbortError' || (err as Error).name === 'DeadlineError') {
          if (ctrl.signal.aborted) { lastError = undefined; break; }
          lastError = STALL_MESSAGE;
          void logEvent({
            level: 'error',
            event: 'generation.deadline_exceeded',
            provider: settings.provider,
            skill: skill.skill,
            attempt,
            message: lastError,
          });
          if (attempt < MAX_RETRIES) continue;
          break;
        }
        lastError = sanitizeError(err);

        // A budget-exhausted or filtered response is deterministic — the same
        // request will fail the same way, so retrying only wastes tokens and
        // the user's time. Report it and move to the next skill.
        const emptyStream = err as { name?: string; finishReason?: string };
        if (
          emptyStream?.name === 'EmptyStreamError'
          && ['length', 'max_tokens', 'content_filter', 'refusal'].includes(
            (emptyStream.finishReason ?? '').toLowerCase()
          )
        ) {
          void logEvent({
            level: 'error',
            event: 'generation.empty_stream_terminal',
            provider: settings.provider,
            skill: skill.skill,
            attempt,
            message: lastError,
          });
          break;
        }

        void logEvent({
          level: 'warn',
          event: 'generation.skill_attempt_failed',
          provider: settings.provider,
          skill: skill.skill,
          attempt,
          message: lastError,
        });
        if (attempt < MAX_RETRIES) {
          // Exponential backoff with jitter (handled inside withRetry too, but
          // this guards against non-API exceptions like validation throws).
          const base = 1000 * Math.pow(2, attempt);
          const delay = Math.floor(Math.random() * base) + base / 2;
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    // If all retries exhausted, report the error
    if (lastError) {
      const errorId = await logEvent({
        level: 'error',
        event: 'generation.skill_failed',
        provider: settings.provider,
        skill: skill.skill,
        message: lastError,
      });
      chrome.runtime.sendMessage({
        type: 'SKILL_COMPLETE',
        payload: { skill: skill.skill, filename, error: `${lastError} (id: ${errorId})` },
      });
    }
  }

  chrome.runtime.onMessage.removeListener(chunkListener);

  // Generation done — clear persisted state so the next run starts fresh.
  if (pendingWriteTimer) { clearTimeout(pendingWriteTimer); pendingWriteTimer = undefined; }
  await writeGenState(null);

  chrome.runtime.sendMessage({ type: 'ALL_SKILLS_COMPLETE' });
}

// ─── Repo Sync (push skill files to GitHub/GitLab) ───────────────────────────

// Delegates to handlers/repo-sync.ts, which checks every response and turns
// provider failures into actionable messages naming the missing PAT scope.

async function handleRepoSync(payload: RepoSyncPayload): Promise<RepoSyncResult> {
  const settings = await getSettings();
  return pushSkillFiles(payload, {
    githubPat: settings.githubPat,
    gitlabPat: settings.gitlabPat,
  });
}

// ─── Model discovery ─────────────────────────────────────────────────────────

const MODEL_CACHE_KEY = 'skiller_model_cache';
const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface ModelCacheEntry {
  models: ModelOption[];
  fetchedAt: number;
  /** Distinguishes cache entries per key without storing the key itself. */
  keyFingerprint: string;
}

export interface ModelFetchResult {
  models: ModelOption[];
  source: 'api' | 'cache' | 'built-in';
  error?: string;
}

/** Last 6 chars only — enough to detect a key change, useless if leaked. */
function fingerprint(apiKey: string): string {
  return apiKey.slice(-6);
}

async function readModelCache(): Promise<Record<string, ModelCacheEntry>> {
  try {
    const r = await chrome.storage.local.get(MODEL_CACHE_KEY);
    return (r[MODEL_CACHE_KEY] as Record<string, ModelCacheEntry> | undefined) ?? {};
  } catch {
    return {};
  }
}

async function handleFetchModels(
  provider: Provider,
  suppliedKey?: string,
  forceRefresh = false
): Promise<ModelFetchResult> {
  const settings = await getSettings();
  const savedKey =
    provider === 'anthropic' ? settings.anthropicApiKey
      : provider === 'gemini' ? settings.geminiApiKey
        : settings.openaiApiKey;
  const apiKey = (suppliedKey ?? '').trim() || (savedKey ?? '').trim();

  if (!apiKey) return { models: builtInModels(provider), source: 'built-in' };

  const cache = await readModelCache();
  const cached = cache[provider];
  const fp = fingerprint(apiKey);

  if (
    !forceRefresh &&
    cached &&
    cached.keyFingerprint === fp &&
    Date.now() - cached.fetchedAt < MODEL_CACHE_TTL_MS &&
    cached.models.length
  ) {
    return { models: cached.models, source: 'cache' };
  }

  const models = await fetchModels(provider, apiKey);

  try {
    await chrome.storage.local.set({
      [MODEL_CACHE_KEY]: { ...cache, [provider]: { models, fetchedAt: Date.now(), keyFingerprint: fp } },
    });
  } catch { /* cache is best-effort */ }

  void logEvent({ level: 'info', event: 'models.fetched', provider, message: `${models.length} models` });
  return { models, source: 'api' };
}
