import { useState } from 'react';
import type { CustomSkillDefinition } from '../../shared/types';
import { cn } from '../lib/utils';
import { slugify } from '../lib/utils';

interface CustomSkillEditorProps {
  customSkills: CustomSkillDefinition[];
  onSave: (skills: CustomSkillDefinition[]) => void;
  onBack: () => void;
}

const CATEGORIES = ['testing', 'evaluation', 'analysis', 'security', 'data', 'other'] as const;

const EMPTY_SKILL: Omit<CustomSkillDefinition, 'id'> = {
  label: '',
  description: '',
  icon: '\u2299',
  allowedTools: 'Bash, Read, Grep, Glob',
  promptTemplate: '',
  category: 'other',
};

export default function CustomSkillEditor({
  customSkills,
  onSave,
  onBack,
}: CustomSkillEditorProps) {
  const [skills, setSkills] = useState<CustomSkillDefinition[]>([...customSkills]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Omit<CustomSkillDefinition, 'id'>>(EMPTY_SKILL);
  const [isCreating, setIsCreating] = useState(false);

  const editingSkill = editingId ? skills.find((s) => s.id === editingId) : null;

  const handleStartCreate = () => {
    setEditingId(null);
    setDraft({ ...EMPTY_SKILL });
    setIsCreating(true);
  };

  const handleStartEdit = (skill: CustomSkillDefinition) => {
    setIsCreating(false);
    setEditingId(skill.id);
    setDraft({
      label: skill.label,
      description: skill.description,
      icon: skill.icon,
      allowedTools: skill.allowedTools,
      promptTemplate: skill.promptTemplate,
      category: skill.category,
    });
  };

  const handleSaveDraft = () => {
    if (!draft.label.trim()) return;

    if (isCreating) {
      const id = slugify(draft.label);
      const newSkill: CustomSkillDefinition = { id, ...draft };
      const updated = [...skills, newSkill];
      setSkills(updated);
      onSave(updated);
    } else if (editingId) {
      const updated = skills.map((s) =>
        s.id === editingId ? { ...s, ...draft } : s
      );
      setSkills(updated);
      onSave(updated);
    }

    setIsCreating(false);
    setEditingId(null);
    setDraft({ ...EMPTY_SKILL });
  };

  const handleDelete = (id: string) => {
    const updated = skills.filter((s) => s.id !== id);
    setSkills(updated);
    onSave(updated);
    if (editingId === id) {
      setEditingId(null);
      setDraft({ ...EMPTY_SKILL });
    }
  };

  const handleCancel = () => {
    setIsCreating(false);
    setEditingId(null);
    setDraft({ ...EMPTY_SKILL });
  };

  const showForm = isCreating || editingId !== null;

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-6">
      {/* Header */}
      <Section title="Custom Skills">
        <p className="text-[10px] text-theme-muted">
          Create custom skill definitions with prompt templates for your team's workflows.
        </p>
      </Section>

      {/* Skill List */}
      {skills.length > 0 && (
        <Section title="Existing Skills">
          <div className="space-y-1.5">
            {skills.map((skill) => (
              <div
                key={skill.id}
                className={cn(
                  'flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-colors',
                  editingId === skill.id
                    ? 'border-indigo-500/40 bg-indigo-500/10'
                    : 'border-theme bg-theme-main hover:bg-theme-elevated'
                )}
              >
                <span className="text-sm shrink-0">{skill.icon}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-semibold text-theme-primary truncate">
                    {skill.label}
                  </p>
                  <p className="text-[10px] text-theme-muted truncate">
                    {skill.description || skill.category}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleStartEdit(skill)}
                    className="text-[10px] px-1.5 py-0.5 rounded border border-theme text-theme-muted hover:text-indigo-400 hover:border-indigo-500/40 transition-colors"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => handleDelete(skill.id)}
                    className="text-[10px] px-1.5 py-0.5 rounded border border-theme text-theme-muted hover:text-red-400 hover:border-red-500/40 transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Empty state */}
      {skills.length === 0 && !showForm && (
        <div className="mx-3 mt-2 text-center py-6">
          <p className="text-[11px] text-theme-muted">No custom skills yet.</p>
        </div>
      )}

      {/* Create / Edit Form */}
      {showForm && (
        <Section title={isCreating ? 'New Skill' : `Edit: ${editingSkill?.label ?? ''}`}>
          <div className="space-y-2">
            <FieldLabel label="Label">
              <input
                type="text"
                value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                placeholder="e.g. Performance Testing"
              />
            </FieldLabel>

            <FieldLabel label="Description">
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="Short description of what this skill does"
              />
            </FieldLabel>

            <div className="flex gap-2">
              <div className="w-16">
                <FieldLabel label="Icon">
                  <input
                    type="text"
                    value={draft.icon}
                    onChange={(e) => setDraft({ ...draft, icon: e.target.value.slice(0, 2) })}
                    maxLength={2}
                    className="text-center"
                  />
                </FieldLabel>
              </div>
              <div className="flex-1">
                <FieldLabel label="Category">
                  <select
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c.charAt(0).toUpperCase() + c.slice(1)}
                      </option>
                    ))}
                  </select>
                </FieldLabel>
              </div>
            </div>

            <FieldLabel label="Allowed Tools">
              <input
                type="text"
                value={draft.allowedTools}
                onChange={(e) => setDraft({ ...draft, allowedTools: e.target.value })}
                placeholder="Bash, Read, Grep, Glob"
              />
            </FieldLabel>

            <FieldLabel label="Prompt Template">
              <textarea
                value={draft.promptTemplate}
                onChange={(e) => setDraft({ ...draft, promptTemplate: e.target.value })}
                placeholder="Instructions for the skill generation. Use {{story}} for story context, {{depth}} for depth level..."
                rows={6}
                className="resize-y"
              />
            </FieldLabel>

            <div className="flex gap-2 pt-1">
              <button
                onClick={handleSaveDraft}
                disabled={!draft.label.trim()}
                className="flex-1 text-[11px] font-semibold rounded-lg px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-40"
              >
                {isCreating ? 'Create Skill' : 'Save Changes'}
              </button>
              <button
                onClick={handleCancel}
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
        {!showForm && (
          <button
            onClick={handleStartCreate}
            className="flex-1 text-xs font-semibold rounded-lg px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
          >
            + New Custom Skill
          </button>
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
