import type { GeneratedSkillFile, PlannerResult } from '../../shared/types';
import { SKILL_LABELS } from '../../shared/constants';
import { cn } from '../lib/utils';

interface GeneratingScreenProps {
  skillFiles: GeneratedSkillFile[];
  plannerResult: PlannerResult;
  onCancel: () => void;
}

export default function GeneratingScreen({
  skillFiles,
  plannerResult,
  onCancel,
}: GeneratingScreenProps) {
  const enabledFiles = skillFiles.filter((f) => {
    const skill = plannerResult.recommendedSkills.find((s) => s.skill === f.type);
    return skill?.enabled;
  });

  const doneCount = enabledFiles.filter((f) => f.status === 'done' || f.status === 'error').length;
  const totalCount = enabledFiles.length;
  const activeFile = enabledFiles.find((f) => f.status === 'generating' || f.status === 'repairing');
  const progress = totalCount > 0 ? (doneCount / totalCount) * 100 : 0;

  return (
    <div className="flex flex-col gap-0 animate-fade-in pb-4">
      {/* Header */}
      <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-theme p-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold text-theme-primary">Generating Skill Files</p>
          <span className="text-[11px] text-theme-muted font-mono">
            {doneCount}/{totalCount}
          </span>
        </div>

        {/* Progress bar */}
        <div className="h-1.5 bg-theme-hover rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-600 rounded-full transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="flex items-center justify-between mt-1.5">
          {activeFile ? (
            <p className="text-[10px] text-amber-400 animate-pulse">
              {activeFile.status === 'repairing' ? 'Improving' : 'Generating'} {SKILL_LABELS[activeFile.type] ?? activeFile.label ?? activeFile.type}…
            </p>
          ) : (
            <span />
          )}
          <button
            onClick={onCancel}
            className="text-[10px] text-theme-muted hover:text-red-500 dark:hover:text-red-400 transition-colors flex items-center gap-1"
            aria-label="Cancel generation"
          >
            <svg width="9" height="9" viewBox="0 0 9 9" fill="none">
              <path d="M1 1l7 7M8 1L1 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
            Cancel
          </button>
        </div>
      </div>

      {/* Skill File Cards */}
      <div className="mx-3 mt-2 space-y-2">
        {enabledFiles.map((file) => (
          <SkillFileCard key={file.type} file={file} />
        ))}
      </div>
    </div>
  );
}

function QualityBadge({ score }: { score: number }) {
  const color = score >= 9
    ? 'text-green-400 bg-green-500/10 border-green-500/30'
    : score >= 7
      ? 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30'
      : score >= 5
        ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
        : 'text-red-400 bg-red-500/10 border-red-500/30';
  const label = score >= 9 ? '★' : score >= 7 ? '●' : score >= 5 ? '◐' : '○';

  return (
    <span className={cn('text-[9px] font-mono px-1 py-0.5 rounded border', color)}>
      {label} {score}/10
    </span>
  );
}

function SkillFileCard({ file }: { file: GeneratedSkillFile }) {
  const isGenerating = file.status === 'generating';
  const isRepairing = file.status === 'repairing';
  const isDone = file.status === 'done';
  const isError = file.status === 'error';
  const isPending = file.status === 'pending';

  const displayContent = file.streamingContent ?? file.content ?? '';
  const lineCount = displayContent.split('\n').length;

  return (
    <div
      className={cn(
        'rounded-xl border transition-all',
        isDone ? 'border-green-500/20 bg-green-500/5' : 'border-theme bg-theme-card',
        isRepairing && 'border-cyan-500/20 bg-cyan-500/5',
        isError && 'border-red-500/20 bg-red-500/5'
      )}
    >
      {/* Card header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-theme">
        <StatusIcon status={file.status} />
        <div className="flex-1 min-w-0">
          <span className="text-[11px] font-semibold text-theme-primary">
            {SKILL_LABELS[file.type] ?? file.label ?? file.type}
          </span>
          <span className="text-[10px] font-mono text-theme-muted ml-1.5">
            {file.filename}
          </span>
        </div>
        {isGenerating && (
          <span className="text-[10px] text-theme-muted">{lineCount} lines</span>
        )}
        {isRepairing && (
          <span className="text-[10px] text-cyan-400 animate-pulse">improving quality…</span>
        )}
        {isDone && file.qualityScore != null && (
          <QualityBadge score={file.qualityScore} />
        )}
        {isDone && !file.qualityScore && (
          <span className="text-[10px] text-green-400">
            ✓ {displayContent.split('\n').length} lines
          </span>
        )}
      </div>

      {/* Streaming preview */}
      {isGenerating && displayContent && (
        <div className="px-3 py-2 max-h-32 overflow-hidden relative">
          <pre className="skill-content text-theme-muted cursor-blink">
            {displayContent.slice(-800)}
          </pre>
          {/* Fade out overlay */}
          <div className="absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-[var(--bg-card)] to-transparent pointer-events-none" />
        </div>
      )}

      {/* Repairing notice */}
      {isRepairing && (
        <div className="px-3 py-2">
          <p className="text-[10px] text-cyan-400/80">
            Score {file.qualityScore}/10 — auto-repairing to improve structure and depth…
          </p>
        </div>
      )}

      {isPending && (
        <div className="px-3 py-3 flex items-center gap-2">
          <div className="w-4 h-1 bg-theme-hover rounded animate-shimmer flex-1" />
          <div className="w-3 h-1 bg-theme-hover rounded animate-shimmer" />
        </div>
      )}

      {isError && (
        <div className="px-3 py-2">
          <p className="text-[10px] text-red-400">
            {file.errorMessage ?? 'Generation failed — check API key and try again'}
          </p>
        </div>
      )}

      {/* Repaired badge */}
      {isDone && file.repaired && (
        <div className="px-3 py-1 border-t border-theme">
          <p className="text-[9px] text-cyan-400/60">Auto-repaired for quality</p>
        </div>
      )}
    </div>
  );
}

function StatusIcon({ status }: { status: GeneratedSkillFile['status'] }) {
  if (status === 'done') {
    return (
      <div className="w-4 h-4 rounded-full bg-green-500/20 border border-green-500/40 flex items-center justify-center shrink-0">
        <svg width="8" height="6" viewBox="0 0 8 6" fill="none">
          <path d="M1 3L3 5L7 1" stroke="#22c55e" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="w-4 h-4 rounded-full bg-red-500/20 border border-red-500/40 flex items-center justify-center shrink-0">
        <span className="text-[8px] text-red-400 font-bold">!</span>
      </div>
    );
  }

  if (status === 'repairing') {
    return (
      <div className="w-4 h-4 rounded-full border border-cyan-500/40 flex items-center justify-center shrink-0 animate-spin" style={{ borderTopColor: '#06b6d4' }}>
      </div>
    );
  }

  if (status === 'generating') {
    return (
      <div className="w-4 h-4 rounded-full border border-amber-500/40 flex items-center justify-center shrink-0 animate-spin" style={{ borderTopColor: '#f59e0b' }}>
      </div>
    );
  }

  return (
    <div className="w-4 h-4 rounded-full bg-theme-hover border border-theme shrink-0" />
  );
}
