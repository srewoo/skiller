import { useState, useEffect, useCallback, type ReactNode } from 'react';
import type { AppSettings, ModelOption, ThemeMode } from '../../shared/types';
import {
  ANTHROPIC_MODELS,
  OPENAI_MODELS,
  GEMINI_MODELS,
  DEPTH_DESCRIPTIONS,
} from '../../shared/constants';
import { cn } from '../lib/utils';
import { sanitizeError } from '../../shared/sanitize';
import { buildChatBody, repairBody } from '../../background/api/openai-params';
import { ENDPOINT as OPENAI_CHAT_ENDPOINT } from '../../background/api/openai';

/**
 * Pull the human-readable reason out of a provider error response.
 * All three providers nest it differently, and the raw JSON blob is not
 * something to show a user.
 */
async function readProviderError(resp: Response): Promise<string> {
  let raw = '';
  try {
    raw = await resp.text();
  } catch {
    return `Request failed with status ${resp.status}.`;
  }

  let message = '';
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') message = parsed.error;
    else message = parsed.error?.message ?? parsed.message ?? '';
  } catch {
    message = raw.slice(0, 200);
  }

  if (resp.status === 401) return 'Invalid API key — the provider rejected this credential.';
  if (resp.status === 403) return message || 'Access denied. The key may lack permission for this model.';
  if (resp.status === 404) return message || 'Model not found for this key. Pick a different model above.';
  if (resp.status === 429) return message || 'Rate limited, or this key has no remaining quota.';
  return message ? `${resp.status}: ${message}` : `Request failed with status ${resp.status}.`;
}


interface SettingsScreenProps {
  settings: AppSettings;
  onSave: (s: AppSettings) => Promise<void>;
  onBack: () => void;
}

