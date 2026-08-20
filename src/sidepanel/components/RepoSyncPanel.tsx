import { useState } from 'react';
import type { JiraStoryContext, GeneratedSkillFile, RepoSyncResult } from '../../shared/types';
import { cn } from '../lib/utils';

interface RepoSyncPanelProps {
  story: JiraStoryContext;
  skillFiles: GeneratedSkillFile[];
}

type SyncStatus = 'idle' | 'loading' | 'success' | 'error';

export default function RepoSyncPanel({ story, skillFiles }: RepoSyncPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [platform, setPlatform] = useState<'github' | 'gitlab'>('github');
  const [repo, setRepo] = useState(story.repo ?? '');
  const [branch, setBranch] = useState('main');
  const [prefix, setPrefix] = useState('.claude/skills/');
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [result, setResult] = useState<RepoSyncResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePush = async () => {
    if (!repo.trim()) return;

    setStatus('loading');
    setResult(null);
    setErrorMsg(null);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'REPO_SYNC',
        payload: {
          platform,
          repo: repo.trim(),
          branch,
          files: skillFiles.map((f) => ({
            path: `${prefix}${f.filename}`,
            content: f.content,
          })),
        },
      });

      if (response?.success) {
        setStatus('success');
        // The background replies { success, data }, so the result is nested.
        setResult((response.data as RepoSyncResult | undefined) ?? null);
      } else {
        setStatus('error');
        setErrorMsg(response?.error ?? 'Push failed. Check your PAT and repo access.');
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : 'Unexpected error during push.');
    }
  };

  if (!expanded) {
    return (
      <div className="mx-3 mt-2">
        <button
          onClick={() => setExpanded(true)}
          className="w-full text-[11px] px-3 py-2 rounded-xl border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary transition-colors flex items-center justify-center gap-1.5"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M6 1v7M3 6l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" transform="rotate(180 6 6)" />
            <path d="M2 11h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          Push to Repo
        </button>
      </div>
    );
  }

  return (
    <div className="mx-3 mt-2 bg-theme-card rounded-xl border border-theme p-3 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
          Push to Repo
        </p>
        <button
          onClick={() => setExpanded(false)}
          className="text-[10px] text-theme-muted hover:text-theme-primary transition-colors"
        >
          Collapse
        </button>
      </div>

      {/* Platform Toggle */}
      <div className="flex gap-1.5">
        {(['github', 'gitlab'] as const).map((p) => (
          <button
            key={p}
            onClick={() => setPlatform(p)}
            className={cn(
              'flex-1 text-[11px] py-1.5 rounded-lg border transition-all',
              platform === p
                ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                : 'bg-theme-main border-theme text-theme-muted hover:text-theme-secondary'
            )}
          >
            {p === 'github' ? 'GitHub' : 'GitLab'}
          </button>
        ))}
      </div>

      {/* Repo */}
      <div>
        <p className="text-[10px] text-theme-muted mb-1">Repository</p>
        <input
          type="text"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          placeholder="owner/repo"
        />
      </div>

      {/* Branch */}
      <div>
        <p className="text-[10px] text-theme-muted mb-1">Branch</p>
        <input
          type="text"
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder="main"
        />
      </div>

      {/* Path prefix */}
      <div>
        <p className="text-[10px] text-theme-muted mb-1">Path Prefix</p>
        <input
          type="text"
          value={prefix}
          onChange={(e) => setPrefix(e.target.value)}
          placeholder=".claude/skills/"
        />
      </div>

      {/* Files preview */}
      <div>
        <p className="text-[10px] text-theme-muted mb-1">
          {skillFiles.length} file{skillFiles.length !== 1 ? 's' : ''} to push
        </p>
        <div className="space-y-0.5">
          {skillFiles.map((f) => (
            <p key={f.filename} className="text-[9px] font-mono text-theme-muted truncate">
              {prefix}{f.filename}
            </p>
          ))}
        </div>
      </div>

      {/* Push button */}
      <button
        onClick={handlePush}
        disabled={status === 'loading' || !repo.trim()}
        className="w-full text-[11px] font-semibold rounded-lg px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5"
      >
        {status === 'loading' ? (
          <>
            <div className="w-3 h-3 border border-white/40 border-t-white rounded-full animate-spin" />
            Pushing...
          </>
        ) : (
          'Push to Repo'
        )}
      </button>

      {/* Success */}
      {status === 'success' && (
        <div className="rounded-lg border border-green-500/20 bg-green-500/10 px-2.5 py-2">
          <p className="text-[10px] text-green-400">
            {result
              ? `Pushed ${result.created} new, ${result.updated} updated.`
              : `Successfully pushed ${skillFiles.length} file${skillFiles.length !== 1 ? 's' : ''}.`}
          </p>
          {result?.commitUrl && (
            <a
              href={result.commitUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] text-indigo-400 hover:text-indigo-300 underline mt-0.5 inline-block"
            >
              View commit
            </a>
          )}
        </div>
      )}

      {/* Error */}
      {status === 'error' && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-2">
          <p className="text-[10px] text-red-400">
            {errorMsg ?? 'Push failed. Check your PAT and repo access.'}
          </p>
        </div>
      )}
    </div>
  );
}
