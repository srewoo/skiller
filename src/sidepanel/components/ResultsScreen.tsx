import { useState } from 'react';
import { buildZipManifest } from '../../shared/zip-manifest';
import type { GeneratedSkillFile, JiraStoryContext } from '../../shared/types';
import { SKILL_LABELS } from '../../shared/constants';
import { copyToClipboard, bytesToSize } from '../lib/utils';
import { cn } from '../lib/utils';
import RepoSyncPanel from './RepoSyncPanel';

interface ResultsScreenProps {
  story: JiraStoryContext;
  skillFiles: GeneratedSkillFile[];
  onReset: () => void;
  onRegenerate: () => void;
  onRetrySkill?: (skill: GeneratedSkillFile) => void;
  onHistory?: () => void;
}

export default function ResultsScreen({
  story,
  skillFiles,
  onReset,
  onRegenerate,
  onRetrySkill,
  onHistory,
}: ResultsScreenProps) {
  const [selectedFile, setSelectedFile] = useState<GeneratedSkillFile | null>(
    skillFiles.find((f) => f.status === 'done') ?? null
  );
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const doneFiles = skillFiles.filter((f) => f.status === 'done');
  const errorFiles = skillFiles.filter((f) => f.status === 'error');
  const totalBytes = doneFiles.reduce((acc, f) => acc + new Blob([f.content]).size, 0);
  const totalTokens = skillFiles.reduce(
    (acc, f) => acc + (f.tokenUsage ? f.tokenUsage.inputTokens + f.tokenUsage.outputTokens : 0),
    0
  );
  const filesWithScore = doneFiles.filter((f) => f.qualityScore != null);
  const avgQuality = filesWithScore.length > 0
    ? Math.round((filesWithScore.reduce((acc, f) => acc + (f.qualityScore ?? 0), 0) / filesWithScore.length) * 10) / 10
    : 0;

  const handleCopy = async () => {
    if (!selectedFile) return;
    await copyToClipboard(selectedFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadSingle = () => {
    if (!selectedFile) return;
    const blob = new Blob([selectedFile.content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedFile.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadZip = async () => {
    if (doneFiles.length === 0) return;
    setDownloading(true);
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const folder = zip.folder(story.key.toLowerCase());
      for (const file of doneFiles) {
        folder?.file(file.filename, file.content);
      }
      // Index the bundle: 14 near-identical-looking files are hard to navigate,
      // and nothing on the outside says which are thin. Files stay
      // self-contained — the manifest is additive, not a replacement.
      folder?.file(
        'README.md',
        buildZipManifest(story, doneFiles, new Date().toISOString().split('T')[0])
      );
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${story.key.toLowerCase()}-skill-files.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-4">
      {/* Summary */}
      <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-green-500/20 p-3">
        <div className="flex items-center gap-2 mb-2">
          <div className="w-5 h-5 rounded-full bg-green-500/20 border border-green-500/40 flex items-center justify-center">
            <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
              <path d="M1 4L3.5 6.5L9 1" stroke="#22c55e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <p className="text-xs font-semibold text-theme-primary">
            {doneFiles.length} Skill File{doneFiles.length !== 1 ? 's' : ''} Generated
          </p>
        </div>

        {/* Stats */}
        <div className="flex gap-4 flex-wrap">
          <StatItem label="Files" value={String(doneFiles.length)} />
          <StatItem label="Size" value={bytesToSize(totalBytes)} />
          <StatItem label="Story" value={story.key} mono />
          {avgQuality > 0 && (
            <StatItem label="Quality" value={`${avgQuality}/10`} />
          )}
          {totalTokens > 0 && (
            <StatItem label="Tokens" value={totalTokens.toLocaleString()} />
          )}
          {errorFiles.length > 0 && (
            <StatItem label="Errors" value={String(errorFiles.length)} error />
          )}
        </div>
      </div>

      {/* File List */}
      <div className="mx-3 mt-2 flex gap-1.5 flex-wrap">
        {skillFiles.map((file) => (
          <button
            key={file.type}
            onClick={() => file.status === 'done' && setSelectedFile(file)}
            className={cn(
              'text-[10px] px-2 py-1 rounded-lg border transition-all',
              file.status === 'done' && selectedFile?.type === file.type
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : file.status === 'done'
                  ? 'bg-theme-card border-theme text-theme-secondary hover:border-theme-hover'
                  : 'bg-theme-main border-[#222222] text-theme-muted cursor-not-allowed'
            )}
          >
            {SKILL_LABELS[file.type] ?? file.label ?? file.type}
            {file.status === 'error' && ' ✗'}
          </button>
        ))}
      </div>

      {/* Error Details */}
      {errorFiles.length > 0 && (
        <div className="mx-3 mt-2 space-y-1.5">
          {errorFiles.map((file) => (
            <div
              key={file.type}
              className="rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 flex items-start gap-2"
            >
              <div className="w-4 h-4 rounded-full bg-red-500/20 border border-red-500/40 flex items-center justify-center shrink-0 mt-0.5">
                <span className="text-[8px] text-red-400 font-bold">!</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[11px] font-semibold text-theme-primary">{SKILL_LABELS[file.type] ?? file.label ?? file.type}</p>
                <p className="text-[10px] text-red-400 mt-0.5">
                  {file.errorMessage ?? 'Generation failed — check API key and try again'}
                </p>
              </div>
              {onRetrySkill && (
                <button
                  onClick={() => onRetrySkill(file)}
                  className="text-[10px] text-theme-muted hover:text-indigo-400 border border-theme hover:border-indigo-500/40 rounded px-1.5 py-0.5 transition-colors shrink-0"
                  title="Retry this skill"
                >
                  Retry
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* File Preview */}
      {selectedFile && (
        <div className="mx-3 mt-2 bg-theme-card rounded-xl border border-theme overflow-hidden">
          {/* File header */}
          <div className="flex items-center justify-between px-3 py-2 border-b border-theme">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10px] text-theme-muted">●</span>
              <span className="text-[10px] font-mono text-theme-muted truncate">
                {selectedFile.filename}
              </span>
              {selectedFile.qualityScore != null && (
                <QualityBadge score={selectedFile.qualityScore} repaired={selectedFile.repaired} />
              )}
              {selectedFile.tokenUsage && (
                <span className="text-[10px] text-theme-muted shrink-0">
                  {(selectedFile.tokenUsage.inputTokens + selectedFile.tokenUsage.outputTokens).toLocaleString()} tok
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={handleCopy}
                className={cn(
                  'text-[10px] px-2 py-1 rounded border transition-colors',
                  copied
                    ? 'text-green-400 border-green-500/30 bg-green-500/10'
                    : 'text-theme-muted border-theme hover:text-theme-primary hover:border-theme-hover'
                )}
              >
                {copied ? '✓ Copied' : 'Copy'}
              </button>
              <button
                onClick={handleDownloadSingle}
                className="text-[10px] px-2 py-1 rounded border border-theme text-theme-muted hover:text-theme-primary hover:border-theme-hover transition-colors"
              >
                ↓ .md
              </button>
            </div>
          </div>

          {/* Validation Warnings */}
          {selectedFile.validationWarnings && selectedFile.validationWarnings.length > 0 && (
            <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20">
              {selectedFile.validationWarnings.map((w, i) => (
                <p key={i} className="text-[10px] text-amber-400 leading-snug">
                  {w}
                </p>
              ))}
            </div>
          )}

          {/* Content */}
          <div className="overflow-y-auto max-h-64 p-3">
            <pre className="skill-content text-theme-secondary text-[10px]">
              {selectedFile.content}
            </pre>
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div className="mx-3 mt-3 flex gap-2">
        <button
          onClick={handleDownloadZip}
          disabled={downloading || doneFiles.length === 0}
          className="flex-1 bg-theme-card hover:bg-theme-elevated border border-theme text-theme-primary text-xs font-semibold rounded-lg px-3 py-2.5 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {downloading ? (
            <>
              <div className="w-3 h-3 border border-[#71717a] border-t-transparent rounded-full animate-spin" />
              Zipping…
            </>
          ) : (
            <>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M6 1v7M3 6l3 3 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M1 10h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              Download .zip
            </>
          )}
        </button>
        <button
          onClick={onRegenerate}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors"
          title="Adjust and regenerate"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M1.5 6.5A5 5 0 0 1 11 4M11.5 6.5A5 5 0 0 1 2 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            <path d="M11 2v2H9M2 11V9h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          onClick={onReset}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors"
          title="Start over"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M2 8.5l4.5-5 4.5 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 11.5h7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </button>
        {onHistory && (
          <button
            onClick={onHistory}
            className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors"
            title="View history"
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M6.5 2.5v4l2.5 1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
        )}
      </div>

      {/* Repo Sync */}
      {doneFiles.length > 0 && (
        <RepoSyncPanel story={story} skillFiles={doneFiles} />
      )}
    </div>
  );
}

function QualityBadge({ score, repaired }: { score: number; repaired?: boolean }) {
  const color = score >= 9
    ? 'text-green-400 bg-green-500/10 border-green-500/30'
    : score >= 7
      ? 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30'
      : score >= 5
        ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
        : 'text-red-400 bg-red-500/10 border-red-500/30';
  const label = score >= 9 ? '★' : score >= 7 ? '●' : score >= 5 ? '◐' : '○';

  return (
    <span className={cn('text-[9px] font-mono px-1 py-0.5 rounded border shrink-0', color)}>
      {label} {score}/10{repaired ? ' ↑' : ''}
    </span>
  );
}

function StatItem({
  label,
  value,
  mono,
  error,
}: {
  label: string;
  value: string;
  mono?: boolean;
  error?: boolean;
}) {
  return (
    <div>
      <p className="text-[9px] text-theme-muted uppercase tracking-wider">{label}</p>
      <p
        className={cn(
          'text-xs font-semibold',
          error ? 'text-red-400' : 'text-theme-primary',
          mono && 'font-mono text-indigo-400'
        )}
      >
        {value}
      </p>
    </div>
  );
}
