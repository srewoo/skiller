import { useState } from 'react';
import type { SkillTemplate, SkillType } from '../../shared/types';
import { SKILL_LABELS } from '../../shared/constants';
import { cn, copyToClipboard } from '../lib/utils';

interface TemplateManagerProps {
  templates: SkillTemplate[];
  onSave: (templates: SkillTemplate[]) => void;
  onApply: (template: SkillTemplate) => void;
  onBack: () => void;
}

const ALL_SKILLS: SkillType[] = [
  'test-case-generation',
  'negative-testing',
  'edge-case-discovery',
  'eval-generation',
  'dataset-generation',
  'risk-analysis',
  'test-plan',
  'api-contract-testing',
  'integration-testing',
  'code-review',
  'regression-testing',
];

const DEPTHS = ['Shallow', 'Standard', 'Deep'] as const;

interface TemplateDraft {
  name: string;
  description: string;
  skills: SkillType[];
  defaultDepth: 'Shallow' | 'Standard' | 'Deep';
  customContext: string;
  includeComments: boolean;
  includeLinkedIssues: boolean;
}

const EMPTY_DRAFT: TemplateDraft = {
  name: '',
  description: '',
  skills: [],
  defaultDepth: 'Standard',
  customContext: '',
  includeComments: true,
  includeLinkedIssues: true,
};

