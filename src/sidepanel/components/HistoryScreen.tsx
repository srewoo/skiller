import { useState } from 'react';
import type { HistoryEntry, GeneratedSkillFile } from '../../shared/types';
import { SKILL_LABELS } from '../../shared/constants';
import { copyToClipboard, bytesToSize } from '../lib/utils';
import { cn } from '../lib/utils';

interface HistoryScreenProps {
  entries: HistoryEntry[];
  onBack: () => void;
  onClear: () => void;
  onReuse: (entry: HistoryEntry) => void;
}

export default function HistoryScreen({ entries, onBack, onClear, onReuse }: HistoryScreenProps) {
  const [expanded, setExpanded] = useState<string | null>(entries[0]?.id ?? null);
  const [copied, setCopied] = useState<string | null>(null);

  const handleCopy = async (file: GeneratedSkillFile) => {
    await copyToClipboard(file.content);
    setCopied(file.filename);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleDownload = (file: GeneratedSkillFile) => {
    const blob = new Blob([file.content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 py-12 text-center animate-fade-in">
        <div className="w-12 h-12 rounded-xl bg-theme-card border border-theme flex items-center justify-center mb-4">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="text-theme-muted">
            <path d="M12 8v4l3 3" />
            <circle cx="12" cy="12" r="9" />
          </svg>
        </div>
        <p className="text-sm font-semibold text-theme-primary mb-1">No history yet</p>
        <p className="text-xs text-theme-muted mb-6">Generated skill files will appear here for re-download.</p>
        <button onClick={onBack} className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors">
          ← Back
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-4">
      {/* Header */}
      <div className="mx-3 mt-3 flex items-center justify-between">
        <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
          {entries.length} Generation{entries.length !== 1 ? 's' : ''}
        </p>
        <button
          onClick={onClear}
          className="text-[10px] text-theme-muted hover:text-red-400 transition-colors"
        >
          Clear all
        </button>
      </div>

      <div className="mx-3 mt-2 space-y-1.5">
        {entries.map((entry) => {
          const isOpen = expanded === entry.id;
          const totalBytes = entry.skillFiles.reduce((acc, f) => acc + new Blob([f.content]).size, 0);
          const date = new Date(entry.generatedAt);
          const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          const timeStr = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

          return (
            <div key={entry.id} className="rounded-xl border border-theme bg-theme-card overflow-hidden">
              {/* Entry header */}
              <button
                onClick={() => setExpanded(isOpen ? null : entry.id)}
                className="w-full flex items-start gap-2 px-3 py-2.5 hover:bg-theme-elevated transition-colors text-left"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-[11px] font-semibold text-indigo-400 font-mono shrink-0">
                      {entry.storyKey}
                    </span>
                    <span className="text-[11px] text-theme-primary truncate">{entry.storyTitle}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-theme-muted">{dateStr} {timeStr}</span>
                    <span className="text-[10px] text-theme-muted">·</span>
                    <span className="text-[10px] text-theme-muted">{entry.skillFiles.length} files</span>
                    <span className="text-[10px] text-theme-muted">·</span>
                    <span className="text-[10px] text-theme-muted">{bytesToSize(totalBytes)}</span>
                  </div>
                </div>
                <svg
                  width="12" height="12" viewBox="0 0 12 12" fill="none"
                  className={cn('shrink-0 mt-1 transition-transform text-theme-muted', isOpen && 'rotate-180')}
                >
                  <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {/* File list */}
              {isOpen && (
                <div className="border-t border-theme divide-y divide-theme">
                  {entry.skillFiles.map((file) => (
                    <div key={file.filename} className="flex items-center gap-2 px-3 py-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-semibold text-theme-primary">{SKILL_LABELS[file.type]}</p>
                        <p className="text-[10px] font-mono text-theme-muted truncate">{file.filename}</p>
                      </div>
                      <span className="text-[10px] text-theme-muted shrink-0">
                        {bytesToSize(new Blob([file.content]).size)}
                      </span>
                      <button
                        onClick={() => handleCopy(file)}
                        className={cn(
                          'text-[10px] px-1.5 py-0.5 rounded border transition-colors shrink-0',
                          copied === file.filename
                            ? 'text-green-400 border-green-500/30 bg-green-500/10'
                            : 'text-theme-muted border-theme hover:text-theme-primary'
                        )}
                      >
                        {copied === file.filename ? '✓' : 'Copy'}
                      </button>
                      <button
                        onClick={() => handleDownload(file)}
                        className="text-[10px] px-1.5 py-0.5 rounded border border-theme text-theme-muted hover:text-theme-primary transition-colors shrink-0"
                      >
                        ↓
                      </button>
                    </div>
                  ))}

                  {/* Reuse button */}
                  <div className="px-3 py-2">
                    <button
                      onClick={() => onReuse(entry)}
                      className="w-full text-[11px] text-indigo-400 hover:text-indigo-300 transition-colors flex items-center justify-center gap-1.5 py-1"
                    >
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                        <path d="M1 5A4 4 0 0 1 8.5 2.5M9 5A4 4 0 0 1 1.5 7.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                        <path d="M8.5 1v2H6.5M1.5 9V7H3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      Re-analyze this story
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mx-3 mt-3">
        <button
          onClick={onBack}
          className="text-xs text-theme-muted hover:text-theme-secondary transition-colors flex items-center gap-1.5"
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <path d="M7 9L3 5.5 7 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back
        </button>
      </div>
    </div>
  );
}
