import type { AppSettings, CustomSkillDefinition, JiraStoryContext, SkillRecommendation } from '../shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../shared/constants';
import { callAnthropic, streamAnthropic } from './api/anthropic';
import { callOpenAI, streamOpenAI } from './api/openai';
import { callGemini, streamGemini } from './api/gemini';
import { buildPlannerPrompt, parsePlannerResponse } from './prompts/planner';
import { buildSkillPrompt } from './prompts/skill-generator';
import { buildRepairPrompt } from './prompts/repair';
import { handleGetPageContext } from './handlers/jira';
import { handleGetGitHubContext } from './handlers/github';
import { handleGetGitLabContext } from './handlers/gitlab';
import { validateSkillFile } from './validation';
import { decryptValue } from '../shared/crypto';
import { sanitizeError } from '../shared/sanitize';
import { logEvent, getTelemetry, clearTelemetry, aggregate } from './telemetry';
import { fitStoryToBudget } from './context-fitter';
import { getInputBudget } from '../shared/tokens';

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
  return {
    ...stored,
    anthropicApiKey: await decryptValue(stored.anthropicApiKey),
    openaiApiKey: await decryptValue(stored.openaiApiKey),
    geminiApiKey: await decryptValue(stored.geminiApiKey ?? ''),
    githubPat: await decryptValue(stored.githubPat ?? ''),
    gitlabPat: await decryptValue(stored.gitlabPat ?? ''),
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
): Promise<{ inputTokens: number; outputTokens: number }> {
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
            : handleGetPageContext(p);

        handler
          .then((ctx) => sendResponse({ success: true, data: ctx }))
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
      handleRepoSync(payload as { platform: string; repo: string; branch: string; files: Array<{ path: string; content: string }> })
        .then((result) => sendResponse({ success: true, data: result }))
        .catch((err: unknown) => {
          void logEvent({ level: 'error', event: 'repo_sync.failed', message: sanitizeError(err) });
          sendResponse({ success: false, error: sanitizeError(err) });
        });
      return true;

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

  const prompt = buildPlannerPrompt(fit.story, customContext);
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
    return parsePlannerResponse(responseText, story.key);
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

        // Strip any outer code fence the LLM may have wrapped around the file
        const raw = contentBuffers.get(skill.skill) ?? '';
        let content = stripOuterFence(raw);
        if (content !== raw) contentBuffers.set(skill.skill, content);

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
            if ((contErr as Error).name === 'AbortError') { lastError = undefined; break; }
            // Continuation failed — stop trying, keep what we have
            break;
          }
        }

        let validation = validateSkillFile(content, skill.skill);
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

            const cleaned = stripOuterFence(repairedContent.trim());
            const reValidation = validateSkillFile(cleaned, skill.skill);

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
            if ((repairErr as Error).name === 'AbortError') { lastError = undefined; break; }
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
        if ((err as Error).name === 'AbortError') { lastError = undefined; break; }
        lastError = sanitizeError(err);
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

async function handleRepoSync(payload: {
  platform: string;
  repo: string;
  branch: string;
  files: Array<{ path: string; content: string }>;
}): Promise<{ commitUrl: string }> {
  const settings = await getSettings();
  const { platform, repo, branch, files } = payload;

  if (platform === 'github') {
    const pat = settings.githubPat;
    if (!pat) throw new Error('GitHub PAT not configured. Add it in Settings.');

    // Get latest commit SHA for the branch
    const refResp = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${branch}`, {
      headers: { Authorization: `Bearer ${pat}`, Accept: 'application/vnd.github+json' },
    });
    if (!refResp.ok) throw new Error(`GitHub API error: ${refResp.status}`);
    const refData = await refResp.json() as { object: { sha: string } };
    const latestSha = refData.object.sha;

    // Get the tree of the latest commit
    const commitResp = await fetch(`https://api.github.com/repos/${repo}/git/commits/${latestSha}`, {
      headers: { Authorization: `Bearer ${pat}`, Accept: 'application/vnd.github+json' },
    });
    const commitData = await commitResp.json() as { tree: { sha: string } };

    // Create blobs for each file
    const treeItems = [];
    for (const file of files) {
      const blobResp = await fetch(`https://api.github.com/repos/${repo}/git/blobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
      });
      const blobData = await blobResp.json() as { sha: string };
      treeItems.push({ path: file.path, mode: '100644' as const, type: 'blob' as const, sha: blobData.sha });
    }

    // Create a new tree
    const treeResp = await fetch(`https://api.github.com/repos/${repo}/git/trees`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_tree: commitData.tree.sha, tree: treeItems }),
    });
    const treeData = await treeResp.json() as { sha: string };

    // Create a commit
    const newCommitResp = await fetch(`https://api.github.com/repos/${repo}/git/commits`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `chore: add skill files via skiller\n\nGenerated ${files.length} skill file(s)`,
        tree: treeData.sha,
        parents: [latestSha],
      }),
    });
    const newCommitData = await newCommitResp.json() as { sha: string; html_url?: string };

    // Update the branch ref
    await fetch(`https://api.github.com/repos/${repo}/git/refs/heads/${branch}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha: newCommitData.sha }),
    });

    return { commitUrl: newCommitData.html_url ?? `https://github.com/${repo}/commit/${newCommitData.sha}` };
  }

  if (platform === 'gitlab') {
    const pat = settings.gitlabPat;
    if (!pat) throw new Error('GitLab PAT not configured. Add it in Settings.');

    const projectId = encodeURIComponent(repo);
    const actions = files.map((f) => ({
      action: 'create' as const,
      file_path: f.path,
      content: f.content,
    }));

    const resp = await fetch(`https://gitlab.com/api/v4/projects/${projectId}/repository/commits`, {
      method: 'POST',
      headers: { 'PRIVATE-TOKEN': pat, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch,
        commit_message: `chore: add skill files via skiller\n\nGenerated ${files.length} skill file(s)`,
        actions,
      }),
    });

    if (!resp.ok) throw new Error(`GitLab API error: ${resp.status}`);
    const data = await resp.json() as { web_url?: string; id?: string };
    return { commitUrl: data.web_url ?? `https://gitlab.com/${repo}/-/commit/${data.id}` };
  }

  throw new Error(`Repo sync not supported for platform: ${platform}`);
}