export default function TemplateManager({
  templates,
  onSave,
  onApply,
  onBack,
}: TemplateManagerProps) {
  const [list, setList] = useState<SkillTemplate[]>([...templates]);
  const [isCreating, setIsCreating] = useState(false);
  const [draft, setDraft] = useState<TemplateDraft>({ ...EMPTY_DRAFT });
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [exportCopied, setExportCopied] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const handleCreate = () => {
    if (!draft.name.trim() || draft.skills.length === 0) return;

    const newTemplate: SkillTemplate = {
      id: `tpl-${Date.now()}`,
      name: draft.name,
      description: draft.description,
      createdAt: new Date().toISOString(),
      skills: draft.skills,
      defaultDepth: draft.defaultDepth,
      customContext: draft.customContext,
      includeComments: draft.includeComments,
      includeLinkedIssues: draft.includeLinkedIssues,
    };

    const updated = [...list, newTemplate];
    setList(updated);
    onSave(updated);
    setIsCreating(false);
    setDraft({ ...EMPTY_DRAFT });
  };

  const handleDelete = (id: string) => {
    const updated = list.filter((t) => t.id !== id);
    setList(updated);
    onSave(updated);
  };

  const handleExport = async () => {
    await copyToClipboard(JSON.stringify(list, null, 2));
    setExportCopied(true);
    setTimeout(() => setExportCopied(false), 2000);
  };

  const handleImport = () => {
    setImportError(null);
    try {
      const parsed = JSON.parse(importText);
      if (!Array.isArray(parsed)) {
        setImportError('JSON must be an array of templates.');
        return;
      }
      const imported: SkillTemplate[] = parsed.map((t: SkillTemplate) => ({
        id: t.id ?? `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: t.name ?? 'Untitled',
        description: t.description ?? '',
        createdAt: t.createdAt ?? new Date().toISOString(),
        skills: t.skills ?? [],
        defaultDepth: t.defaultDepth ?? 'Standard',
        customContext: t.customContext ?? '',
        includeComments: t.includeComments ?? true,
        includeLinkedIssues: t.includeLinkedIssues ?? true,
      }));
      const updated = [...list, ...imported];
      setList(updated);
      onSave(updated);
      setShowImport(false);
      setImportText('');
    } catch {
      setImportError('Invalid JSON. Please check the format.');
    }
  };

  const toggleSkill = (skill: SkillType) => {
    setDraft((prev) => ({
      ...prev,
      skills: prev.skills.includes(skill)
        ? prev.skills.filter((s) => s !== skill)
        : [...prev.skills, skill],
    }));
  };

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-6">
      {/* Header */}
      <Section title="Team Templates">
        <p className="text-[10px] text-theme-muted">
          Save and share skill configurations for consistent team workflows.
        </p>
      </Section>

      {/* Template List */}
      {list.length > 0 && (
        <Section title="Saved Templates">
          <div className="space-y-1.5">
            {list.map((tpl) => (
              <div
                key={tpl.id}
                className="px-2.5 py-2 rounded-lg border border-theme bg-theme-main hover:bg-theme-elevated transition-colors"
              >
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-semibold text-theme-primary truncate">
                      {tpl.name}
                    </p>
                    {tpl.description && (
                      <p className="text-[10px] text-theme-muted truncate mt-0.5">
                        {tpl.description}
                      </p>
                    )}
                    <div className="flex gap-1 flex-wrap mt-1.5">
                      {tpl.skills.map((s) => (
                        <span
                          key={s}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-600/20 border border-indigo-500/30 text-indigo-400"
                        >
                          {SKILL_LABELS[s] ?? s}
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-3 mt-1">
                      <span className="text-[9px] text-theme-muted">
                        Depth: {tpl.defaultDepth}
                      </span>
                      {tpl.includeComments && (
                        <span className="text-[9px] text-theme-muted">+ Comments</span>
                      )}
                      {tpl.includeLinkedIssues && (
                        <span className="text-[9px] text-theme-muted">+ Linked Issues</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <button
                      onClick={() => onApply(tpl)}
                      className="text-[10px] px-2 py-1 rounded border border-indigo-500/40 bg-indigo-600/20 text-indigo-400 hover:bg-indigo-600/30 transition-colors"
                    >
                      Use
                    </button>
                    <button
                      onClick={() => handleDelete(tpl.id)}
                      className="text-[10px] px-2 py-1 rounded border border-theme text-theme-muted hover:text-red-400 hover:border-red-500/40 transition-colors"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Empty state */}
      {list.length === 0 && !isCreating && (
        <div className="mx-3 mt-2 text-center py-6">
          <p className="text-[11px] text-theme-muted">No templates saved yet.</p>
        </div>
      )}

      {/* Create Form */}
      {isCreating && (
        <Section title="New Template">
          <div className="space-y-2">
            <FieldLabel label="Name">
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. API Sprint Template"
              />
            </FieldLabel>

            <FieldLabel label="Description">
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="Short description"
              />
            </FieldLabel>

            <FieldLabel label="Skills">
              <div className="flex flex-wrap gap-1.5">
                {ALL_SKILLS.map((skill) => {
                  const active = draft.skills.includes(skill);
                  return (
                    <button
                      key={skill}
                      onClick={() => toggleSkill(skill)}
                      className={cn(
                        'text-[10px] px-2 py-1 rounded border transition-all',
                        active
                          ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-400'
                          : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
                      )}
                    >
                      {SKILL_LABELS[skill]}
                    </button>
                  );
                })}
              </div>
            </FieldLabel>

            <FieldLabel label="Default Depth">
              <div className="flex gap-1.5">
                {DEPTHS.map((d) => (
                  <button
                    key={d}
                    onClick={() => setDraft({ ...draft, defaultDepth: d })}
                    className={cn(
                      'flex-1 text-[11px] py-1.5 rounded-lg border transition-all',
                      draft.defaultDepth === d
                        ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                        : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
                    )}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </FieldLabel>

            <FieldLabel label="Custom Context">
              <textarea
                value={draft.customContext}
                onChange={(e) => setDraft({ ...draft, customContext: e.target.value })}
                placeholder="Additional context for all skills in this template..."
                rows={3}
                className="resize-y"
              />
            </FieldLabel>

            <div className="flex gap-3">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.includeComments}
                  onChange={(e) => setDraft({ ...draft, includeComments: e.target.checked })}
                  className="rounded"
                />
                <span className="text-[10px] text-theme-secondary">Include Comments</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.includeLinkedIssues}
                  onChange={(e) => setDraft({ ...draft, includeLinkedIssues: e.target.checked })}
                  className="rounded"
                />
                <span className="text-[10px] text-theme-secondary">Include Linked Issues</span>
              </label>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                onClick={handleCreate}
                disabled={!draft.name.trim() || draft.skills.length === 0}
                className="flex-1 text-[11px] font-semibold rounded-lg px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-40"
              >
                Create Template
              </button>
              <button
                onClick={() => {
                  setIsCreating(false);
                  setDraft({ ...EMPTY_DRAFT });
                }}
                className="text-[11px] px-3 py-2 rounded-lg border border-theme text-theme-muted hover:text-theme-primary transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* Import Panel */}
      {showImport && (
        <Section title="Import Templates">
          <div className="space-y-2">
            <textarea
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportError(null);
              }}
              placeholder="Paste JSON array of templates here..."
              rows={5}
              className="resize-y"
            />
            {importError && (
              <p className="text-[10px] text-red-400">{importError}</p>
            )}
            <div className="flex gap-2">
              <button
                onClick={handleImport}
                disabled={!importText.trim()}
                className="flex-1 text-[11px] font-semibold rounded-lg px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-40"
              >
                Import
              </button>
              <button
                onClick={() => {
                  setShowImport(false);
                  setImportText('');
                  setImportError(null);
                }}
                className="text-[11px] px-3 py-2 rounded-lg border border-theme text-theme-muted hover:text-theme-primary transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* Bottom Actions */}
      <div className="mx-3 mt-3 flex gap-2">
        <button
          onClick={onBack}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors shrink-0"
          aria-label="Go back"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M8 10.5L3.5 6.5 8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {!isCreating && !showImport && (
          <>
            <button
              onClick={() => setIsCreating(true)}
              className="flex-1 text-xs font-semibold rounded-lg px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
            >
              + New Template
            </button>
            <button
              onClick={handleExport}
              disabled={list.length === 0}
              className={cn(
                'text-[10px] px-2.5 py-2.5 rounded-lg border transition-colors disabled:opacity-40',
                exportCopied
                  ? 'text-green-400 border-green-500/30 bg-green-500/10'
                  : 'border-theme text-theme-muted hover:text-theme-primary bg-theme-card hover:bg-theme-elevated'
              )}
            >
              {exportCopied ? 'Copied!' : 'Export'}
            </button>
            <button
              onClick={() => setShowImport(true)}
              className="text-[10px] px-2.5 py-2.5 rounded-lg border border-theme text-theme-muted hover:text-theme-primary bg-theme-card hover:bg-theme-elevated transition-colors"
            >
              Import
            </button>
          </>
        )}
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

function FieldLabel({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-[10px] text-theme-muted mb-1">{label}</p>
      {children}
    </div>
  );
}
