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
  // Jira
  Story: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
  Epic: 'text-purple-400 bg-purple-400/10 border-purple-400/20',
  Bug: 'text-red-400 bg-red-400/10 border-red-400/20',
  Task: 'text-zinc-400 bg-zinc-400/10 border-zinc-400/20',
  // GitHub / GitLab
  PR: 'text-green-400 bg-green-400/10 border-green-400/20',
  MR: 'text-green-400 bg-green-400/10 border-green-400/20',
  Issue: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
  Repo: 'text-indigo-400 bg-indigo-400/10 border-indigo-400/20',
  File: 'text-cyan-400 bg-cyan-400/10 border-cyan-400/20',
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
        <div className="px-3 py-2.5 border-b border-theme flex items-start justify-between gap-2">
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
          {/* Platform badge */}
          {story.platform && story.platform !== 'jira' && story.platform !== 'manual' && (
            <PlatformBadge platform={story.platform} />
          )}
        </div>

        {/* Title */}
        <div className="px-3 py-2.5">
          <h3 className="text-sm font-medium text-theme-primary leading-snug">
            {story.title || 'Untitled'}
          </h3>
          {/* Branch info for PRs/MRs */}
          {(story.baseBranch || story.headBranch) && (
            <p className="text-[10px] text-theme-muted mt-1 font-mono">
              {story.headBranch && <span className="text-indigo-400">{story.headBranch}</span>}
              {story.headBranch && story.baseBranch && <span className="mx-1">→</span>}
              {story.baseBranch && <span>{story.baseBranch}</span>}
            </p>
          )}
        </div>

        {/* Meta */}
        <div className="px-3 pb-2.5 flex flex-wrap gap-1.5">
          {/* Jira-specific */}
          {story.storyPoints !== undefined && (
            <MetaBadge icon="◈" label={`${story.storyPoints} pts`} />
          )}
          {story.sprint && (
            <MetaBadge icon="⟳" label={truncate(story.sprint, 20)} />
          )}
          {story.epicLink && (
            <MetaBadge icon="⊞" label={truncate(story.epicLink, 20)} />
          )}
          {/* Common */}
          {story.status && (
            <MetaBadge icon="●" label={story.status} />
          )}
          {story.priority && (
            <MetaBadge icon="↑" label={story.priority} />
          )}
          {story.assignee && (
            <MetaBadge icon="◉" label={truncate(story.assignee, 15)} />
          )}
          {story.milestone && (
            <MetaBadge icon="⚑" label={truncate(story.milestone, 20)} />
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
          {/* Code context summary */}
          {story.codeContext?.changedFiles?.length ? (
            <MetaBadge icon="±" label={`${story.codeContext.changedFiles.length} files`} />
          ) : null}
          {story.ciStatus && (
            <MetaBadge
              icon={story.ciStatus === 'success' ? '✓' : story.ciStatus === 'failed' ? '✗' : '○'}
              label={`CI: ${story.ciStatus}`}
            />
          )}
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

      {/* Repo root hint — guide users to a PR or issue for richer context */}
      {story.type === 'Repo' && (
        <div className="mx-3 mt-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2.5 flex gap-2">
          <svg className="shrink-0 mt-0.5 text-amber-400" width="13" height="13" viewBox="0 0 13 13" fill="none">
            <circle cx="6.5" cy="6.5" r="5.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M6.5 4v3M6.5 9v.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          <div>
            <p className="text-[11px] font-semibold text-amber-400 leading-snug">Repo root — limited context</p>
            <p className="text-[10px] text-theme-muted mt-0.5 leading-snug">
              For richer skill files, navigate to a specific{' '}
              <span className="text-theme-secondary">Pull Request</span> or{' '}
              <span className="text-theme-secondary">Issue</span>.
              Repo pages have no diff or acceptance criteria to analyse.
            </p>
          </div>
        </div>
      )}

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
            label="Include related items"
            description={(() => {
              // Every "related" bucket the toggle gates: linked issues, the
              // parent/Epic, subtasks + child work items, Confluence pages, and
              // other remote links (PRs, designs) named but not fetched.
              const linked = story.linkedIssues?.length ?? 0;
              const children = story.subtasks?.length ?? 0;
              const parent = story.parentIssue ? 1 : 0;
              const pages = story.confluencePages?.length ?? 0;
              const remote = story.remoteLinks?.length ?? 0;
              const total = linked + children + parent + pages + remote;
              if (total === 0) return '0 found';
              const parts: string[] = [];
              if (parent) parts.push('1 parent');
              if (children) parts.push(`${children} child`);
              if (linked) parts.push(`${linked} linked`);
              if (pages) parts.push(`${pages} Confluence`);
              if (remote) parts.push(`${remote} link${remote === 1 ? '' : 's'}`);
              return `${total} found (${parts.join(', ')})`;
            })()}
            checked={includeLinkedIssues}
            disabled={
              !(
                story.linkedIssues?.length ||
                story.subtasks?.length ||
                story.parentIssue ||
                story.confluencePages?.length ||
                story.remoteLinks?.length
              )
            }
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

function PlatformBadge({ platform }: { platform: string }) {
  if (platform === 'github') {
    return (
      <span className="flex items-center gap-1 text-[9px] text-theme-muted bg-theme-elevated border border-theme px-1.5 py-0.5 rounded-md shrink-0">
        <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>
        </svg>
        GitHub
      </span>
    );
  }
  if (platform === 'gitlab') {
    return (
      <span className="flex items-center gap-1 text-[9px] text-orange-400 bg-orange-400/10 border border-orange-400/20 px-1.5 py-0.5 rounded-md shrink-0">
        <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
          <path d="M15.97 9.058l-.895-2.756L13.3 1.73a.353.353 0 0 0-.672 0L10.862 6.3H5.138L3.372 1.73a.353.353 0 0 0-.672 0L.925 6.302.03 9.058a.592.592 0 0 0 .215.66L8 15l7.755-5.282a.592.592 0 0 0 .215-.66"/>
        </svg>
        GitLab
      </span>
    );
  }
  return null;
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
  // The knob is positioned from an explicit `left`, never from its static
  // position: a <button> carries UA `padding` and `text-align: center`, so an
  // absolutely-positioned child with no `left` starts mid-track and any
  // translate pushes it outside the pill.
  const on = !disabled && checked;

  return (
    <label className={`flex items-center justify-between gap-3 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
      <span className="min-w-0">
        <span className="text-xs text-theme-secondary">{label}</span>
        <span className="text-[10px] text-theme-muted ml-1.5">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 box-border w-8 h-[18px] p-0 border-0 rounded-full transition-colors
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]
          disabled:cursor-not-allowed ${on ? 'bg-indigo-600' : 'bg-theme-hover'}`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-[14px] w-[14px] rounded-full shadow transition-[left] duration-150 ${
            on ? 'left-4 bg-white' : 'left-0.5 bg-white/70'
          }`}
        />
      </button>
    </label>
  );
}
