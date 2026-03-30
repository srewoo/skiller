import { useState, type ReactNode } from 'react';
import type { AppSettings, ThemeMode } from '../../shared/types';
import {
  ANTHROPIC_MODELS,
  OPENAI_MODELS,
  DEPTH_DESCRIPTIONS,
} from '../../shared/constants';
import { cn } from '../lib/utils';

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
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null);

  const models = form.provider === 'anthropic' ? ANTHROPIC_MODELS : OPENAI_MODELS;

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

  const handleTestApi = async () => {
    const activeKey = form.provider === 'anthropic' ? form.anthropicApiKey : form.openaiApiKey;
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
          },
          body: JSON.stringify({
            model: form.model,
            max_tokens: 10,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
        });
      } else {
        resp = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${form.openaiApiKey}`,
          },
          body: JSON.stringify({
            model: form.model,
            max_tokens: 5,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
        });
      }

      setTestResult(resp.ok ? 'success' : 'error');
    } catch {
      setTestResult('error');
    } finally {
      setTestingApi(false);
    }
  };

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
            const newModels = p === 'anthropic' ? ANTHROPIC_MODELS : OPENAI_MODELS;
            setForm({ ...form, provider: p, model: newModels[0].value });
            setTestResult(null);
          }}
        />
      </Section>

      {/* Section: API Key */}
      <Section title={form.provider === 'anthropic' ? 'Anthropic API Key' : 'OpenAI API Key'}>
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={form.provider === 'anthropic' ? form.anthropicApiKey : form.openaiApiKey}
            onChange={(e) => {
              const val = e.target.value;
              setForm(form.provider === 'anthropic'
                ? { ...form, anthropicApiKey: val }
                : { ...form, openaiApiKey: val }
              );
            }}
            placeholder={
              form.provider === 'anthropic'
                ? 'sk-ant-api03-...'
                : 'sk-proj-...'
            }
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
            disabled={!(form.provider === 'anthropic' ? form.anthropicApiKey : form.openaiApiKey) || testingApi}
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

        <p className="text-[10px] text-theme-muted mt-1.5">
          Stored locally in Chrome storage. Never sent anywhere except the AI API.
        </p>
      </Section>

      {/* Section: Model */}
      <Section title="Model">
        <select
          value={form.model}
          onChange={(e) => setForm({ ...form, model: e.target.value })}
        >
          {models.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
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
  value: 'anthropic' | 'openai';
  onChange: (v: 'anthropic' | 'openai') => void;
}) {
  return (
    <div className="flex gap-1.5">
      {(['anthropic', 'openai'] as const).map((p) => (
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
          {p === 'anthropic' ? 'Anthropic' : 'OpenAI'}
        </button>
      ))}
    </div>
  );
}