export default function SettingsScreen({
  settings,
  onSave,
  onBack,
}: SettingsScreenProps) {
  const [form, setForm] = useState<AppSettings>({ ...settings });
  const [showKey, setShowKey] = useState(false);
  const [showGithubPat, setShowGithubPat] = useState(false);
  const [showGitlabPat, setShowGitlabPat] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testingGithub, setTestingGithub] = useState(false);
  const [githubResult, setGithubResult] = useState<{ ok: boolean; user?: string } | null>(null);
  const [testingGitlab, setTestingGitlab] = useState(false);
  const [gitlabResult, setGitlabResult] = useState<{ ok: boolean; user?: string } | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<{
    entries: Array<{ id: string; ts: string; level: string; event: string; message?: string; durationMs?: number; provider?: string; skill?: string }>;
    aggregates: { totalEvents: number; errors: number; avgLatencyMs: number; totalInputTokens: number; totalOutputTokens: number; byProvider: Record<string, { calls: number; errors: number; avgLatencyMs: number }> };
  } | null>(null);

  const loadDiagnostics = async () => {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_TELEMETRY' }) as
        | { success: boolean; data?: typeof diagnostics }
        | undefined;
      if (resp?.success && resp.data) setDiagnostics(resp.data);
    } catch {
      setDiagnostics({ entries: [], aggregates: { totalEvents: 0, errors: 0, avgLatencyMs: 0, totalInputTokens: 0, totalOutputTokens: 0, byProvider: {} } });
    }
  };

  const clearDiagnostics = async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'CLEAR_TELEMETRY' });
      await loadDiagnostics();
    } catch { /* ignore */ }
  };

  const builtInModels = (p: AppSettings['provider']): ModelOption[] =>
    p === 'anthropic' ? ANTHROPIC_MODELS : p === 'gemini' ? GEMINI_MODELS : OPENAI_MODELS;

  const [models, setModels] = useState<ModelOption[]>(() => builtInModels(form.provider));
  const [modelSource, setModelSource] = useState<'api' | 'cache' | 'built-in'>('built-in');
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const loadModels = useCallback(
    async (provider: AppSettings['provider'], apiKey: string, forceRefresh = false) => {
      if (!apiKey.trim()) {
        setModels(builtInModels(provider));
        setModelSource('built-in');
        setModelsError(null);
        return;
      }
      setModelsLoading(true);
      try {
        const resp = (await chrome.runtime.sendMessage({
          type: 'FETCH_MODELS',
          payload: { provider, apiKey, forceRefresh },
        })) as { success: boolean; data?: { models: ModelOption[]; source: 'api' | 'cache' | 'built-in'; error?: string } };

        const data = resp?.data;
        if (data?.models?.length) {
          setModels(data.models);
          setModelSource(data.source);
          setModelsError(data.error ?? null);
        }
      } catch {
        setModels(builtInModels(provider));
        setModelSource('built-in');
        setModelsError('Could not reach the background worker.');
      } finally {
        setModelsLoading(false);
      }
    },
    []
  );

  // Debounced: the key is typed or pasted a character at a time, and each
  // change would otherwise be a request.
  useEffect(() => {
    const key = form.provider === 'anthropic'
      ? form.anthropicApiKey
      : form.provider === 'gemini'
        ? form.geminiApiKey
        : form.openaiApiKey;

    const t = setTimeout(() => { void loadModels(form.provider, key); }, 600);
    return () => clearTimeout(t);
  }, [form.provider, form.anthropicApiKey, form.geminiApiKey, form.openaiApiKey, loadModels]);

  // Keep the saved model selectable even when a listing omits it, so opening
  // Settings never silently switches the model a user already chose.
  const modelOptions: ModelOption[] = models.some((m) => m.value === form.model)
    ? models
    : [...models, { value: form.model, label: `${form.model} (current)` }];

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(form);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const getActiveKey = (): string => {
    if (form.provider === 'anthropic') return form.anthropicApiKey;
    if (form.provider === 'gemini') return form.geminiApiKey;
    return form.openaiApiKey;
  };

  const handleTestApi = async () => {
    const activeKey = getActiveKey();
    if (!activeKey) return;
    setTestingApi(true);
    setTestResult(null);

    try {
      let resp: Response;
      if (form.provider === 'anthropic') {
        resp = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': form.anthropicApiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model: form.model,
            max_tokens: 10,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
        });
      } else if (form.provider === 'gemini') {
        resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${form.model}:generateContent?key=${form.geminiApiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Hi' }] }],
              generationConfig: { maxOutputTokens: 10 },
            }),
          }
        );
      } else {
        // Use the same body builder as generation. Hardcoding `max_tokens` here
        // meant every reasoning model (gpt-5, o-series) failed the test with
        // "Unsupported parameter: 'max_tokens'" while the key was perfectly
        // valid — the request shape was wrong, not the credential.
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${form.openaiApiKey}`,
        };
        const body = buildChatBody({ model: form.model, prompt: 'Hi', maxTokens: 16 });
        resp = await fetch(OPENAI_CHAT_ENDPOINT, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });

        // One self-heal attempt, mirroring the generation path.
        if (!resp.ok) {
          const errorBody = await resp.clone().text();
          const repaired = repairBody(body, resp.status, errorBody);
          if (repaired) {
            resp = await fetch(OPENAI_CHAT_ENDPOINT, {
              method: 'POST',
              headers,
              body: JSON.stringify(repaired),
            });
          }
        }
      }

      if (resp.ok) {
        setTestResult('success');
        setTestError(null);
      } else {
        // Never show a bare "Failed". The provider always says why, and hiding
        // it turns a one-line fix into a debugging session.
        setTestResult('error');
        setTestError(await readProviderError(resp));
      }
    } catch (err: unknown) {
      setTestResult('error');
      setTestError(
        err instanceof TypeError
          ? 'Could not reach the provider. Check your network or any blocking extension.'
          : sanitizeError(err)
      );
    } finally {
      setTestingApi(false);
    }
  };

  const handleTestGithub = async () => {
    if (!form.githubPat) return;
    setTestingGithub(true);
    setGithubResult(null);
    try {
      const resp = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${form.githubPat}`, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = await resp.json() as { login?: string };
        setGithubResult({ ok: true, user: data.login });
      } else {
        setGithubResult({ ok: false });
      }
    } catch {
      setGithubResult({ ok: false });
    } finally {
      setTestingGithub(false);
    }
  };

  const handleTestGitlab = async () => {
    if (!form.gitlabPat) return;
    setTestingGitlab(true);
    setGitlabResult(null);
    try {
      const resp = await fetch('https://gitlab.com/api/v4/user', {
        headers: { 'PRIVATE-TOKEN': form.gitlabPat },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = await resp.json() as { username?: string };
        setGitlabResult({ ok: true, user: data.username });
      } else {
        setGitlabResult({ ok: false });
      }
    } catch {
      setGitlabResult({ ok: false });
    } finally {
      setTestingGitlab(false);
    }
  };

  const keyPlaceholder = form.provider === 'anthropic'
    ? 'sk-ant-api03-...'
    : form.provider === 'gemini'
      ? 'AIza...'
      : 'sk-proj-...';

  const keyLabel = form.provider === 'anthropic'
    ? 'Anthropic API Key'
    : form.provider === 'gemini'
      ? 'Gemini API Key'
      : 'OpenAI API Key';

  const activeKeyValue = getActiveKey();

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-6">
      {/* Section: Theme */}
      <Section title="Theme">
        <ThemeToggle
          value={form.theme}
          onChange={(t) => setForm({ ...form, theme: t })}
        />
      </Section>

      {/* Section: Provider */}
      <Section title="AI Provider">
        <ProviderToggle
          value={form.provider}
          onChange={(p) => {
            setForm({ ...form, provider: p, model: builtInModels(p)[0].value });
            setModels(builtInModels(p));
            setModelSource('built-in');
            setModelsError(null);
            setTestResult(null);
            setTestError(null);
          }}
        />
      </Section>

      {/* Section: API Key */}
      <Section title={keyLabel}>
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={activeKeyValue}
            onChange={(e) => {
              const val = e.target.value;
              if (form.provider === 'anthropic') setForm({ ...form, anthropicApiKey: val });
              else if (form.provider === 'gemini') setForm({ ...form, geminiApiKey: val });
              else setForm({ ...form, openaiApiKey: val });
            }}
            placeholder={keyPlaceholder}
            className="pr-16"
          />
          <button
            onClick={() => setShowKey(!showKey)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-theme-muted hover:text-theme-secondary transition-colors"
          >
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>

        <div className="flex items-center gap-2 mt-1.5">
          <button
            onClick={handleTestApi}
            disabled={!activeKeyValue || testingApi}
            className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover disabled:opacity-40 transition-colors flex items-center gap-1.5"
          >
            {testingApi && (
              <div className="w-2.5 h-2.5 border border-theme-muted border-t-transparent rounded-full animate-spin" />
            )}
            Test connection
          </button>
          {testResult === 'success' && (
            <span className="text-[10px] text-green-500 dark:text-green-400">Connected</span>
          )}
          {testResult === 'error' && (
            <span className="text-[10px] text-red-500 dark:text-red-400">Failed</span>
          )}
        </div>
        {testResult === 'error' && testError && (
          <p className="text-[10px] text-red-500 dark:text-red-400 mt-1 leading-snug break-words">
            {testError}
          </p>
        )}

        <p className="text-[10px] text-theme-muted mt-1.5">
          Stored locally in Chrome storage. Never sent anywhere except the AI API.
        </p>
      </Section>

      {/* Section: Model */}
      <Section title="Model">
        <select
          value={form.model}
          onChange={(e) => setForm({ ...form, model: e.target.value })}
          disabled={modelsLoading}
        >
          {modelOptions.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2 mt-1.5">
          <span className="text-[10px] text-theme-muted">
            {modelsLoading
              ? 'Loading models…'
              : modelSource === 'built-in'
                ? `Built-in list — add a valid key to load ${form.provider}'s live models`
                : `${models.length} models from your ${form.provider} key${modelSource === 'cache' ? ' (cached)' : ''}`}
          </span>
          <button
            onClick={() => void loadModels(form.provider, activeKeyValue, true)}
            disabled={!activeKeyValue || modelsLoading}
            className="text-[10px] px-2 py-0.5 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover disabled:opacity-40 transition-colors"
          >
            Refresh
          </button>
        </div>
        {modelsError && (
          <p className="text-[10px] text-amber-500 dark:text-amber-400 mt-1">{modelsError}</p>
        )}
      </Section>

      {/* Section: GitHub PAT */}
      <Section title="GitHub Personal Access Token">
        <div className="relative">
          <input
            type={showGithubPat ? 'text' : 'password'}
            value={form.githubPat}
            onChange={(e) => {
              setForm({ ...form, githubPat: e.target.value });
              setGithubResult(null);
            }}
            placeholder="ghp_..."
            className="pr-16"
          />
          <button
            onClick={() => setShowGithubPat(!showGithubPat)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-theme-muted hover:text-theme-secondary transition-colors"
          >
            {showGithubPat ? 'Hide' : 'Show'}
          </button>
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <button
            onClick={handleTestGithub}
            disabled={!form.githubPat || testingGithub}
            className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover disabled:opacity-40 transition-colors flex items-center gap-1.5"
          >
            {testingGithub && (
              <div className="w-2.5 h-2.5 border border-theme-muted border-t-transparent rounded-full animate-spin" />
            )}
            Test PAT
          </button>
          {githubResult?.ok && (
            <span className="text-[10px] text-green-500 dark:text-green-400">
              Connected{githubResult.user ? ` as ${githubResult.user}` : ''}
            </span>
          )}
          {githubResult && !githubResult.ok && (
            <span className="text-[10px] text-red-500 dark:text-red-400">Invalid token</span>
          )}
        </div>
        <p className="text-[10px] text-theme-muted mt-1">
          Optional. Enables fetching PR diffs, file contents, and repo structure from GitHub. Needs <code className="text-indigo-400">repo</code> scope.
        </p>
      </Section>

      {/* Section: GitLab PAT */}
      <Section title="GitLab Personal Access Token">
        <div className="relative">
          <input
            type={showGitlabPat ? 'text' : 'password'}
            value={form.gitlabPat}
            onChange={(e) => {
              setForm({ ...form, gitlabPat: e.target.value });
              setGitlabResult(null);
            }}
            placeholder="glpat-..."
            className="pr-16"
          />
          <button
            onClick={() => setShowGitlabPat(!showGitlabPat)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-theme-muted hover:text-theme-secondary transition-colors"
          >
            {showGitlabPat ? 'Hide' : 'Show'}
          </button>
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <button
            onClick={handleTestGitlab}
            disabled={!form.gitlabPat || testingGitlab}
            className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover disabled:opacity-40 transition-colors flex items-center gap-1.5"
          >
            {testingGitlab && (
              <div className="w-2.5 h-2.5 border border-theme-muted border-t-transparent rounded-full animate-spin" />
            )}
            Test PAT
          </button>
          {gitlabResult?.ok && (
            <span className="text-[10px] text-green-500 dark:text-green-400">
              Connected{gitlabResult.user ? ` as ${gitlabResult.user}` : ''}
            </span>
          )}
          {gitlabResult && !gitlabResult.ok && (
            <span className="text-[10px] text-red-500 dark:text-red-400">Invalid token</span>
          )}
        </div>
        <p className="text-[10px] text-theme-muted mt-1">
          Optional. Enables fetching MR diffs, file contents, and repo structure from GitLab. Needs <code className="text-indigo-400">read_api</code> scope.
        </p>
      </Section>

      {/* Section: Default Depth */}
      <Section title="Default Depth">
        <div className="flex gap-1.5">
          {(['Shallow', 'Standard', 'Deep'] as const).map((d) => (
            <button
              key={d}
              onClick={() => setForm({ ...form, defaultDepth: d })}
              title={DEPTH_DESCRIPTIONS[d]}
              className={cn(
                'flex-1 text-[11px] py-1.5 rounded-lg border transition-all',
                form.defaultDepth === d
                  ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                  : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
              )}
            >
              {d}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-theme-muted mt-1">
          {DEPTH_DESCRIPTIONS[form.defaultDepth]}
        </p>
      </Section>

      {/* Section: Target Agents */}
      <Section title="Target Agents">
        <div className="flex flex-wrap gap-1.5">
          {['claude-code', 'cursor', 'copilot', 'devin', 'aider', 'cody'].map(
            (agent) => {
              const active = form.targetAgents.includes(agent);
              return (
                <button
                  key={agent}
                  onClick={() =>
                    setForm({
                      ...form,
                      targetAgents: active
                        ? form.targetAgents.filter((a) => a !== agent)
                        : [...form.targetAgents, agent],
                    })
                  }
                  className={cn(
                    'text-[10px] px-2 py-1 rounded border transition-all',
                    active
                      ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-500 dark:text-indigo-400'
                      : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
                  )}
                >
                  {agent}
                </button>
              );
            }
          )}
        </div>
      </Section>

      {/* Section: Diagnostics */}
      <Section title="Diagnostics">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const next = !showDiagnostics;
              setShowDiagnostics(next);
              if (next) void loadDiagnostics();
            }}
            className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover transition-colors"
          >
            {showDiagnostics ? 'Hide' : 'View telemetry'}
          </button>
          {showDiagnostics && (
            <button
              onClick={clearDiagnostics}
              className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-red-400 hover:border-red-400/40 transition-colors"
            >
              Clear
            </button>
          )}
          {showDiagnostics && (
            <button
              onClick={loadDiagnostics}
              className="text-[10px] px-2.5 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover transition-colors"
            >
              Refresh
            </button>
          )}
        </div>
        {showDiagnostics && diagnostics && (
          <div className="mt-2 space-y-2">
            <div className="grid grid-cols-2 gap-2 text-[10px] text-theme-muted">
              <div>Total events: <span className="text-theme-primary">{diagnostics.aggregates.totalEvents}</span></div>
              <div>Errors: <span className="text-red-400">{diagnostics.aggregates.errors}</span></div>
              <div>Avg latency: <span className="text-theme-primary">{diagnostics.aggregates.avgLatencyMs}ms</span></div>
              <div>Tokens (in/out): <span className="text-theme-primary">{diagnostics.aggregates.totalInputTokens}/{diagnostics.aggregates.totalOutputTokens}</span></div>
            </div>
            {Object.entries(diagnostics.aggregates.byProvider).length > 0 && (
              <div className="text-[10px] text-theme-muted">
                Per-provider:
                <ul className="mt-1 space-y-0.5">
                  {Object.entries(diagnostics.aggregates.byProvider).map(([p, v]) => (
                    <li key={p} className="font-mono">
                      {p}: {v.calls} calls, {v.errors} errs, {Math.round(v.avgLatencyMs)}ms avg
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="max-h-60 overflow-y-auto bg-theme-main border border-theme rounded p-2 space-y-1 font-mono text-[9px]">
              {diagnostics.entries.length === 0 ? (
                <p className="text-theme-muted">No events yet.</p>
              ) : (
                diagnostics.entries.slice().reverse().map((e) => (
                  <div key={e.id} className={cn(
                    'border-l-2 pl-1.5',
                    e.level === 'error' ? 'border-red-500 text-red-400' :
                    e.level === 'warn' ? 'border-amber-500 text-amber-400' :
                    'border-theme text-theme-secondary'
                  )}>
                    <span className="text-theme-muted">{e.id}</span> {e.event}
                    {e.skill ? ` · ${e.skill}` : ''}
                    {e.provider ? ` · ${e.provider}` : ''}
                    {typeof e.durationMs === 'number' ? ` · ${e.durationMs}ms` : ''}
                    {e.message ? <div className="text-theme-muted whitespace-pre-wrap">{e.message}</div> : null}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        <p className="text-[10px] text-theme-muted mt-1">
          Local-only diagnostic log. Last 200 events. Nothing leaves the browser.
        </p>
      </Section>

      {/* Save */}
      <div className="mx-3 mt-2 flex gap-2">
        <button
          onClick={onBack}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors shrink-0"
          aria-label="Go back"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M8 10.5L3.5 6.5 8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          onClick={handleSave}
          disabled={saving}
          className={cn(
            'flex-1 text-xs font-semibold rounded-lg px-4 py-2.5 transition-colors flex items-center justify-center gap-1.5',
            saved
              ? 'bg-green-600 text-white'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
          )}
        >
          {saving ? (
            <div className="w-3.5 h-3.5 border border-white/40 border-t-white rounded-full animate-spin" />
          ) : saved ? (
            'Saved'
          ) : (
            'Save Settings'
          )}
        </button>
      </div>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-theme p-3 space-y-2">
      <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
        {title}
      </p>
      {children}
    </div>
  );
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; icon: ReactNode }> = [
  {
    value: 'light',
    label: 'Light',
    icon: (
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    ),
  },
  {
    value: 'dark',
    label: 'Dark',
    icon: (
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    ),
  },
  {
    value: 'system',
    label: 'System',
    icon: (
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    ),
  },
];

function ThemeToggle({
  value,
  onChange,
}: {
  value: ThemeMode;
  onChange: (v: ThemeMode) => void;
}) {
  return (
    <div className="flex gap-1.5">
      {THEME_OPTIONS.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={cn(
            'flex-1 text-[11px] py-2 rounded-lg border transition-all font-medium flex items-center justify-center gap-1.5',
            value === t.value
              ? 'bg-indigo-600 border-indigo-600 text-white'
              : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
          )}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}

function ProviderToggle({
  value,
  onChange,
}: {
  value: 'anthropic' | 'openai' | 'gemini';
  onChange: (v: 'anthropic' | 'openai' | 'gemini') => void;
}) {
  return (
    <div className="flex gap-1.5">
      {(['anthropic', 'openai', 'gemini'] as const).map((p) => (
        <button
          key={p}
          onClick={() => onChange(p)}
          className={cn(
            'flex-1 text-[11px] py-2 rounded-lg border transition-all font-medium',
            value === p
              ? 'bg-indigo-600 border-indigo-600 text-white'
              : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
          )}
        >
          {p === 'anthropic' ? 'Anthropic' : p === 'gemini' ? 'Gemini' : 'OpenAI'}
        </button>
      ))}
    </div>
  );
}
