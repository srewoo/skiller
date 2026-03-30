import type { JiraStoryContext } from '../../shared/types';
import { truncate } from '../lib/utils';

interface StoryDetectedScreenProps {
  story: JiraStoryContext;
  error?: string;
  onAnalyze: () => void;
  onRefresh: () => void;
  includeComments: boolean;
  includeLinkedIssues: boolean;
  customContext: string;
  onToggleComments: (v: boolean) => void;
  onToggleLinked: (v: boolean) => void;
  onCustomContextChange: (v: string) => void;
}

const TYPE_COLORS: Record<string, string> = {
  Story: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
  Epic: 'text-purple-400 bg-purple-400/10 border-purple-400/20',
  Bug: 'text-red-400 bg-red-400/10 border-red-400/20',
  Task: 'text-zinc-400 bg-zinc-400/10 border-zinc-400/20',
};

export default function StoryDetectedScreen({
  story,
  error,
  onAnalyze,
  onRefresh,
  includeComments,
  includeLinkedIssues,
  customContext,
  onToggleComments,
  onToggleLinked,
  onCustomContextChange,
}: StoryDetectedScreenProps) {
  const typeColor = TYPE_COLORS[story.type] ?? TYPE_COLORS.Story;

  return (
    <div className="flex flex-col gap-0 animate-slide-up">
      {/* Story Card */}
      <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-theme overflow-hidden">
        {/* Story Header */}
        <div className="px-3 py-2.5 border-b border-theme flex items-start gap-2">
          <div className="flex items-center gap-2 shrink-0 mt-0.5">
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${typeColor}`}
            >
              {story.type}
            </span>
            <span className="text-[11px] font-mono text-[#6366f1] font-semibold">
              {story.key}
            </span>
          </div>
        </div>

        {/* Title */}
        <div className="px-3 py-2.5">
          <h3 className="text-sm font-medium text-theme-primary leading-snug">
            {story.title || 'Untitled Issue'}
          </h3>
        </div>

        {/* Meta */}
        <div className="px-3 pb-2.5 flex flex-wrap gap-1.5">
          {story.storyPoints !== undefined && (
            <MetaBadge icon="◈" label={`${story.storyPoints} pts`} />
          )}
          {story.sprint && (
            <MetaBadge icon="⟳" label={truncate(story.sprint, 20)} />
          )}
          {story.epicLink && (
            <MetaBadge icon="⊞" label={truncate(story.epicLink, 20)} />
          )}
          {story.status && (
            <MetaBadge icon="●" label={story.status} />
          )}
          {story.priority && (
            <MetaBadge icon="↑" label={story.priority} />
          )}
          {story.assignee && (
            <MetaBadge icon="◉" label={truncate(story.assignee, 15)} />
          )}
          {story.components?.slice(0, 2).map((c) => (
            <MetaBadge key={c} icon="⬡" label={truncate(c, 15)} />
          ))}
          {story.subtasks?.length ? (
            <MetaBadge icon="☰" label={`${story.subtasks.length} subtasks`} />
          ) : null}
          {story.labels.slice(0, 3).map((l) => (
            <MetaBadge key={l} label={l} />
          ))}
        </div>

        {/* Description preview */}
        {story.description && (
          <div className="px-3 pb-3 border-t border-theme pt-2">
            <p className="text-[11px] text-theme-muted leading-relaxed line-clamp-3">
              {story.description}
            </p>
          </div>
        )}
      </div>

      {/* Context Options */}
      <div className="mx-3 mt-2 bg-theme-card rounded-xl border border-theme p-3 space-y-2.5">
        <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
          Analysis Context
        </p>

        {/* Toggles */}
        <div className="space-y-2">
          <Toggle
            label="Include comments"
            description={`${story.comments?.length ?? 0} found`}
            checked={includeComments}
            disabled={!story.comments?.length}
            onChange={onToggleComments}
          />
          <Toggle
            label="Include linked issues"
            description={`${story.linkedIssues?.length ?? 0} found`}
            checked={includeLinkedIssues}
            disabled={!story.linkedIssues?.length}
            onChange={onToggleLinked}
          />
        </div>

        {/* Custom context */}
        <div>
          <label className="text-[10px] text-theme-muted block mb-1">
            Additional context (optional)
          </label>
          <textarea
            value={customContext}
            onChange={(e) => onCustomContextChange(e.target.value)}
            placeholder="e.g. Auth uses Cognito, payments via Stripe, React frontend..."
            className="w-full text-[11px] h-16 resize-none bg-theme-main border border-theme rounded-lg px-2.5 py-2 text-theme-primary placeholder-theme-muted focus:border-indigo-500 focus:outline-none transition-colors"
          />
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="mx-3 mt-2 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          <p className="text-[11px] text-red-400">{error}</p>
        </div>
      )}

      {/* Actions */}
      <div className="mx-3 mt-3 mb-3 flex gap-2">
        <button
          onClick={onAnalyze}
          className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg px-4 py-2.5 transition-colors flex items-center justify-center gap-1.5"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M2 6h8M6 2l4 4-4 4" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Analyze & Plan
        </button>
        <button
          onClick={onRefresh}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors"
          title="Refresh story data"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M1.5 6.5A5 5 0 0 1 11 4M11.5 6.5A5 5 0 0 1 2 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            <path d="M11 2v2H9M2 11V9h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}

function MetaBadge({ icon, label }: { icon?: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[10px] text-theme-muted bg-theme-elevated rounded-md px-1.5 py-0.5">
      {icon && <span>{icon}</span>}
      {label}
    </span>
  );
}

function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div
      className={`flex items-center justify-between ${disabled ? 'opacity-40' : ''}`}
    >
      <div>
        <span className="text-xs text-theme-secondary">{label}</span>
        <span className="text-[10px] text-theme-muted ml-1.5">{description}</span>
      </div>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ${
          checked && !disabled ? 'bg-indigo-600' : 'bg-theme-hover'
        } disabled:cursor-not-allowed`}
      >
        <span
          className={`absolute top-0.5 w-[14px] h-[14px] rounded-full bg-white shadow transition-transform ${
            checked && !disabled ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}
